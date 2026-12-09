#ifndef LUMO_H
#define LUMO_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define LUMO_MUSTTAIL __attribute__((musttail))
#define LUMO_ALIGN_CONSTANT(size) (((size) + _Alignof(max_align_t) - 1) / _Alignof(max_align_t) * _Alignof(max_align_t))

typedef struct LumoHeader LumoHeader;
struct LumoHeader {
  size_t references;
  size_t size;
  void (*dispose)(LumoHeader *);
  /* A cell in a C stack frame, such as a handler a with installed: its last release disposes it but frees nothing. */
  bool stack;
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
extern const LumoWitness lumo_w_usize, lumo_w_isize, lumo_w_tag, lumo_w_pointer;
extern const LumoWitness lumo_w_string, lumo_w_unit, lumo_w_block;

typedef struct { unsigned char unused; } LumoUnit;
/* A String's UTF-8 bytes, which may hold NUL, so the length counts them. */
typedef struct { LumoHeader header; size_t length; const char *bytes; } LumoString;
/* Memory an allocator gave: its address and the length the allocator granted, which may exceed the length asked for. */
typedef struct { void *address; size_t length; } LumoBlock;
/* A String whose bytes sit in a Block from an Alloc, with the Owner it frees the Block through when its last reference goes. */
typedef struct { LumoString string; LumoBlock block; void *owner; } LumoBuffer;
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
typedef struct {
  bool flag;
  const LumoBoundary *boundary;
  void *value;
} LumoAbortContext;
extern _Thread_local LumoAbortContext lumo_abort;

typedef struct { bool done; int64_t value; } LumoLoopStep;
typedef struct {
  LumoHeader header;
  LumoUnit (*print)(LumoString *);
  LumoLoopStep (*next)(int64_t);
} LumoIo;

size_t lumo_align(size_t size, size_t alignment);
void *lumo_allocate(size_t size, void (*dispose)(LumoHeader *));
void lumo_retain(void *cell);
void lumo_release(void *cell);
void lumo_plain_dup(const LumoWitness *, void *, const void *);
void lumo_plain_drop(const LumoWitness *, void *);
void lumo_pointer_dup(const LumoWitness *, void *, const void *);
void lumo_pointer_drop(const LumoWitness *, void *);
void lumo_aggregate_dup(const LumoWitness *, void *, const void *);
void lumo_aggregate_drop(const LumoWitness *, void *);
LumoWitness lumo_compound(size_t count, LumoField *fields, bool sum);
LumoEnv *lumo_environment(size_t prefix, size_t count, const LumoWitness *const *witnesses, const void *const *values, size_t type_count, const LumoWitness *const *types, const void *boundary);
void *lumo_capture(const LumoEnv *env, size_t index);
LumoMu *lumo_roll(const LumoWitness *witness, const void *value, LumoHeader **reuse);
LumoHeader *lumo_unroll_reuse(const LumoWitness *witness, void *value, LumoMu *cell);
void lumo_unroll(const LumoWitness *witness, void *value, LumoMu *cell);
void lumo_abort_set(const LumoBoundary *boundary, const void *value);
LumoString *lumo_string_text(const char *text);
bool lumo_block_allocate(size_t size, size_t align, LumoBlock *block);
bool lumo_block_remap(LumoBlock *block, size_t align, size_t size);
void lumo_block_free(LumoBlock block, size_t align);
const LumoIo *lumo_io(void);
int lumo_runtime_finish(void);
/* Why the next trap happens; runtime code that traps for a reason sets it first, and a trap a program performs says "trap". */
extern const char *lumo_trap_reason;
_Noreturn void lumo_trap(void);

#endif
