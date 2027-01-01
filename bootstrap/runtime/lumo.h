#ifndef LUMO_H
#define LUMO_H

#include <float.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>
/* Float operations round once to their type (core's float.lumo): no wider intermediate results, no a * b + c fused into
   one operation, no fast math. GCC has no FP_CONTRACT pragma, so the build also passes -ffp-contract=off. */
#pragma STDC FP_CONTRACT OFF
/* Whether they do under the compiler's flags, which a program that has floats asserts: not under -ffast-math, nor on 32-bit
   x86 without -msse2 -mfpmath=sse. */
#if defined(__FAST_MATH__) || (defined(__FINITE_MATH_ONLY__) && __FINITE_MATH_ONLY__)
#define LUMO_IEEE_FLOATS 0
#else
#define LUMO_IEEE_FLOATS (FLT_EVAL_METHOD == 0)
#endif
/* A function of a float type takes the type's precision, FLT_MANT_DIG for f32 or DBL_MANT_DIG for f64, and holds its values
   as doubles. The bits of a value, and the value of bits: */
uint64_t lumo_float_bits(double value, int precision);
double lumo_float_of(uint64_t bits, int precision);
/* Writes core's to_string, whose longest text is -2.2250738585072014e-308 and the like, and gives its length. */
#define LUMO_FLOAT_TEXT 32
size_t lumo_float_write(double value, int precision, char *text);
/* Reads a text as core's parse: 0 for a value, else 1 for empty, 2 invalid, 3 pos_overflow and 4 neg_overflow. */
int lumo_float_read(const char *text, size_t length, int precision, double *value);

/* A compiler that does not know musttail, such as GCC before 15 under LUMO_ASAN_CC=gcc, makes such a call an ordinary
   one, which it may still turn into a jump. */
#if defined(__has_attribute) && __has_attribute(musttail)
#define LUMO_MUSTTAIL __attribute__((musttail))
#else
#define LUMO_MUSTTAIL
#endif
/* A struct or union crosses a call as 64-bit words (c-operands.ts): the caller passes LUMO_WORD of each, and the callee
   puts the value together again. Words past the value's end are 0. */
static inline uint64_t lumo_word(const void *value, size_t size, size_t at) {
  uint64_t word = 0; size_t start = at * sizeof word;
  if (start < size) { memcpy(&word, (const unsigned char *)value + start, size - start < sizeof word ? size - start : sizeof word); }
  return word;
}
#define LUMO_WORD(value, at) lumo_word(&(value), sizeof(value), at)
#define LUMO_JOIN(value, ...) do { uint64_t words[] = {__VA_ARGS__}; _Static_assert(sizeof(value) <= sizeof words, "a value passed in too few words"); memcpy(&(value), words, sizeof(value)); } while (0)
#define LUMO_ALIGN_CONSTANT(size) (((size) + _Alignof(max_align_t) - 1) / _Alignof(max_align_t) * _Alignof(max_align_t))

/* Memory an allocator gave: its address and the length the allocator granted, which may exceed the length asked for. */
typedef struct { void *address; size_t length; } LumoBlock;

/* What frees a heap cell's Block, the Alloc it came from: a function the runtime can call and the context it is called
   with. The runtime's default Alloc frees through lumo_block_free and needs no context. A cell made through a program's
   own Alloc cap records a trampoline the program generates and the retained cap cell; the trampoline calls the cap's
   free and releases the cap. The generated cap layouts differ per program, so the runtime reaches them only through such
   a function, and two words are all a cell spends on its owner. */
typedef struct { void (*free)(void *context, LumoBlock block, size_t align); void *context; } LumoOwner;

/* The Alloc a cell is built from (ltir.typ 셀 할당): `allocate` gets a Block of at least `size` bytes, aligned for any
   value, through the program's Alloc cap `context`, or fails; `owner` is that Alloc's free, which the cell's header
   records. NULL stands for the runtime's default Alloc, whose cells take the fast path. A context of an owner other than
   the default is a cap cell, which each cell retains and the owner's trampoline releases. */
typedef struct { bool (*allocate)(void *context, size_t size, LumoBlock *block); void *context; LumoOwner owner; } LumoAllocator;

/* The low bits of a header's first word are flags; the reference count is counted above them.
   SHARED marks a cell shared with other threads, whose count would change atomically; nothing sets it yet.
   DEFAULT_OWNER marks a cell whose Block came from the runtime's default Alloc. */
#define LUMO_FLAG_BITS 2
#define LUMO_SHARED ((size_t)1)
#define LUMO_DEFAULT_OWNER ((size_t)2)
#define LUMO_FLAGS (((size_t)1 << LUMO_FLAG_BITS) - 1)
#define LUMO_REFERENCE_ONE ((size_t)1 << LUMO_FLAG_BITS)
/* Every heap cell's Block is aligned for any value, so its Alloc's free is handed this alignment. */
#define LUMO_CELL_ALIGN _Alignof(max_align_t)

