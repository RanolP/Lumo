/* For copy_file_range. */
#define _GNU_SOURCE
#include "lumo.h"
#include <assert.h>
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#ifdef _WIN32
#include <io.h>
#include <windows.h>
#else
#include <poll.h>
#include <sys/uio.h>
#include <unistd.h>
#ifndef __wasi__
#include <signal.h>
#endif
#endif
#ifdef __linux__
#include <sys/sendfile.h>
#endif

static size_t live_objects;
static size_t allocations;

size_t lumo_align(size_t size, size_t alignment) {
  return (size + alignment - 1) / alignment * alignment;
}

void lumo_default_free(void *context, LumoBlock block, size_t align) { (void)context; lumo_block_free(block, align); }
void *lumo_allocate(size_t size, void (*dispose)(LumoHeader *)) {
  assert(size >= sizeof(LumoHeader));
  LumoBlock block;
  if (!lumo_block_allocate(size, LUMO_CELL_ALIGN, &block)) { lumo_trap_reason = "out of memory"; lumo_trap(); }
  memset(block.address, 0, size);
  LumoHeader *header = block.address;
  *header = (LumoHeader){LUMO_REFERENCE_ONE | LUMO_DEFAULT_OWNER, dispose, {lumo_default_free, NULL}, block.length};
  return header;
}
void *lumo_allocate_from(const LumoAllocator *allocator, size_t size, void (*dispose)(LumoHeader *)) {
  if (allocator == NULL) { return lumo_allocate(size, dispose); }
  assert(size >= sizeof(LumoHeader));
  LumoBlock block;
  if (!allocator->allocate(allocator->context, size, &block)) { lumo_trap_reason = "out of memory"; lumo_trap(); }
  memset(block.address, 0, size);
  LumoHeader *header = block.address;
  bool default_owner = allocator->owner.free == lumo_default_free;
  *header = (LumoHeader){LUMO_REFERENCE_ONE | (default_owner ? LUMO_DEFAULT_OWNER : 0), dispose, allocator->owner, block.length};
  if (allocator->owner.context != NULL) { lumo_retain(allocator->owner.context); }
  return header;
}
static LumoOwner owner_of(const LumoAllocator *allocator) { return allocator == NULL ? (LumoOwner){lumo_default_free, NULL} : allocator->owner; }

/* A cell with a reference count of 0 is static; an odd pointer is an immediate, such as a nullary mu value. */
static bool counted(const void *cell) {
  return cell != NULL && ((uintptr_t)cell & 1) == 0 && (((const LumoHeader *)cell)->references >> LUMO_FLAG_BITS) != 0;
}

void lumo_retain(void *cell) {
  if (counted(cell)) { ((LumoHeader *)cell)->references += LUMO_REFERENCE_ONE; }
}

/* The last release disposes the cell's contents, then hands its Block to the owner its header records; a stack cell
   has no owner. A cell whose last reference a dispose drops waits in a queue, linked through its dead header's first
   word, until the outermost release reaches it: releasing a list a million cells long takes no stack. */
static LumoHeader *dead_cells = NULL;
static bool releasing = false;
void lumo_release(void *cell) {
  if (!counted(cell)) { return; }
  LumoHeader *header = cell;
  header->references -= LUMO_REFERENCE_ONE;
  if ((header->references >> LUMO_FLAG_BITS) != 0) { return; }
  header->references = (size_t)(uintptr_t)dead_cells;
  dead_cells = header;
  if (releasing) { return; }
  releasing = true;
  while (dead_cells != NULL) {
    LumoHeader *dead = dead_cells;
    dead_cells = (LumoHeader *)(uintptr_t)dead->references;
    dead->references = 0;
    if (dead->dispose != NULL) { dead->dispose(dead); }
    LumoOwner owner = dead->owner;
    if (owner.free != NULL) { owner.free(owner.context, (LumoBlock){dead, dead->length}, LUMO_CELL_ALIGN); }
  }
  releasing = false;
}

void lumo_plain_dup(const LumoWitness *w, void *target, const void *source) { memcpy(target, source, w->size); }
void lumo_plain_drop(const LumoWitness *w, void *value) { (void)w; (void)value; }
void lumo_pointer_dup(const LumoWitness *w, void *target, const void *source) {
  memcpy(target, source, w->size);
  void *cell; memcpy(&cell, source, sizeof cell); lumo_retain(cell);
}
void lumo_pointer_drop(const LumoWitness *w, void *value) {
  (void)w; void *cell; memcpy(&cell, value, sizeof cell); lumo_release(cell);
}

#define PLAIN_WITNESS(name, type) const LumoWitness lumo_w_##name = {sizeof(type), _Alignof(type), lumo_plain_dup, lumo_plain_drop, 0, NULL, false}
PLAIN_WITNESS(i8, int8_t); PLAIN_WITNESS(i16, int16_t); PLAIN_WITNESS(i32, int32_t); PLAIN_WITNESS(i64, int64_t);
PLAIN_WITNESS(u8, uint8_t); PLAIN_WITNESS(u16, uint16_t); PLAIN_WITNESS(u32, uint32_t); PLAIN_WITNESS(u64, uint64_t);
PLAIN_WITNESS(f32, float); PLAIN_WITNESS(f64, double);
PLAIN_WITNESS(usize, size_t); PLAIN_WITNESS(isize, ptrdiff_t); PLAIN_WITNESS(unit, LumoUnit);
const LumoWitness lumo_w_tag = {sizeof(int), _Alignof(int), lumo_plain_dup, lumo_plain_drop, 0, NULL, false, true};
const LumoWitness lumo_w_pointer = {sizeof(void *), _Alignof(void *), lumo_pointer_dup, lumo_pointer_drop, 0, NULL, false};
const LumoWitness lumo_w_address = {sizeof(void *), _Alignof(void *), lumo_plain_dup, lumo_plain_drop, 0, NULL, false};
const LumoWitness lumo_w_block = {sizeof(LumoBlock), _Alignof(LumoBlock), lumo_plain_dup, lumo_plain_drop, 0, NULL, false};
const LumoWitness lumo_w_string = {sizeof(LumoString *), _Alignof(LumoString *), lumo_pointer_dup, lumo_pointer_drop, 0, NULL, false};
const LumoWitness lumo_w_region = {sizeof(LumoRegion *), _Alignof(LumoRegion *), lumo_pointer_dup, lumo_pointer_drop, 0, NULL, false};

