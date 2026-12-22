import type { Annotation } from "#src/target/javascript-types.ts";

const bounceRuntime = (annotate: Annotation): string => `
${annotate(() => `type $ltir_Numeral = number | bigint | \`\${bigint}\`;\n` +
  "type $ltir_Raw<Value> = Value | (Value extends $ltir_Numeral ? $ltir_Numeral : Value extends string ? string extends Value ? string | $ltir_Numeral : Value : Value extends (...operands: never[]) => unknown ? Value : Value extends object ? { [Field in keyof Value]: $ltir_Raw<Value[Field]> } : Value);\n" +
  "type $ltir_RawStep<Value> = Value | $ltir_RawBounce<Value>;\n" +
  "type $ltir_Sink<Value> = (value: Value) => void;\n" +
  "type $ltir_Drive<Value> = (state: $ltir_State, sink: $ltir_Sink<Value>) => void;\n" +
  "type $ltir_Action<Value> = { readonly callee: $ltir_Drive<Value> } | { readonly convert: $ltir_Drive<Value> };\n" +
  "type $ltir_Pending = { readonly apply: () => void };\n" +
  "type $ltir_State = { next: (() => void) | undefined; readonly pending: $ltir_Pending[] };\n")}
class $ltir_RawBounce${annotate(() => "<Value>")} {
  ${annotate(() => "declare next: () => $ltir_RawStep<Value>; ")}constructor(next${annotate(() => ": () => $ltir_RawStep<Value>")}) { this.next = next; }
}
class $ltir_Bounce${annotate(() => "<Result>")} {
  ${annotate(() => "declare action: $ltir_Action<Result>;\n  declare raw: $ltir_RawBounce<$ltir_Raw<Result>>;\n  ")}
  constructor(action${annotate(() => ": $ltir_Action<Result>")}, raw${annotate(() => ": $ltir_RawBounce<$ltir_Raw<Result>>")}) { this.action = action; this.raw = raw; }
}
const $ltir_raw_step = ${annotate(() => "<Value,>")}(value${annotate(() => ": Value | $ltir_Bounce<Value>")})${annotate(() => ": $ltir_RawStep<$ltir_Raw<Value>>")} => value instanceof $ltir_Bounce ? value.raw : value;
const $ltir_run_raw = ${annotate(() => "<Value,>")}(value${annotate(() => ": $ltir_RawStep<Value>")})${annotate(() => ": Value")} => { let next = value; while (next instanceof $ltir_RawBounce) { next = next.next(); } return next; };
const $ltir_step = ${annotate(() => "<Value,>")}(state${annotate(() => ": $ltir_State")}, sink${annotate(() => ": $ltir_Sink<Value>")}, value${annotate(() => ": Value | $ltir_Bounce<Value>")}) => {
  if (!(value instanceof $ltir_Bounce)) { sink(value); return; }
  const action = value.action;
  if ("convert" in action) { action.convert(state, sink); } else { action.callee(state, sink); }
};
const $ltir_bounce = ${annotate(() => "<Operands extends unknown[], Value>")}(callee${annotate(() => ": (...operands: Operands) => Value | $ltir_Bounce<Value>")}, operands${annotate(() => ": Operands")}) => new $ltir_Bounce${annotate(() => "<Value>")}({ callee: (state, sink) => { state.next = () => $ltir_step(state, sink, callee(...operands)); } }, new $ltir_RawBounce(() => $ltir_raw_step(callee(...operands))));
const $ltir_converting_bounce = ${annotate(() => "<Operands extends unknown[], From, To>")}(callee${annotate(() => ": (...operands: Operands) => From | $ltir_Bounce<From>")}, operands${annotate(() => ": Operands")}, convert${annotate(() => ": (value: From) => To")}, widen${annotate(() => "?: (value: $ltir_RawStep<$ltir_Raw<From>>) => $ltir_RawStep<$ltir_Raw<To>>")}, encode${annotate(() => "?: (value: $ltir_Raw<To>) => To")}) => {
  const raw = new $ltir_RawBounce${annotate(() => "<$ltir_Raw<To>>")}(() => widen === undefined ? convert($ltir_run(callee(...operands))) : widen($ltir_raw_step(callee(...operands))));
  return new $ltir_Bounce${annotate(() => "<To>")}({ convert: (state, sink) => {
    if (encode !== undefined) { state.pending.push({ apply: () => sink(encode($ltir_run_raw(raw))) }); return; }
    let stored${annotate(() => ": { value: From } | undefined")};
    state.pending.push({ apply: () => { if (stored === undefined) { throw new Error("internal error: missing bounce input"); } sink(convert(stored.value)); } });
    state.next = () => $ltir_step(state, (value) => { stored = { value }; }, callee(...operands));
  } }, raw);
};
const $ltir_run = ${annotate(() => "<Value,>")}(result${annotate(() => ": Value | $ltir_Bounce<Value>")})${annotate(() => ": Value")} => {
  // A result that is no bounce is the value: most calls return directly, and a state for them would only be garbage.
  if (!(result instanceof $ltir_Bounce)) { return result; }
  let done${annotate(() => ": { value: Value } | undefined")};
  const state${annotate(() => ": $ltir_State")} = { next: () => $ltir_step(state, (value) => { done = { value }; }, result), pending: [] };
  while (state.next !== undefined) { const next = state.next; state.next = undefined; next(); }
  for (let entry = state.pending.pop(); entry !== undefined; entry = state.pending.pop()) { entry.apply(); }
  if (done === undefined) { throw new Error("internal error: missing bounce result"); }
  return done.value;
};
`;

export { bounceRuntime };