/* A heap cell's header sits at the front of the cell's Block, which holds the cell's contents after it.
   A static cell has a reference count of 0 (an all-zero header) and is never freed. A cell in a C stack frame, such as
   a handler a with installed, is counted but has no owner: its last release disposes it and frees nothing.
   Otherwise the last release disposes the cell and hands the Block, of `length` bytes, to `owner`. */
typedef struct LumoHeader LumoHeader;
struct LumoHeader {
  size_t references;
  void (*dispose)(LumoHeader *);
  LumoOwner owner;
  size_t length;
};

typedef struct LumoWitness LumoWitness;
typedef struct {
  const LumoWitness *witness;
  size_t offset;
  int tag;
} LumoField;
struct LumoWitness {
  size_t size;
  size_t alignment;
  void (*dup)(const LumoWitness *, void *, const void *);
  void (*drop)(const LumoWitness *, void *);
  size_t count;
  const LumoField *fields;
  bool sum;
  bool tag;
};

extern const LumoWitness lumo_w_i8, lumo_w_i16, lumo_w_i32, lumo_w_i64;
extern const LumoWitness lumo_w_u8, lumo_w_u16, lumo_w_u32, lumo_w_u64;
extern const LumoWitness lumo_w_f32, lumo_w_f64;
extern const LumoWitness lumo_w_usize, lumo_w_isize, lumo_w_tag, lumo_w_pointer;
extern const LumoWitness lumo_w_string, lumo_w_unit, lumo_w_block, lumo_w_region;
/* An address the program does not count, such as an abort boundary, a hole or a reuse token. */
extern const LumoWitness lumo_w_address;

typedef struct { unsigned char unused; } LumoUnit;
/* A String's UTF-8 bytes, which may hold NUL, so the length counts them. A String made at run time keeps its bytes
   right after this struct in the same Block (tail allocation), and `bytes` points there; a static String's `bytes`
   points to a C string literal. */
typedef struct { LumoHeader header; size_t length; const char *bytes; } LumoString;
/* A Region made through Layout[T] holds `capacity` slots of T after this struct in the same Block; those before `claimed`
   are written, and its dispose drops their values. The empty Region is a static cell of capacity 0. */
typedef struct { _Alignas(max_align_t) LumoHeader header; size_t capacity; size_t claimed; } LumoRegion;
typedef struct LumoMu LumoMu;
typedef struct {
  LumoHeader header;
  const void *boundary;
  const void *required;
  size_t count;
  const LumoField *fields;
  size_t type_count;
  const LumoWitness *const *types;
} LumoEnv;

typedef struct {
  void *value;
  const LumoWitness *witness;
} LumoBoundary;
/* A function value: its environment, and code that takes the value itself first. Calls cast the code to the prototype the
   value's type gives. */
typedef struct { LumoEnv env; void (*code)(void); } LumoClosure;

size_t lumo_align(size_t size, size_t alignment);
/* A cell of `size` bytes, header included, in a Block from the runtime's default Alloc; running out of memory traps. */
void *lumo_allocate(size_t size, void (*dispose)(LumoHeader *));
/* The same from `allocator`, or from the default when it is NULL. */
void *lumo_allocate_from(const LumoAllocator *allocator, size_t size, void (*dispose)(LumoHeader *));
/* The free the cells of the runtime's default Alloc record, which needs no context. */
void lumo_default_free(void *context, LumoBlock block, size_t align);
/* A cell with a reference count of 0 is static; an odd pointer is an immediate, such as a nullary mu value. */
static inline bool lumo_counted(const void *cell) {
  return cell != NULL && ((uintptr_t)cell & 1) == 0 && (((const LumoHeader *)cell)->references >> LUMO_FLAG_BITS) != 0;
}
/* Disposes a cell whose last reference is gone and gives its Block back. */
void lumo_dispose(LumoHeader *header);
/* Counting takes a few instructions where the code counts; only the last release calls the runtime. */
static inline void lumo_retain(void *cell) {
  if (lumo_counted(cell)) { ((LumoHeader *)cell)->references += LUMO_REFERENCE_ONE; }
}
static inline void lumo_release(void *cell) {
  if (!lumo_counted(cell)) { return; }
  LumoHeader *header = (LumoHeader *)cell;
  header->references -= LUMO_REFERENCE_ONE;
  if ((header->references >> LUMO_FLAG_BITS) == 0) { lumo_dispose(header); }
}
void lumo_plain_dup(const LumoWitness *, void *, const void *);
void lumo_plain_drop(const LumoWitness *, void *);
void lumo_pointer_dup(const LumoWitness *, void *, const void *);
void lumo_pointer_drop(const LumoWitness *, void *);
void lumo_aggregate_dup(const LumoWitness *, void *, const void *);
void lumo_aggregate_drop(const LumoWitness *, void *);
/* The witness of a composed type (ltir.typ witness 전달): the interned one of its shape, which lives as long as the program.
   `site` is the composing place's memory of the last one, which it returns when the fields' witnesses are the same. */