static bool active(const LumoWitness *w, const LumoField *field, const void *value) {
  if (!w->sum) { return true; }
  int tag; memcpy(&tag, value, sizeof tag); return tag == field->tag;
}
void lumo_aggregate_dup(const LumoWitness *w, void *target, const void *source) {
  memcpy(target, source, w->size);
  for (size_t i = 0; i < w->count; i++) {
    const LumoField *field = w->fields + i;
    if (active(w, field, source)) { field->witness->dup(field->witness, (char *)target + field->offset, (const char *)source + field->offset); }
  }
}
void lumo_aggregate_drop(const LumoWitness *w, void *value) {
  for (size_t i = 0; i < w->count; i++) {
    const LumoField *field = w->fields + i;
    if (active(w, field, value)) { field->witness->drop(field->witness, (char *)value + field->offset); }
  }
}
/* Composed witnesses, one per shape (ltir.typ witness 전달): a sum flag and each field's witness and tag. A shape's
   fields hold witnesses that are themselves static or interned, so comparing their addresses compares the shapes. The
   table only grows and its witnesses are never freed, so they come from malloc and LUMO_CHECK does not count them. */
typedef struct { LumoWitness witness; LumoField fields[]; } LumoInterned;
static LumoInterned **interned;
static size_t interned_count, interned_capacity;
static bool same_shape(const LumoWitness *w, size_t count, const LumoField *fields, bool sum) {
  if (w->count != count || w->sum != sum) { return false; }
  for (size_t i = 0; i < count; i++) { if (w->fields[i].witness != fields[i].witness || w->fields[i].tag != fields[i].tag) { return false; } }
  return true;
}
static size_t shape_hash(size_t count, const LumoField *fields, bool sum) {
  uint64_t hash = 1469598103934665603u ^ (uint64_t)sum;
  for (size_t i = 0; i < count; i++) { hash = (hash ^ (uint64_t)(uintptr_t)fields[i].witness ^ ((uint64_t)(unsigned)fields[i].tag << 48)) * 1099511628211u; }
  return (size_t)(hash ^ (hash >> 29));
}
static void *interned_memory(size_t size) {
  void *memory = calloc(1, size);
  if (memory == NULL) { lumo_trap_reason = "out of memory"; lumo_trap(); }
  return memory;
}
static void intern_grow(void) {
  size_t capacity = interned_capacity == 0 ? 64 : 2 * interned_capacity;
  LumoInterned **table = interned_memory(capacity * sizeof *table);
  for (size_t i = 0; i < interned_capacity; i++) {
    LumoInterned *entry = interned[i];
    if (entry == NULL) { continue; }
    size_t at = shape_hash(entry->witness.count, entry->fields, entry->witness.sum) & (capacity - 1);
    while (table[at] != NULL) { at = (at + 1) & (capacity - 1); }
    table[at] = entry;
  }
  free(interned);
  interned = table; interned_capacity = capacity;
}
/* A new witness of the shape, its fields laid out in order, or all at offset 0 in a sum. */
static LumoInterned *intern_new(size_t count, const LumoField *fields, bool sum) {
  LumoInterned *entry = interned_memory(sizeof *entry + count * sizeof(LumoField));
  size_t size = 0, alignment = 1;
  for (size_t i = 0; i < count; i++) {
    const LumoWitness *w = fields[i].witness;
    entry->fields[i] = fields[i];
    if (alignment < w->alignment) { alignment = w->alignment; }
    entry->fields[i].offset = sum ? 0 : lumo_align(size, w->alignment);
    size = sum ? (size < w->size ? w->size : size) : entry->fields[i].offset + w->size;
  }
  entry->witness = (LumoWitness){lumo_align(size == 0 ? 1 : size, alignment), alignment, lumo_aggregate_dup, lumo_aggregate_drop, count, entry->fields, sum};
  return entry;
}
const LumoWitness *lumo_intern(const LumoWitness **site, size_t count, const LumoField *fields, bool sum) {
  if (*site != NULL && same_shape(*site, count, fields, sum)) { return *site; }
  if (2 * (interned_count + 1) > interned_capacity) { intern_grow(); }
  size_t at = shape_hash(count, fields, sum) & (interned_capacity - 1);
  while (interned[at] != NULL && !same_shape(&interned[at]->witness, count, fields, sum)) { at = (at + 1) & (interned_capacity - 1); }
  if (interned[at] == NULL) { interned[at] = intern_new(count, fields, sum); interned_count++; }
  *site = &interned[at]->witness;
  return *site;
}

static void dispose_environment(LumoHeader *header) {
  LumoEnv *env = (void *)header;
  for (size_t i = 0; i < env->count; i++) { const LumoField *f = env->fields + i; f->witness->drop(f->witness, (char *)env + f->offset); }
}
/* A token's Block goes back to its owner, unless the allocator about to build a cell has that owner: then it is reused. */
static LumoHeader *reusable(LumoHeader *token, const LumoAllocator *allocator) {
  if (token == NULL) { return NULL; }
  LumoOwner owner = owner_of(allocator);
  if (token->owner.free == owner.free && token->owner.context == owner.context) { return token; }
  LumoOwner held = token->owner;
  if (held.free != NULL) { held.free(held.context, (LumoBlock){token, token->length}, LUMO_CELL_ALIGN); }
  return NULL;
}
/* Where an environment is built: a Block from `allocator`, the reuse token `reuse`, or the frame's `memory` of `length`
   bytes, a frame cell whose last release disposes it and frees nothing. */
typedef struct { const LumoAllocator *allocator; LumoHeader *reuse; void *memory; size_t length; } LumoPlace;
static LumoEnv *environment(LumoPlace place, size_t prefix, size_t count, const LumoWitness *const *witnesses, const void *const *values, size_t type_count, const LumoWitness *const *types, const void *boundary) {
  size_t size = lumo_align(prefix + count * sizeof(LumoField) + type_count * sizeof(LumoWitness *), _Alignof(max_align_t));
  for (size_t i = 0; i < count; i++) { size += lumo_align(witnesses[i]->size, _Alignof(max_align_t)); }
  LumoEnv *env;
  LumoHeader *token = reusable(place.reuse, place.allocator);
  if (place.memory != NULL) {
    assert(place.length >= size);
    env = place.memory;
    memset(env, 0, size);
    env->header = (LumoHeader){LUMO_REFERENCE_ONE, dispose_environment, {NULL, NULL}, size};
  }
  else if (token == NULL) { env = lumo_allocate_from(place.allocator, size, dispose_environment); }
  else {
    /* A reuse token keeps its header, with its count of one, its owner and its Block's length. */
    assert(token->length >= size);
    env = (void *)token;
    memset((char *)env + sizeof *token, 0, size - sizeof *token);
    env->header.dispose = dispose_environment;
  }
  LumoField *fields = (void *)((char *)env + prefix);
  const LumoWitness **held_types = (void *)(fields + count);
  char *cursor = (char *)env + lumo_align(prefix + count * sizeof *fields + type_count * sizeof *held_types, _Alignof(max_align_t));
  env->boundary = boundary; env->count = count; env->fields = fields; env->type_count = type_count; env->types = held_types;
  for (size_t i = 0; i < count; i++) {
    fields[i].witness = witnesses[i];
    fields[i].offset = (size_t)(cursor - (char *)env);
    memcpy(cursor, values[i], witnesses[i]->size); cursor += lumo_align(witnesses[i]->size, _Alignof(max_align_t));
  }
  for (size_t i = 0; i < type_count; i++) { held_types[i] = types[i]; }
  return env;
}
LumoEnv *lumo_environment(const LumoAllocator *allocator, size_t prefix, size_t count, const LumoWitness *const *witnesses, const void *const *values, size_t type_count, const LumoWitness *const *types, const void *boundary) {
  return environment((LumoPlace){allocator, NULL, NULL, 0}, prefix, count, witnesses, values, type_count, types, boundary);
}
LumoEnv *lumo_environment_in(void *memory, size_t length, size_t prefix, size_t count, const LumoWitness *const *witnesses, const void *const *values, size_t type_count, const LumoWitness *const *types) {
  return environment((LumoPlace){NULL, NULL, memory, length}, prefix, count, witnesses, values, type_count, types, NULL);
}
void *lumo_capture(const LumoEnv *env, size_t index) { assert(index < env->count); return (char *)env + env->fields[index].offset; }

