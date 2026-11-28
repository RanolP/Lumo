#include "lumo.h"

#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { LUMO_STRING = 1, LUMO_TUPLE, LUMO_CLOSURE, LUMO_BUNDLE };

typedef struct {
  uint32_t magic;
  uint32_t references;
  uint32_t kind;
} Header;

typedef struct { Header header; char *text; } String;
typedef struct { Header header; size_t count; LumoValue items[]; } Tuple;
typedef struct {
  Header header;
  LumoCode code;
  size_t capture_count;
  size_t boundary;
  LumoValue bound_capabilities;
  LumoValue captures[];
} Closure;
typedef struct { size_t key; LumoValue value; int borrowed; } Entry;
typedef struct { Header header; size_t count; Entry entries[]; } Bundle;

static const uint32_t LIVE_MAGIC = 0x4c554d4f;
static const uint32_t DEAD_MAGIC = 0xdeadc0de;
static const char *const *tag_names;
static size_t tag_count;
static size_t next_boundary = 1;
#ifdef LUMO_CHECK
static ptrdiff_t live_objects;
#endif

static int is_heap(LumoValue value) { return value != 0 && (value & 1u) == 0; }

static Header *header(LumoValue value) {
  assert(is_heap(value));
  Header *result = (Header *)value;
#ifdef LUMO_CHECK
  assert(result->magic == LIVE_MAGIC);
#endif
  return result;
}

static void *allocate(size_t size, uint32_t kind) {
  Header *result = calloc(1, size);
  if (result == NULL) abort();
  result->magic = LIVE_MAGIC;
  result->references = 1;
  result->kind = kind;
#ifdef LUMO_CHECK
  live_objects += 1;
#endif
  return result;
}

static char *copy_text(const char *text) {
  size_t size = strlen(text) + 1;
  char *result = malloc(size);
  if (result == NULL) abort();
  memcpy(result, text, size);
  return result;
}

void lumo_runtime_init(const char *const *tags, size_t count) {
  tag_names = tags;
  tag_count = count;
}

int lumo_runtime_finish(void) {
#ifdef LUMO_CHECK
  fprintf(stderr, "lumo: %td live objects\n", live_objects);
  return live_objects == 0 ? 0 : 1;
#else
  return 0;
#endif
}

LumoValue lumo_tag(size_t id) { return ((LumoValue)id << 1u) | 1u; }

size_t lumo_tag_id(LumoValue value) {
  if ((value & 1u) != 0) return value >> 1u;
  Header *value_header = header(value);
  assert(value_header->kind == LUMO_STRING);
  const char *text = ((String *)value)->text;
  for (size_t id = 0; id < tag_count; id += 1) if (strcmp(tag_names[id], text) == 0) return id;
  assert(!"string is not an interned tag");
  return 0;
}

LumoValue lumo_string(size_t id) {
  String *result = allocate(sizeof(*result), LUMO_STRING);
  assert(id < tag_count);
  result->text = copy_text(tag_names[id]);
  return (LumoValue)result;
}

LumoValue lumo_string_text(const char *text) {
  String *result = allocate(sizeof(*result), LUMO_STRING);
  result->text = copy_text(text);
  return (LumoValue)result;
}

const char *lumo_text(LumoValue value) {
  if ((value & 1u) != 0) {
    size_t id = value >> 1u;
    assert(id < tag_count);
    return tag_names[id];
  }
  Header *value_header = header(value);
  assert(value_header->kind == LUMO_STRING);
  return ((String *)value)->text;
}

LumoValue lumo_tuple(size_t count, LumoValue *items) {
  Tuple *result = allocate(sizeof(*result) + count * sizeof(*items), LUMO_TUPLE);
  result->count = count;
  memcpy(result->items, items, count * sizeof(*items));
  return (LumoValue)result;
}

size_t lumo_tuple_count(LumoValue value) {
  Header *value_header = header(value);
  assert(value_header->kind == LUMO_TUPLE);
  return ((Tuple *)value)->count;
}

LumoValue lumo_tuple_take(LumoValue value, size_t index) {
  Tuple *tuple = (Tuple *)header(value);
  assert(tuple->header.kind == LUMO_TUPLE && index < tuple->count);
  LumoValue result = tuple->items[index];
  tuple->items[index] = 0;
  return result;
}

LumoValue lumo_tuple_get(LumoValue value, size_t index) {
  Tuple *tuple = (Tuple *)header(value);
  assert(tuple->header.kind == LUMO_TUPLE && index < tuple->count);
  return tuple->items[index];
}