const LumoWitness *lumo_intern(const LumoWitness **site, size_t count, const LumoField *fields, bool sum);
LumoEnv *lumo_environment(const LumoAllocator *allocator, size_t prefix, size_t count, const LumoWitness *const *witnesses, const void *const *values, size_t type_count, const LumoWitness *const *types, const void *boundary);
void *lumo_capture(const LumoEnv *env, size_t index);
/* The same in a frame cell (lipir.typ 프레임 셀): `memory`, at least `length` bytes the frame holds, whose last release
   disposes the contents and frees nothing. */
LumoEnv *lumo_environment_in(void *memory, size_t length, size_t prefix, size_t count, const LumoWitness *const *witnesses, const void *const *values, size_t type_count, const LumoWitness *const *types);
/* A reuse token is taken only when its owner is the one `allocator` records; otherwise it is freed and a new Block taken. */
LumoMu *lumo_roll(const LumoAllocator *allocator, const LumoWitness *witness, const void *value, LumoHeader **reuse);
LumoMu *lumo_roll_in(void *memory, size_t length, const LumoWitness *witness, const void *value);
LumoHeader *lumo_unroll_reuse(const LumoWitness *witness, void *value, LumoMu *cell);
/* Drops a cell; when that gave up its last reference, keeps its Block as a reuse token, its contents dropped. */
LumoHeader *lumo_drop_reuse(const LumoWitness *witness, LumoMu *cell);
/* Frees a reuse token that a cell of another size cannot take, and gives NULL. */
LumoHeader **lumo_reuse_none(LumoHeader **token);
void lumo_unroll(const LumoWitness *witness, void *value, LumoMu *cell);
/* An abort to `boundary` with `value`: writes the value where the boundary's catch reads it and gives the boundary, which
   the aborting function returns beside its result (lipir.typ 백엔드 C). */
const LumoBoundary *lumo_abort_with(const LumoBoundary *boundary, const void *value);
LumoString *lumo_string_text(const char *text);
/* A std.os OsString the runtime makes: its String, or the Region of its bytes, all claimed, when they are not UTF-8. The
   other is NULL. */
typedef struct { LumoString *text; LumoRegion *bytes; } LumoOsString;
/* std.cli's Args: the arguments main was given, without the program's name, in static cells. */
void lumo_args_start(int argc, char **argv);
size_t lumo_args_len(void);
LumoOsString lumo_args_get(size_t at);
bool lumo_block_allocate(size_t size, size_t align, LumoBlock *block);
bool lumo_block_remap(LumoBlock *block, size_t align, size_t size);
void lumo_block_free(LumoBlock block, size_t align);
/* std.fs's Fs. open gives a handle, 0 when no file can have the name, or the negated error code; write, flush and close give 0
   or the error code. peek and read give an error code or one of these. */
enum { LUMO_FS_MORE = 0, LUMO_FS_END = -1, LUMO_FS_FULL = -2 };
/* Why send stopped: the source ended, it sent as much as asked, there was no memory to read into, or a side failed. */
typedef enum { LUMO_FS_ENDED, LUMO_FS_MOST, LUMO_FS_NO_ROOM, LUMO_FS_UNREAD, LUMO_FS_UNWRITTEN } LumoFsStop;
/* The bytes [start, start + length) of a Region of bytes, as core's Bytes holds them. */
typedef struct { LumoRegion *region; size_t start, length; } LumoSlice;
bool lumo_fs_is_windows(void);
int32_t lumo_fs_open(const char *path, size_t length, bool create);
int32_t lumo_fs_peek(int32_t handle, size_t least, LumoSlice *seen);
int32_t lumo_fs_read(int32_t handle, LumoSlice *into, size_t most);
int32_t lumo_fs_write(int32_t handle, const uint8_t *from, size_t length);
LumoFsStop lumo_fs_send(int32_t to, int32_t from, size_t most, size_t *count, int32_t *code);
int32_t lumo_fs_flush(int32_t handle);
int32_t lumo_fs_close(int32_t handle);
int32_t lumo_fs_standard(int32_t stream);
/* std.test's TestReporter, which lumo test gives main: each operation writes its line of the report to standard output and takes
   its Strings' references. lumo_reporter_summary writes the counts and gives the exit code: 1 when a test failed. */
void lumo_reporter_start(LumoString *name);
void lumo_reporter_failure(LumoString *message);
void lumo_reporter_compared(LumoString *expected, LumoString *actual);
void lumo_reporter_note(LumoString *key, LumoString *value);
void lumo_reporter_skip(LumoString *reason);
void lumo_reporter_finish(void);
int lumo_reporter_summary(void);
/* Ends the program's files when main has returned `code`, and gives the process's exit code: 1 in place of 0 when an output
   was lost or a value was never freed. */
int lumo_runtime_finish(int code);
/* Why the next trap happens; runtime code that traps for a reason sets it first, and a trap a program performs says "trap". */
extern const char *lumo_trap_reason;
_Noreturn void lumo_trap(void);

#endif