struct LumoMu { LumoEnv env; };
static bool nullary(const LumoWitness *w, const void *value) {
  if (w->sum) {
    for (size_t i = 0; i < w->count; i++) { if (active(w, w->fields + i, value)) { return nullary(w->fields[i].witness, value); } }
    return false;
  }
  return w->tag || (w->count == 1 && w->fields[0].witness->tag);
}
LumoMu *lumo_roll(const LumoAllocator *allocator, const LumoWitness *w, const void *value, LumoHeader **reuse) {
  if (nullary(w, value)) { int tag; memcpy(&tag, value, sizeof tag); return (LumoMu *)(((uintptr_t)(unsigned)tag << 1) | 1); }
  const LumoWitness *witnesses[] = {w}; const void *values[] = {value};
  LumoHeader *token = reuse == NULL ? NULL : *reuse;
  if (reuse != NULL) { *reuse = NULL; }
  return (LumoMu *)environment((LumoPlace){allocator, token, NULL, 0}, sizeof(LumoMu), 1, witnesses, values, 0, NULL, NULL);
}
LumoMu *lumo_roll_in(void *memory, size_t length, const LumoWitness *w, const void *value) {
  if (nullary(w, value)) { return lumo_roll(NULL, w, value, NULL); }
  const LumoWitness *witnesses[] = {w}; const void *values[] = {value};
  return (LumoMu *)environment((LumoPlace){NULL, NULL, memory, length}, sizeof(LumoMu), 1, witnesses, values, 0, NULL, NULL);
}
LumoHeader *lumo_unroll_reuse(const LumoWitness *w, void *value, LumoMu *cell) {
  if (((uintptr_t)cell & 1) != 0 || (cell->env.header.references >> LUMO_FLAG_BITS) != 1) {
    lumo_unroll(w, value, cell);
    return NULL;
  }
  memcpy(value, lumo_capture(&cell->env, 0), w->size);
  cell->env.header.dispose = NULL;
  return &cell->env.header;
}
LumoHeader *lumo_drop_reuse(const LumoWitness *w, LumoMu *cell) {
  if (((uintptr_t)cell & 1) != 0 || !counted(cell) || (cell->env.header.references >> LUMO_FLAG_BITS) != 1) { lumo_release(cell); return NULL; }
  w->drop(w, lumo_capture(&cell->env, 0));
  cell->env.header.dispose = NULL;
  return &cell->env.header;
}
LumoHeader **lumo_reuse_none(LumoHeader **token) { lumo_release(*token); *token = NULL; return NULL; }
void lumo_unroll(const LumoWitness *w, void *value, LumoMu *cell) {
  if (((uintptr_t)cell & 1) != 0) { memset(value, 0, w->size); int tag = (int)((uintptr_t)cell >> 1); memcpy(value, &tag, sizeof tag); return; }
  w->dup(w, value, lumo_capture(&cell->env, 0)); lumo_release(cell);
}
const LumoBoundary *lumo_abort_with(const LumoBoundary *boundary, const void *value) {
  assert(boundary != NULL); memcpy(boundary->value, value, boundary->witness->size);
  return boundary;
}
LumoString *lumo_string_text(const char *text) {
  size_t length = strlen(text);
  LumoString *value = lumo_allocate(sizeof *value + length, NULL);
  char *buffer = (void *)(value + 1); memcpy(buffer, text, length); value->length = length; value->bytes = buffer; return value;
}
/* The default Alloc, over malloc, realloc and free. Every heap cell is a Block from here
   unless a program's own Alloc made it. malloc cannot grow a block in place, so the generated resize always declines;
   remap may move it.
   Each Block counts once as a live object and an allocation, so LUMO_CHECK reports a Block nothing freed. */
bool lumo_block_allocate(size_t size, size_t align, LumoBlock *block) {
  if (align > _Alignof(max_align_t)) { return false; }
  void *address = malloc(size == 0 ? 1 : size);
  if (address == NULL) { return false; }
  *block = (LumoBlock){address, size};
  live_objects++; allocations++;
  return true;
}
bool lumo_block_remap(LumoBlock *block, size_t align, size_t size) {
  if (align > _Alignof(max_align_t)) { return false; }
  void *address = realloc(block->address, size == 0 ? 1 : size);
  if (address == NULL) { return false; }
  *block = (LumoBlock){address, size};
  return true;
}
void lumo_block_free(LumoBlock block, size_t align) { (void)align; free(block.address); live_objects--; }
/* The bytes of the UTF-8 sequence at `text`, or 0 when it is none: too long a form, a surrogate and a value past U+10FFFF
   are not UTF-8. */
static size_t utf8_sequence(const unsigned char *text) {
  if (text[0] < 0x80) { return 1; }
  size_t length = text[0] >= 0xC2 && text[0] < 0xE0 ? 2 : text[0] >= 0xE0 && text[0] < 0xF0 ? 3 : text[0] >= 0xF0 && text[0] < 0xF5 ? 4 : 0;
  for (size_t i = 1; i < length; i++) { if ((text[i] & 0xC0) != 0x80) { return 0; } }
  if ((text[0] == 0xE0 && text[1] < 0xA0) || (text[0] == 0xED && text[1] >= 0xA0) || (text[0] == 0xF0 && text[1] < 0x90) || (text[0] == 0xF4 && text[1] >= 0x90)) { return 0; }
  return length;
}
static bool is_utf8(const char *bytes) {
  const unsigned char *text = (const unsigned char *)bytes;
  while (*text != 0) {
    size_t sequence = utf8_sequence(text);
    if (sequence == 0) { return false; }
    text += sequence;
  }
  return true;
}
static LumoOsString *args;
static size_t args_length;
/* Zeroed memory that lives as long as the program; a cell in it starts with no references, so it is never freed. */
static void *kept(size_t count, size_t size) {
  void *memory = calloc(count, size);
  if (memory == NULL) { lumo_trap_reason = "out of memory"; lumo_trap(); }
  return memory;
}
void lumo_args_start(int argc, char **argv) {
  if (argc < 2) { return; }
  args_length = (size_t)argc - 1;
  args = kept(args_length, sizeof *args);
  for (size_t at = 0; at < args_length; at++) {
    const char *given = argv[at + 1];
    size_t length = strlen(given);
    if (is_utf8(given)) {
      args[at].text = kept(1, sizeof(LumoString));
      args[at].text->length = length;
      args[at].text->bytes = given;
    } else {
      LumoRegion *region = kept(1, sizeof(LumoRegion) + length);
      region->capacity = length;
      region->claimed = length;
      region->layout = &lumo_w_u8;
      memcpy(region + 1, given, length);
      args[at].bytes = region;
    }
  }
}
size_t lumo_args_len(void) { return args_length; }
LumoOsString lumo_args_get(size_t at) { return args[at]; }
/* std.fs's Fs over the system's descriptors. A handle is an index into the table plus 1; EBADF answers a handle Fs never
   gave or already closed. A file's buffers belong to the open file, so every copy of its handle meets the same bytes:
   `length` unread bytes of `region` from `start`, which a slice given to the program may share, and `held` bytes of `out`
   the system has not been given. `error` is the first failed write's code, which every later one gives again. */
