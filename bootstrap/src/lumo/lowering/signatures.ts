import type { Cases, Loc, Type } from "#src/syntax.ts";
import type { FunctionType, Type as LumoType } from "#src/lumo/typing/types.ts";
import { dispatch } from "#src/syntax.ts";
import { fail } from "#src/diagnostic.ts";

export const lowerType = (source: LumoType, loc: Loc, captures: readonly string[] = []): Type => {
  const functionType = (signature: FunctionType): Type => {
    if (signature.effects.length > 0) { return fail(loc, "effect lowering is not yet supported"); }
    const body: Type = { kind: "function", loc, aborts: false, effects: [], parameters: signature.parameters.map((type) => lowerType(type, loc)), result: { kind: "return", loc, value: lowerType(signature.result, loc) } };
    return signature.typeParameters.length === 0 ? body : { kind: "forall", loc, parameters: signature.typeParameters, body };
  };
  const cases: Cases<LumoType, Type> = {
    unit: () => ({ kind: "tuple", loc, items: [] }),
    integer: (type) => ({ kind: "name", loc, name: type.name, args: [] }),
    parameter: (type) => ({ kind: "name", loc, name: type.name, args: [] }),
    enum: (type) => ({ kind: "name", loc, name: type.definition.name, args: type.arguments.map((argument) => lowerType(argument, loc)), ...(captures.length === 0 ? {} : { captures }) }),
    box: (type) => ({ kind: "thunk", loc, aborts: false, effects: [], captures, computation: functionType(type.type) }),
    function: (type) => functionType(type),
  };
  return dispatch(source, cases);
};