void lumo_tuple_finish_take(LumoValue value) {
  Tuple *tuple = (Tuple *)header(value);
  assert(tuple->header.kind == LUMO_TUPLE && tuple->header.references == 1);
  for (size_t index = 0; index < tuple->count; index += 1) assert(tuple->items[index] == 0);
  tuple->header.magic = DEAD_MAGIC;
#ifdef LUMO_CHECK
  live_objects -= 1;
#endif
  free(tuple);
}

// A closure made inside a handler clause aborts to the clause's boundary, so it keeps the boundary it was made under.
LumoValue lumo_closure_at(LumoCode code, size_t capture_count, LumoValue *captures, size_t boundary) {
  Closure *result = allocate(sizeof(*result) + capture_count * sizeof(*captures), LUMO_CLOSURE);
  result->boundary = boundary;
  result->code = code;
  result->capture_count = capture_count;
  memcpy(result->captures, captures, capture_count * sizeof(*captures));
  return (LumoValue)result;
}

LumoValue lumo_closure(LumoCode code, size_t capture_count, LumoValue *captures) {
  return lumo_closure_at(code, capture_count, captures, 0);
}

LumoResult lumo_call(LumoValue closure_value, LumoValue capabilities, size_t argc, LumoValue *argv) {
  Closure *closure = (Closure *)header(closure_value);
  assert(closure->header.kind == LUMO_CLOSURE);
  LumoValue effective = capabilities;
  if (closure->bound_capabilities != 0) effective = lumo_bundle_overlay(capabilities, closure->bound_capabilities);
  LumoResult result = closure->code(effective, closure->captures, closure->boundary, argc, argv);
  if (effective != capabilities) lumo_drop(effective);
  lumo_drop(closure_value);
  return result;
}

LumoValue lumo_bundle(size_t count, const size_t *keys, LumoValue *values) {
  Bundle *result = allocate(sizeof(*result) + count * sizeof(Entry), LUMO_BUNDLE);
  result->count = count;
  for (size_t index = 0; index < count; index += 1) result->entries[index] = (Entry){keys[index], values[index], 0};
  return (LumoValue)result;
}

LumoValue lumo_bundle_get(LumoValue bundle_value, size_t key) {
  Bundle *bundle = (Bundle *)header(bundle_value);
  assert(bundle->header.kind == LUMO_BUNDLE);
  for (size_t index = bundle->count; index > 0; index -= 1) {
    if (bundle->entries[index - 1].key == key) return bundle->entries[index - 1].value;
  }
  assert(!"missing Lumo bundle entry");
  return 0;
}

void lumo_bundle_borrow(LumoValue bundle_value, size_t key, LumoValue value) {
  Bundle *bundle = (Bundle *)header(bundle_value);
  assert(bundle->header.kind == LUMO_BUNDLE);
  for (size_t index = 0; index < bundle->count; index += 1) {
    if (bundle->entries[index].key != key) continue;
    bundle->entries[index].value = value;
    bundle->entries[index].borrowed = 1;
    return;
  }
  assert(!"missing Lumo bundle entry");
}

LumoValue lumo_bundle_overlay(LumoValue outer_value, LumoValue inner_value) {
  Bundle *outer = (Bundle *)header(outer_value);
  Bundle *inner = (Bundle *)header(inner_value);
  assert(outer->header.kind == LUMO_BUNDLE && inner->header.kind == LUMO_BUNDLE);
  size_t count = outer->count + inner->count;
  size_t *keys = malloc(count * sizeof(*keys));
  LumoValue *values = malloc(count * sizeof(*values));
  if ((count != 0) && (keys == NULL || values == NULL)) abort();
  for (size_t index = 0; index < outer->count; index += 1) {
    keys[index] = outer->entries[index].key;
    values[index] = lumo_dup(outer->entries[index].value);
  }
  for (size_t index = 0; index < inner->count; index += 1) {
    keys[outer->count + index] = inner->entries[index].key;
    values[outer->count + index] = lumo_dup(inner->entries[index].value);
  }
  LumoValue result = lumo_bundle(count, keys, values);
  free(keys);
  free(values);
  return result;
}

size_t lumo_boundary(void) { return next_boundary++; }