enum { FS_CHUNK = 65536 };
typedef struct { int fd; bool open, terminal, regular; LumoRegion *region; size_t start, length; uint8_t *out; size_t held; int32_t error; } FsFile;
static FsFile *fs_files;
static int32_t fs_count;

/* What the systems do differently. FS_MOST is the most one call moves: macOS refuses more, and Linux moves less. */
#define FS_MOST ((size_t)0x7ffff000)
static size_t fs_step(size_t length) { return length < FS_MOST ? length : FS_MOST; }
#ifdef _WIN32
static int fs_open_name(const char *name, bool create) { return _open(name, _O_BINARY | _O_NOINHERIT | (create ? _O_WRONLY | _O_CREAT | _O_TRUNC : _O_RDONLY), _S_IREAD | _S_IWRITE); }
static ptrdiff_t fs_read_some(int fd, void *into, size_t length) { return _read(fd, into, (unsigned)fs_step(length)); }
static ptrdiff_t fs_write_some(int fd, const uint8_t *held, size_t held_length, const uint8_t *from, size_t length) {
  return held_length > 0 ? _write(fd, held, (unsigned)held_length) : _write(fd, from, (unsigned)fs_step(length));
}
static void fs_wait(int fd, bool input) { (void)fd; (void)input; Sleep(1); }
static void fs_describe(FsFile *file) { struct _stat64 status; file->terminal = _isatty(file->fd) != 0; file->regular = _fstat64(file->fd, &status) == 0 && (status.st_mode & _S_IFMT) == _S_IFREG; }
static void fs_seek_back(const FsFile *file) { _lseeki64(file->fd, -(int64_t)file->length, SEEK_CUR); }
static void fs_begin(void) { for (int fd = 0; fd <= 2; fd++) { _setmode(fd, _O_BINARY); } }
static void fs_reader_gone(void) { _exit(141); }
#define fs_close_descriptor _close
#else
static int fs_open_name(const char *name, bool create) {
  int fd;
  do { fd = open(name, O_CLOEXEC | (create ? O_WRONLY | O_CREAT | O_TRUNC : O_RDONLY), 0666); } while (fd < 0 && errno == EINTR);
#ifdef F_DUPFD_CLOEXEC
  /* A program started with a standard stream closed must not take a file for it. */
  if (fd >= 0 && fd <= 2) { int low = fd; fd = fcntl(low, F_DUPFD_CLOEXEC, 3); int code = errno; close(low); errno = code; }
#endif
  return fd;
}
static ptrdiff_t fs_read_some(int fd, void *into, size_t length) { return read(fd, into, fs_step(length)); }
/* The held bytes and those after them in one call. */
static ptrdiff_t fs_write_some(int fd, const uint8_t *held, size_t held_length, const uint8_t *from, size_t length) {
  struct iovec parts[2] = {{(void *)(uintptr_t)held, held_length}, {(void *)(uintptr_t)from, fs_step(length)}};
  return held_length == 0 ? write(fd, from, fs_step(length)) : length == 0 ? write(fd, held, held_length) : writev(fd, parts, 2);
}
static void fs_wait(int fd, bool input) { struct pollfd one = {fd, input ? POLLIN : POLLOUT, 0}; poll(&one, 1, -1); }
static void fs_describe(FsFile *file) { struct stat status; file->terminal = isatty(file->fd) != 0; file->regular = fstat(file->fd, &status) == 0 && S_ISREG(status.st_mode); }
static void fs_seek_back(const FsFile *file) { (void)lseek(file->fd, -(off_t)file->length, SEEK_CUR); }
#ifdef __wasi__
static void fs_begin(void) {}
static void fs_reader_gone(void) { _Exit(141); }
#else
/* A write to a pipe nothing reads gives its error to the program, not a signal, unless the pipe is a standard stream. */
static void fs_begin(void) { struct sigaction now; if (sigaction(SIGPIPE, NULL, &now) == 0 && now.sa_handler == SIG_DFL) { signal(SIGPIPE, SIG_IGN); } }
/* The reader of standard output has all it wants, as in `| head`: the program ends as the signal would end it. */
static void fs_reader_gone(void) { signal(SIGPIPE, SIG_DFL); raise(SIGPIPE); _Exit(141); }
#endif
#define fs_close_descriptor close
#endif

