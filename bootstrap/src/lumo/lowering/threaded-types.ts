import type { FunctionType, Type } from "#src/lumo/typing/types.ts";

// `fn(mut Self) -> Option[Item]` is `fn(Self) -> (Option[Item], Self)`: the result carries each mut and let parameter
// After it, in order, and let parameters leave the parameters. The one rule holds wherever a signature is written: a fn, an
// Operation, a method, a closure, a fn type and a fn type inside another type.
const threaded = (signature: FunctionType): FunctionType => {
  const { modes, ...rest } = signature;
  if (modes === undefined) { return signature; }
  const passed = signature.parameters.filter((_type, index) => modes[index] !== "value");
  return { ...rest, parameters: signature.parameters.filter((_type, index) => modes[index] !== "let"), result: { kind: "tuple", elements: [signature.result, ...passed] } };
};

// The list itself when no item changes, so that a type without mut or let stays the same object.
const mapped = (types: readonly Type[], map: (type: Type) => Type): readonly Type[] => {
  const items = types.map((type) => map(type));
  return items.every((item, index) => item === types[index]) ? types : items;
};

const threadedFunction = (signature: FunctionType): FunctionType => {
  const type = threaded(signature);
  // eslint-disable-next-line no-use-before-define -- types nest
  const [parameters, [result]] = [mapped(type.parameters, threadedType), mapped([type.result], threadedType)];
  return parameters === type.parameters && result === type.result ? type : { ...type, parameters, result };
};

type BoxType = Extract<Type, { readonly kind: "box" }>;
const threadedBox = (type: BoxType): BoxType => { const inner = threadedFunction(type.type); return inner === type.type ? type : { kind: "box", type: inner }; };

// A type with every fn type in it threaded.
const threadedType = (type: Type): Type => {
  switch (type.kind) {
    case "function": { return threadedFunction(type); }
    case "box": { return threadedBox(type); }
    case "tuple": { const elements = mapped(type.elements, threadedType); return elements === type.elements ? type : { kind: "tuple", elements }; }
    case "enum": case "capability": { const items = mapped(type.arguments, threadedType); return items === type.arguments ? type : { ...type, arguments: items }; }
    case "parameter": case "integer": case "float": case "primitive": case "unit": case "never": { return type; }
    default: { const exhaustive: never = type; return exhaustive; }
  }
};

export { threaded, threadedFunction, threadedType };