static LumoValue install_value(LumoValue value, size_t boundary, LumoValue outer) {
  Header *value_header = header(value);
  if (value_header->kind == LUMO_CLOSURE) {
    Closure *source = (Closure *)value;
    LumoValue *captures = malloc(source->capture_count * sizeof(*captures));
    if (source->capture_count != 0 && captures == NULL) abort();
    for (size_t index = 0; index < source->capture_count; index += 1) captures[index] = lumo_dup(source->captures[index]);
    LumoValue installed = lumo_closure(source->code, source->capture_count, captures);
    free(captures);
    Closure *closure = (Closure *)installed;
    closure->boundary = boundary;
    closure->bound_capabilities = lumo_dup(outer);
    return installed;
  }
  assert(value_header->kind == LUMO_BUNDLE);
  Bundle *source = (Bundle *)value;
  size_t *keys = malloc(source->count * sizeof(*keys));
  LumoValue *values = malloc(source->count * sizeof(*values));
  if (source->count != 0 && (keys == NULL || values == NULL)) abort();
  for (size_t index = 0; index < source->count; index += 1) {
    keys[index] = source->entries[index].key;
    values[index] = install_value(source->entries[index].value, boundary, outer);
  }
  LumoValue installed = lumo_bundle(source->count, keys, values);
  free(keys);
  free(values);
  return installed;
}

LumoValue lumo_handler_install(LumoValue handler, size_t boundary, LumoValue outer_capabilities) {
  return install_value(handler, boundary, outer_capabilities);
}

LumoValue lumo_dup(LumoValue value) {
  if (is_heap(value)) header(value)->references += 1;
  return value;
}

void lumo_drop(LumoValue value) {
  if (!is_heap(value)) return;
  Header *value_header = header(value);
  assert(value_header->references > 0);
  value_header->references -= 1;
  if (value_header->references != 0) return;
  uint32_t kind = value_header->kind;
  if (kind == LUMO_STRING) {
    free(((String *)value)->text);
  } else if (kind == LUMO_TUPLE) {
    Tuple *tuple = (Tuple *)value;
    for (size_t index = 0; index < tuple->count; index += 1) lumo_drop(tuple->items[index]);
  } else if (kind == LUMO_CLOSURE) {
    Closure *closure = (Closure *)value;
    for (size_t index = 0; index < closure->capture_count; index += 1) lumo_drop(closure->captures[index]);
    lumo_drop(closure->bound_capabilities);
  } else if (kind == LUMO_BUNDLE) {
    Bundle *bundle = (Bundle *)value;
    for (size_t index = 0; index < bundle->count; index += 1) {
      if (!bundle->entries[index].borrowed) lumo_drop(bundle->entries[index].value);
    }
  }
  value_header->magic = DEAD_MAGIC;
#ifdef LUMO_CHECK
  live_objects -= 1;
#endif
  free((void *)value);
}

static LumoResult console_print(LumoValue capabilities, const LumoValue *captures, size_t boundary, size_t argc, LumoValue *argv) {
  (void)capabilities;
  (void)captures;
  (void)boundary;
  assert(argc == 1);
  puts(lumo_text(argv[0]));
  lumo_drop(argv[0]);
  return LUMO_NORMAL(lumo_tuple(0, NULL));
}

static LumoResult loop_next(LumoValue capabilities, const LumoValue *captures, size_t boundary, size_t argc, LumoValue *argv) {
  (void)capabilities;
  (void)captures;
  (void)boundary;
  assert(argc == 1);
  long next = strtol(lumo_text(argv[0]), NULL, 10) - 1;
  lumo_drop(argv[0]);
  if (next == 0) {
    LumoValue items[] = {captures[0]};
    return LUMO_NORMAL(lumo_tuple(1, items));
  }
  char text[32];
  snprintf(text, sizeof(text), "%ld", next);
  LumoValue items[] = {captures[1], lumo_string_text(text)};
  return LUMO_NORMAL(lumo_tuple(2, items));
}

LumoValue lumo_io(size_t console_key, size_t print_key, size_t loop_key, size_t next_key, size_t done, size_t again) {
  LumoValue console_values[] = {lumo_closure(console_print, 0, NULL)};
  const size_t console_keys[] = {print_key};
  LumoValue console = lumo_bundle(1, console_keys, console_values);
  LumoValue loop_captures[] = {lumo_tag(done), lumo_tag(again)};
  LumoValue loop_values[] = {lumo_closure(loop_next, 2, loop_captures)};
  const size_t loop_keys[] = {next_key};
  LumoValue loop = lumo_bundle(1, loop_keys, loop_values);
  const size_t keys[] = {console_key, loop_key};
  LumoValue values[] = {console, loop};
  return lumo_bundle(2, keys, values);
}