static FsFile *fs_file(int32_t handle) { return handle >= 1 && handle <= fs_count && fs_files[handle - 1].open ? &fs_files[handle - 1] : NULL; }
static int32_t fs_code(void) { return errno == 0 ? EIO : errno; }
/* A handle for the open descriptor in the first free slot, or -ENOMEM. */
static int32_t fs_register(int fd) {
  static bool begun = false;
  if (!begun) { begun = true; fs_begin(); }
  int32_t slot = 0;
  while (slot < fs_count && fs_files[slot].open) { slot++; }
  if (slot == fs_count) {
    int32_t count = fs_count == 0 ? 4 : 2 * fs_count;
    FsFile *grown = realloc(fs_files, sizeof *grown * (size_t)count);
    if (grown == NULL) { return -ENOMEM; }
    memset(grown + fs_count, 0, sizeof *grown * (size_t)(count - fs_count));
    fs_files = grown; fs_count = count;
  }
  fs_files[slot] = (FsFile){.fd = fd, .open = true};
  fs_describe(&fs_files[slot]);
  return slot + 1;
}
bool lumo_fs_is_windows(void) {
#ifdef _WIN32
  return true;
#else
  return false;
#endif
}
int32_t lumo_fs_open(const char *path, size_t length, bool create) {
  /* A C string ends at a NUL, so the system would open the file of the bytes before it. */
  if (memchr(path, 0, length) != NULL) { return 0; }
  char *name = malloc(length + 1);
  if (name == NULL) { return -ENOMEM; }
  memcpy(name, path, length); name[length] = '\0';
  errno = 0;
  int fd = fs_open_name(name, create);
  int32_t code = fs_code();
  free(name);
  if (fd < 0) { return -code; }
  int32_t handle = fs_register(fd);
  if (handle < 0) { fs_close_descriptor(fd); }
  return handle;
}
/* The handle of standard input, output or error (0, 1 or 2), registered the first time the program asks for it. */
int32_t lumo_fs_standard(int32_t stream) {
  if (stream < 0 || stream > 2) { return -EBADF; }
  for (int32_t slot = 0; slot < fs_count; slot++) { if (fs_files[slot].open && fs_files[slot].fd == stream) { return slot + 1; } }
  return fs_register(stream);
}
/* Gives the system what the file holds, then the bytes after them: 0, or the first error, after which nothing is tried. */
static int32_t fs_put(FsFile *file, const uint8_t *from, size_t length) {
  const uint8_t *held = file->out; size_t held_length = file->held;
  file->held = 0;
  while (file->error == 0 && held_length + length > 0) {
    errno = 0;
    ptrdiff_t put = fs_write_some(file->fd, held, held_length, from, length);
    if (put > 0) {
      size_t first = (size_t)put < held_length ? (size_t)put : held_length;
      held += first; held_length -= first; from += (size_t)put - first; length -= (size_t)put - first;
    }
    else if (put == 0) { file->error = ENOSPC; }
    else if (errno == EAGAIN) { fs_wait(file->fd, false); }
    else if (errno == EPIPE && file->fd <= 2) { fs_reader_gone(); }
    else if (errno != EINTR) { file->error = fs_code(); }
  }
  return file->error;
}
int32_t lumo_fs_flush(int32_t handle) {
  FsFile *file = fs_file(handle);
  return file == NULL ? EBADF : fs_put(file, NULL, 0);
}
static void fs_flush_all(void) { for (int32_t slot = 0; slot < fs_count; slot++) { if (fs_files[slot].open && fs_files[slot].held > 0) { fs_put(&fs_files[slot], NULL, 0); } } }
/* Holds a piece that fits beside what the file holds, and gives a larger one to the system with it. Standard error holds
   nothing, and goes out after everything written before it; nor does a file whose buffer finds no memory. */
int32_t lumo_fs_write(int32_t handle, const uint8_t *from, size_t length) {
  FsFile *file = fs_file(handle);
  if (file == NULL) { return EBADF; }
  if (file->error != 0 || length == 0) { return file->error; }
  if (file->fd == 2) { fs_flush_all(); return fs_put(file, from, length); }
  if (file->out == NULL) { file->out = malloc(FS_CHUNK); }
  if (file->out == NULL || length > FS_CHUNK - file->held) { return fs_put(file, from, length); }
  memcpy(file->out + file->held, from, length); file->held += length;
  return file->terminal && memchr(from, '\n', length) != NULL ? fs_put(file, NULL, 0) : 0;
}
/* Reads once into [into, into + length): how many bytes, 0 at the end, or -1 with file's error in *code. Before it may have
   to wait for someone, what the program has written goes out, so that a question is seen before its answer is read. */
static ptrdiff_t fs_get(const FsFile *file, void *into, size_t length, int32_t *code) {
  if (!file->regular) { fs_flush_all(); }
  for (;;) {
    errno = 0;
    ptrdiff_t got = fs_read_some(file->fd, into, length);
    if (got >= 0) { return got; }
    if (errno == EAGAIN) { fs_wait(file->fd, true); }
    else if (errno != EINTR) { *code = fs_code(); return -1; }
  }
}
static uint8_t *fs_bytes(LumoRegion *region) { return (uint8_t *)(region + 1); }
/* Room in the file's Region for at least one more unread byte: false when there is no memory. The Region grows with the bytes
   it holds, not with what a program asks to see, and moves its bytes to the front only when that frees as much as it moves. */
static bool fs_room(FsFile *file) {
  LumoRegion *region = file->region; size_t end = file->start + file->length;
  bool alone = region != NULL && (region->header.references >> LUMO_FLAG_BITS) == 1;
  if (alone && file->start > 0 && (file->length == 0 || (end == region->capacity && file->start >= file->length))) {
    memmove(fs_bytes(region), fs_bytes(region) + file->start, file->length);
    file->start = 0; end = region->claimed = file->length;
  }
  if (region != NULL && region->claimed == end && region->capacity > end) { return true; }
  size_t capacity = file->length <= FS_CHUNK / 2 ? FS_CHUNK : 2 * file->length;
  LumoBlock block;
  if (!lumo_block_allocate(sizeof *region + capacity, LUMO_CELL_ALIGN, &block)) { return false; }
  LumoRegion *made = block.address;
  *made = (LumoRegion){{LUMO_REFERENCE_ONE | LUMO_DEFAULT_OWNER, NULL, {lumo_default_free, NULL}, block.length}, capacity, file->length, &lumo_w_u8};
  if (region != NULL) { memcpy(fs_bytes(made), fs_bytes(region) + file->start, file->length); lumo_release(region); }
  file->region = made; file->start = 0;
  return true;
}
/* Shows the unread bytes in *seen: LUMO_FS_MORE with at least `least`, LUMO_FS_END with all that are left, LUMO_FS_FULL with
   all there is memory for, or an error code. */
int32_t lumo_fs_peek(int32_t handle, size_t least, LumoSlice *seen) {
  static LumoRegion none;
  FsFile *file = fs_file(handle); int32_t code = LUMO_FS_MORE;
  if (file == NULL) { return EBADF; }
  while (file->length < least && code == LUMO_FS_MORE) {
    if (!fs_room(file)) { code = LUMO_FS_FULL; break; }
    size_t end = file->start + file->length;
    ptrdiff_t got = fs_get(file, fs_bytes(file->region) + end, file->region->capacity - end, &code);
    if (got > 0) { file->length += (size_t)got; file->region->claimed = end + (size_t)got; } else if (got == 0) { code = LUMO_FS_END; }
  }
  if (code <= 0) {
    LumoRegion *region = file->region == NULL ? &none : file->region;
    lumo_retain(region); *seen = (LumoSlice){region, file->start, file->length};
  }
  return code;
}
/* Appends between 1 and `most` unread bytes to *into, within its room: LUMO_FS_MORE, or LUMO_FS_END, LUMO_FS_FULL or an
   error code and *into is as it was. An empty slice without room becomes a slice of the file's own Region. The system
   writes straight into room for a chunk, and into any room when the file's Region finds no memory. */
