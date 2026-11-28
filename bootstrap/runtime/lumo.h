#ifndef LUMO_H
#define LUMO_H

#include <stddef.h>
#include <stdint.h>

typedef uintptr_t LumoValue;

typedef struct {
  int status;
  size_t boundary;
  LumoValue value;
} LumoResult;

typedef LumoResult (*LumoCode)(LumoValue capabilities, const LumoValue *captures, size_t boundary, size_t argc, LumoValue *argv);

#define LUMO_NORMAL(value_) ((LumoResult){0, 0, (value_)})
#define LUMO_ABORT(boundary_, value_) ((LumoResult){1, (boundary_), (value_)})
#define LUMO_MUSTTAIL __attribute__((musttail))

void lumo_runtime_init(const char *const *tags, size_t count);
int lumo_runtime_finish(void);

LumoValue lumo_tag(size_t id);
size_t lumo_tag_id(LumoValue value);
LumoValue lumo_string(size_t id);
LumoValue lumo_string_text(const char *text);
const char *lumo_text(LumoValue value);

LumoValue lumo_tuple(size_t count, LumoValue *items);
size_t lumo_tuple_count(LumoValue value);
LumoValue lumo_tuple_take(LumoValue value, size_t index);
LumoValue lumo_tuple_get(LumoValue value, size_t index);
void lumo_tuple_finish_take(LumoValue value);

LumoValue lumo_closure(LumoCode code, size_t capture_count, LumoValue *captures);
LumoValue lumo_closure_at(LumoCode code, size_t capture_count, LumoValue *captures, size_t boundary);
LumoResult lumo_call(LumoValue closure, LumoValue capabilities, size_t argc, LumoValue *argv);

LumoValue lumo_bundle(size_t count, const size_t *keys, LumoValue *values);
LumoValue lumo_bundle_get(LumoValue bundle, size_t key);
LumoValue lumo_bundle_overlay(LumoValue outer, LumoValue inner);
// Sets a slot to a value the bundle does not own: it neither retains it nor releases it.
void lumo_bundle_borrow(LumoValue bundle, size_t key, LumoValue value);

size_t lumo_boundary(void);
LumoValue lumo_handler_install(LumoValue handler, size_t boundary, LumoValue outer_capabilities);

LumoValue lumo_dup(LumoValue value);
void lumo_drop(LumoValue value);

LumoValue lumo_io(size_t console, size_t print, size_t loop, size_t next, size_t done, size_t again);

#endif