int32_t lumo_fs_read(int32_t handle, LumoSlice *into, size_t most) {
  FsFile *file = fs_file(handle);
  if (file == NULL) { return EBADF; }
  size_t end = into->start + into->length, room = end == into->region->claimed ? into->region->capacity - end : 0;
  if (most == 0 || (room == 0 && into->length > 0)) { return LUMO_FS_FULL; }
  size_t want = room < most ? room : most;
  LumoSlice seen; int32_t code = LUMO_FS_FULL;
  if (file->length > 0 || want < FS_CHUNK) {
    code = lumo_fs_peek(handle, 1, &seen);
    if (code == LUMO_FS_END || code == LUMO_FS_FULL) { lumo_release(seen.region); }
  }
  if (code == LUMO_FS_FULL && room > 0) {
    ptrdiff_t got = fs_get(file, fs_bytes(into->region) + end, want, &code);
    if (got > 0) { into->region->claimed = end + (size_t)got; into->length += (size_t)got; }
    return got > 0 ? LUMO_FS_MORE : got == 0 ? LUMO_FS_END : code;
  }
  if (code != LUMO_FS_MORE) { return code; }
  size_t count = room == 0 ? most : want;
  if (seen.length < count) { count = seen.length; }
  if (room == 0) { lumo_release(into->region); *into = (LumoSlice){seen.region, seen.start, count}; }
  else {
    memcpy(fs_bytes(into->region) + end, fs_bytes(seen.region) + seen.start, count); lumo_release(seen.region);
    into->region->claimed = end + count; into->length += count;
  }
  file->start += count; file->length -= count;
  return LUMO_FS_MORE;
}
/* Moves up to `most` bytes from one file to another inside the system: how many, 0 when it cannot say more than that, or
   -1. `whole` is a call for two regular files, which may share the bytes on the disk. */
static ptrdiff_t fs_move(const FsFile *to, const FsFile *from, size_t most, bool whole) {
#ifdef __linux__
  return whole ? copy_file_range(from->fd, NULL, to->fd, NULL, fs_step(most), 0) : sendfile(to->fd, from->fd, NULL, fs_step(most));
#else
  (void)to; (void)from; (void)most; (void)whole; return 0;
#endif
}
/* Sends up to `most` bytes of `from` to `to`, counting them in *count: why it stopped, with a failure's code in *code. */
LumoFsStop lumo_fs_send(int32_t to_handle, int32_t from_handle, size_t most, size_t *count, int32_t *code) {
  FsFile *to = fs_file(to_handle), *from = fs_file(from_handle);
  *count = 0; *code = EBADF;
  if (from == NULL) { return LUMO_FS_UNREAD; }
  if (to == NULL) { return LUMO_FS_UNWRITTEN; }
  bool inside = from->regular && from != to, whole = to->regular;
  while (*count < most) {
    if (from->length == 0 && inside) {
      if ((*code = fs_put(to, NULL, 0)) != 0) { return LUMO_FS_UNWRITTEN; }
      ptrdiff_t moved = fs_move(to, from, most - *count, whole);
      if (moved > 0) { *count += (size_t)moved; continue; }
      if (moved < 0 && errno == EINTR) { continue; }
      if (moved < 0 && errno == EAGAIN) { fs_wait(to->fd, false); continue; }
      /* The system cannot do it for this pair, or says 0, as for a file of /proc that has no size: reading decides. */
      if (moved < 0 && whole) { whole = false; } else { inside = false; }
      continue;
    }
    LumoSlice seen; int32_t read = lumo_fs_peek(from_handle, 1, &seen);
    if (read > 0) { *code = read; return LUMO_FS_UNREAD; }
    if (read != LUMO_FS_MORE) { lumo_release(seen.region); return read == LUMO_FS_END ? LUMO_FS_ENDED : LUMO_FS_NO_ROOM; }
    size_t step = seen.length < most - *count ? seen.length : most - *count;
    *code = lumo_fs_write(to_handle, fs_bytes(seen.region) + seen.start, step);
    lumo_release(seen.region);
    if (*code != 0) { return LUMO_FS_UNWRITTEN; }
    from->start += step; from->length -= step; *count += step;
  }
  return LUMO_FS_MOST;
}
int32_t lumo_fs_close(int32_t handle) {
  FsFile *file = fs_file(handle);
  if (file == NULL) { return EBADF; }
  int32_t code = fs_put(file, NULL, 0);
  lumo_release(file->region); free(file->out);
  errno = 0;
  /* After EINTR the descriptor is closed on Linux and may belong to another file, so it is not closed again. */
  if (fs_close_descriptor(file->fd) != 0 && errno != EINTR && code == 0) { code = fs_code(); }
  *file = (FsFile){0};
  return code;
}
/* When main returns or traps: what the files hold goes out, input the program did not take goes back where the file can
   seek, so that the next program reads it, and the buffers are freed. Gives whether an output was lost. */
static bool fs_end(void) {
  bool lost = false;
  fs_flush_all();
  for (int32_t slot = 0; slot < fs_count; slot++) {
    FsFile *file = &fs_files[slot];
    if (!file->open) { continue; }
    if (file->error != 0) { lost = true; fprintf(stderr, "lumo: output lost: %s\n", strerror(file->error)); }
    if (file->regular && file->length > 0) { fs_seek_back(file); }
    lumo_release(file->region); free(file->out);
    *file = (FsFile){0};
  }
  return lost;
}
/* std.test's TestReporter: the test running, what it reported, and the counts of finished tests (lumo.typ, std.test). Its
   lines go through standard output's File, in order with what the program writes there. */
static bool reporter_running, reporter_failed, reporter_skipped;
static size_t reporter_passed, reporter_failures, reporter_skips;
static void reporter_say(const char *text, size_t length) { lumo_fs_write(lumo_fs_standard(1), (const uint8_t *)text, length); }
static void reporter_word(const char *text) { reporter_say(text, strlen(text)); }
static void reporter_text(const char *prefix, LumoString *text) {
  reporter_word(prefix); reporter_say(text->bytes, text->length); reporter_word("\n"); lumo_release(text);
}
void lumo_reporter_start(LumoString *name) { reporter_running = true; reporter_failed = false; reporter_skipped = false; reporter_text("test ", name); }
void lumo_reporter_failure(LumoString *message) { reporter_failed = true; reporter_text("  failed: ", message); }
void lumo_reporter_compared(LumoString *expected, LumoString *actual) { reporter_text("    expected: ", expected); reporter_text("    actual: ", actual); }
void lumo_reporter_note(LumoString *key, LumoString *value) {
  reporter_word("  "); reporter_say(key->bytes, key->length); lumo_release(key); reporter_text(": ", value);
}
void lumo_reporter_skip(LumoString *reason) { reporter_skipped = true; reporter_text("  skipped: ", reason); }
void lumo_reporter_finish(void) {
  reporter_running = false;
  if (reporter_failed) { reporter_failures++; reporter_word("  FAILED\n"); } else if (reporter_skipped) { reporter_skips++; reporter_word("  skipped\n"); } else { reporter_passed++; reporter_word("  ok\n"); }
}
int lumo_reporter_summary(void) {
  char counts[96];
  snprintf(counts, sizeof counts, "%zu passed, %zu failed, %zu skipped\n", reporter_passed, reporter_failures, reporter_skips);
  reporter_word(counts);
  return reporter_failures == 0 ? 0 : 1;
}
const char *lumo_trap_reason = "trap";
// A trap ends the process with 101, as Rust's panic does, apart from the codes main returns (ltir.typ, runtime); a test
// Running under lumo test is reported crashed first.
_Noreturn void lumo_trap(void) {
  if (reporter_running) { reporter_word("  crashed\n"); }
  fs_flush_all();
  fprintf(stderr, "lumo: %s\n", lumo_trap_reason);
  fs_end();
  exit(101);
}
#ifdef _WIN32
#define LUMO_EXIT_CODE(code) (code)
#else
#define LUMO_EXIT_CODE(code) ((code) & 0xFF)
#endif
int lumo_runtime_finish(int code) {
  bool lost = fs_end();
#ifdef LUMO_CHECK
  fprintf(stderr, "lumo: %zu live objects\n", live_objects);
#endif
  const char *stats = getenv("LUMO_STATS");
  if (stats != NULL && strcmp(stats, "1") == 0) { fprintf(stderr, "lumo: %zu allocations\n", allocations); }
  return LUMO_EXIT_CODE(code) == 0 && (lost || live_objects != 0) ? 1 : code;
}

/* A float's bits in its type, whose precision names it: 24 for f32 and 53 for f64. Every value is held as a double, which
   has all of f32's. Every NaN is one value, so its bits are always the same. */
static uint64_t float_infinity(int precision) { return precision == FLT_MANT_DIG ? UINT64_C(0x7F800000) : UINT64_C(0x7FF0000000000000); }
uint64_t lumo_float_bits(double value, int precision) {
  uint64_t bits = 0; uint32_t narrow; float single = (float)value;
  if (value != value) { return float_infinity(precision) | UINT64_C(1) << (precision - 2); }
  if (precision == DBL_MANT_DIG) { memcpy(&bits, &value, sizeof bits); return bits; }
  memcpy(&narrow, &single, sizeof narrow); return narrow;
}
double lumo_float_of(uint64_t bits, int precision) {
  double value; uint32_t narrow = (uint32_t)bits; float single;
  if (precision == DBL_MANT_DIG) { memcpy(&value, &bits, sizeof value); return value; }
  memcpy(&single, &narrow, sizeof single); return single;
}

/* Float text by exact arithmetic on big naturals, so it is the same with every libc and locale. The largest number met is
   an 801-digit text times 2^1100 or 10^1131, below 2^4200. */
enum { BIG_WORDS = 140, READ_DIGITS = 800 };
typedef struct { size_t length; uint32_t words[BIG_WORDS]; } Big;
static Big big_of(uint64_t value) { Big big = {0, {0}}; for (; value != 0; value >>= 32) { big.words[big.length++] = (uint32_t)value; } return big; }
/* big * by + add */
static void big_scale(Big *big, uint32_t by, uint32_t add) {
  uint64_t carry = add;
  for (size_t index = 0; index < big->length; index++) { carry += (uint64_t)big->words[index] * by; big->words[index] = (uint32_t)carry; carry >>= 32; }
  if (carry != 0) { assert(big->length < BIG_WORDS); big->words[big->length++] = (uint32_t)carry; }
}
static void big_tens(Big *big, int64_t power) { for (; power >= 9; power -= 9) { big_scale(big, 1000000000u, 0); } for (; power > 0; power--) { big_scale(big, 10, 0); } }
static void big_shift(Big *big, int64_t bits) {
  size_t words = (size_t)(bits / 32); unsigned rest = (unsigned)(bits % 32);
  if (big->length == 0) { return; }
  if (rest != 0) { big_scale(big, (uint32_t)1 << rest, 0); }
  if (words == 0) { return; }
  assert(big->length + words <= BIG_WORDS);
  memmove(big->words + words, big->words, big->length * sizeof(uint32_t)); memset(big->words, 0, words * sizeof(uint32_t)); big->length += words;
}
static int64_t big_bits(const Big *big) { return big->length == 0 ? 0 : (int64_t)big->length * 32 - __builtin_clz(big->words[big->length - 1]); }
static int big_compare(const Big *left, const Big *right) {
  if (left->length != right->length) { return left->length < right->length ? -1 : 1; }
  for (size_t index = left->length; index-- > 0;) { if (left->words[index] != right->words[index]) { return left->words[index] < right->words[index] ? -1 : 1; } }
  return 0;
}
static void big_subtract(Big *left, const Big *right) {
  int64_t borrow = 0;
  for (size_t index = 0; index < left->length; index++) {
    borrow += (int64_t)left->words[index] - (index < right->length ? right->words[index] : 0); left->words[index] = (uint32_t)borrow; borrow >>= 32;
  }
  while (left->length > 0 && left->words[left->length - 1] == 0) { left->length--; }
}
static Big big_sum(const Big *left, const Big *right) {
  Big sum = left->length >= right->length ? *left : *right; const Big *other = left->length >= right->length ? right : left; uint64_t carry = 0;
  for (size_t index = 0; index < sum.length; index++) { carry += (uint64_t)sum.words[index] + (index < other->length ? other->words[index] : 0); sum.words[index] = (uint32_t)carry; carry >>= 32; }
  if (carry != 0) { assert(sum.length < BIG_WORDS); sum.words[sum.length++] = (uint32_t)carry; }
  return sum;
}
/* The exponent of the type's smallest value above 0. */
static int64_t float_lowest(int precision) { return precision == FLT_MANT_DIG ? -149 : -1074; }
/* numerator / denominator, not 0, rounded once, ties to even; runtime/float.ts's nearestBits. */
static uint64_t float_nearest(Big numerator, Big denominator, int precision) {
  int64_t exponent = big_bits(&numerator) - big_bits(&denominator) - precision;
  Big limit = denominator, scaled = numerator;
  if (exponent + precision >= 0) { big_shift(&limit, exponent + precision); } else { big_shift(&scaled, -exponent - precision); }
  if (big_compare(&scaled, &limit) >= 0) { exponent += 1; }
  if (exponent < float_lowest(precision)) { exponent = float_lowest(precision); }
  if (exponent >= 0) { big_shift(&denominator, exponent); } else { big_shift(&numerator, -exponent); }
  uint64_t quotient = 0;
  for (int bit = precision; bit >= 0; bit--) {
    Big part = denominator;
    if (big_bits(&denominator) + bit > big_bits(&numerator) + 1) { continue; }
    big_shift(&part, bit);
    if (big_compare(&numerator, &part) >= 0) { big_subtract(&numerator, &part); quotient |= UINT64_C(1) << bit; }
  }
  big_shift(&numerator, 1);
  int rest = big_compare(&numerator, &denominator);
  if (rest > 0 || (rest == 0 && (quotient & 1) != 0)) { quotient += 1; }
  uint64_t bits = ((uint64_t)(exponent - float_lowest(precision)) << (precision - 1)) + quotient;
  return bits >= float_infinity(precision) ? float_infinity(precision) : bits;
}
static bool float_word(const char *text, size_t length, const char *word) {
  if (strlen(word) != length) { return false; }
  for (size_t index = 0; index < length; index++) { if ((text[index] | 0x20) != word[index]) { return false; } }
  return true;
}
int lumo_float_read(const char *text, size_t length, int precision, double *value) {
  if (length == 0) { return 1; }
  double sign = text[0] == '-' ? -1 : 1; size_t at = text[0] == '+' || text[0] == '-' ? 1 : 0;
  if (float_word(text + at, length - at, "inf") || float_word(text + at, length - at, "infinity")) { *value = sign * INFINITY; return 0; }
  if (float_word(text + at, length - at, "nan")) { *value = NAN; return 0; }
  Big digits = {0, {0}}; size_t kept = 0; bool any = false, point = false, more = false; int64_t exponent = 0;
  for (; at < length; at++) {
    char character = text[at];
    if (character == '.' && !point) { point = true; continue; }
    if (character < '0' || character > '9') { break; }
    any = true;
    if (kept == 0 && character == '0') { exponent -= point; continue; }
    /* No value halfway between two floats has more than 767 digits, so past 800 only whether any is not 0 matters. */
    if (kept < READ_DIGITS) { big_scale(&digits, 10, (uint32_t)(character - '0')); kept++; exponent -= point; } else { more = more || character != '0'; exponent += !point; }
  }
  if (!any) { return 2; }
  if (at < length) {
    if (text[at] != 'e' && text[at] != 'E') { return 2; }
    at++; bool minus = false;
    if (at < length && (text[at] == '+' || text[at] == '-')) { minus = text[at] == '-'; at++; }
    if (at == length) { return 2; }
    int64_t written = 0;
    for (; at < length; at++) { if (text[at] < '0' || text[at] > '9') { return 2; } if (written < INT64_C(100000000000000000)) { written = written * 10 + (text[at] - '0'); } }
    exponent += minus ? -written : written;
  }
  if (kept == 0) { *value = sign * 0.0; return 0; }
  int64_t place = exponent + (int64_t)kept;
  if (place < -400) { *value = sign * 0.0; return 0; }
  if (place > 400) { return sign < 0 ? 4 : 3; }
  if (more) { big_scale(&digits, 10, 1); exponent -= 1; }
  Big denominator = big_of(1);
  if (exponent >= 0) { big_tens(&digits, exponent); } else { big_tens(&denominator, -exponent); }
  uint64_t magnitude = float_nearest(digits, denominator, precision);
  if (magnitude == float_infinity(precision)) { return sign < 0 ? 4 : 3; }
  *value = sign * lumo_float_of(magnitude, precision);
  return 0;
}
/* The fewest digits that read back as the value, and the closest of those (Steele and White's algorithm): the value and
   the halfway points around it are kept as exact fractions over `scale`, in quarters of the last place. */
size_t lumo_float_write(double value, int precision, char *text) {
  size_t length = 0;
  if (value != value) { memcpy(text, "NaN", 3); return 3; }
  if (signbit(value)) { text[length++] = '-'; value = -value; }
  if (value == 0) { memcpy(text + length, "0.0", 3); return length + 3; }
  if (value == INFINITY) { memcpy(text + length, "inf", 3); return length + 3; }
  uint64_t bits = lumo_float_bits(value, precision);
  uint64_t field = bits >> (precision - 1), fraction = bits & ((UINT64_C(1) << (precision - 1)) - 1);
  uint64_t mantissa = field == 0 ? fraction : fraction | UINT64_C(1) << (precision - 1);
  int64_t exponent = float_lowest(precision) + (field == 0 ? 0 : (int64_t)field - 1) - 2;
  bool even = (mantissa & 1) == 0;
  Big middle = big_of(mantissa * 4), low = big_of(fraction == 0 && field > 1 ? 1 : 2), high = big_of(2), scale = big_of(1);
  if (exponent >= 0) { big_shift(&middle, exponent); big_shift(&low, exponent); big_shift(&high, exponent); } else { big_shift(&scale, -exponent); }
  /* The value is 0.d1 d2 ... * 10^point. */
  int point = 0;
  for (;; point++) { Big top = big_sum(&middle, &high); int order = big_compare(&top, &scale); if (order < 0 || (order == 0 && !even)) { break; } big_scale(&scale, 10, 0); }
  for (;; point--) {
    Big top = big_sum(&middle, &high); big_scale(&top, 10, 0); int order = big_compare(&top, &scale);
    if (order > 0 || (order == 0 && even)) { break; }
    big_scale(&middle, 10, 0); big_scale(&low, 10, 0); big_scale(&high, 10, 0);
  }
  char digits[20]; int count = 0;
  for (bool done = false; !done;) {
    big_scale(&middle, 10, 0); big_scale(&low, 10, 0); big_scale(&high, 10, 0);
    int digit = 0;
    while (big_compare(&middle, &scale) >= 0) { big_subtract(&middle, &scale); digit++; }
    int below = big_compare(&middle, &low); Big top = big_sum(&middle, &high); int above = big_compare(&top, &scale);
    bool down = below < 0 || (below == 0 && even), up = above > 0 || (above == 0 && even);
    if (down || up) {
      Big twice = middle; big_shift(&twice, 1); int half = big_compare(&twice, &scale);
      if (up && (!down || half > 0 || (half == 0 && (digit & 1) != 0))) { digit++; }
      done = true;
    }
    digits[count++] = (char)('0' + digit);
  }
  while (count > 1 && digits[count - 1] == '0') { count--; }
  if (point > 16 || point < -3) {
    text[length++] = digits[0];
    if (count > 1) { text[length++] = '.'; memcpy(text + length, digits + 1, (size_t)count - 1); length += (size_t)count - 1; }
    text[length++] = 'e'; int shown = point - 1;
    if (shown < 0) { text[length++] = '-'; shown = -shown; }
    char tail[4]; int width = 0; do { tail[width++] = (char)('0' + shown % 10); shown /= 10; } while (shown != 0);
    while (width > 0) { text[length++] = tail[--width]; }
    return length;
  }
  if (point <= 0) { memcpy(text + length, "0.", 2); length += 2; for (int zero = point; zero < 0; zero++) { text[length++] = '0'; } memcpy(text + length, digits, (size_t)count); return length + (size_t)count; }
  for (int index = 0; index < point; index++) { text[length++] = index < count ? digits[index] : '0'; }
  text[length++] = '.';
  if (count <= point) { text[length++] = '0'; } else { memcpy(text + length, digits + point, (size_t)(count - point)); length += (size_t)(count - point); }
  return length;
}
