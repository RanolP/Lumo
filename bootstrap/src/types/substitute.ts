import type { Type } from "#src/syntax.ts";

const collectFreeTypeVariables = (type: Type, bound: ReadonlySet<string>, result: Set<string>): void => {
  if (type.kind === "name") {
    if (!bound.has(type.name) && type.name !== "Int" && type.name !== "String") {result.add(type.name);}
    for (const argument of type.args) {collectFreeTypeVariables(argument, bound, result);}
    return;
  }
  if (type.kind === "tag") {return;}
  if (type.kind === "mu") {
    collectFreeTypeVariables(type.body, new Set([...bound, type.name]), result);
    return;
  }
  if (type.kind === "forall") {
    collectFreeTypeVariables(type.body, new Set([...bound, ...type.parameters.map(({ name }) => name)]), result);
    return;
  }
  if (type.kind === "tuple" || type.kind === "union") {for (const item of type.items) {collectFreeTypeVariables(item, bound, result);}}
  else if (type.kind === "thunk") {
    collectFreeTypeVariables(type.computation, bound, result);
  }
  else if (type.kind === "return") {collectFreeTypeVariables(type.value, bound, result);}
  else if (type.kind === "function") {
    for (const parameter of type.parameters) {collectFreeTypeVariables(parameter, bound, result);}
    collectFreeTypeVariables(type.result, bound, result);
  } else if (type.kind === "bundle") {for (const entry of type.entries) {collectFreeTypeVariables(entry.type, bound, result);}}
  else if (type.kind === "handler") {
    collectFreeTypeVariables(type.result, bound, result);
  }
};

const substitutionFreeVariables = (substitutions: ReadonlyMap<string, Type>): Set<string> => {
  const result = new Set<string>();
  for (const replacement of substitutions.values()) {collectFreeTypeVariables(replacement, new Set(), result);}
  return result;
};

const freshTypeName = (base: string, body: Type, substitutions: ReadonlyMap<string, Type>): string => {
  const used = new Set<string>(substitutions.keys());
  collectFreeTypeVariables(body, new Set(), used);
  for (const replacement of substitutions.values()) {collectFreeTypeVariables(replacement, new Set(), used);}
  let index = 0;
  while (used.has(`${base}$${index}`)) {index += 1;}
  return `${base}$${index}`;
};

const renameTypeVariable = (type: Type, from: string, to: string): Type => {
  if (type.kind === "name") {return { ...type, name: type.name === from ? to : type.name, args: type.args.map((item) => renameTypeVariable(item, from, to)) };}
  if (type.kind === "tag") {return type;}
  if (type.kind === "mu") {return type.name === from ? type : { ...type, body: renameTypeVariable(type.body, from, to) };}
  if (type.kind === "forall") {return type.parameters.some(({ name }) => name === from) ? type : { ...type, body: renameTypeVariable(type.body, from, to) };}
  if (type.kind === "tuple" || type.kind === "union") {return { ...type, items: type.items.map((item) => renameTypeVariable(item, from, to)) };}
  if (type.kind === "thunk") {return {
    ...type,
    computation: renameTypeVariable(type.computation, from, to),
  };}
  if (type.kind === "return") {return { ...type, value: renameTypeVariable(type.value, from, to) };}
  if (type.kind === "function") {return {
    ...type,
    parameters: type.parameters.map((item) => renameTypeVariable(item, from, to)),
    result: renameTypeVariable(type.result, from, to),
  };}
  if (type.kind === "bundle") {return { ...type, entries: type.entries.map((entry) => ({ ...entry, type: renameTypeVariable(entry.type, from, to) })) };}
  return {
    ...type,
    result: renameTypeVariable(type.result, from, to),
  };
};

export const substitute = (type: Type, substitutions: ReadonlyMap<string, Type>): Type => {
  switch (type.kind) {
    case "tag": { return type;
    }
    case "name": {
      if (type.args.length === 0) {
        const replacement = substitutions.get(type.name);
        if (replacement !== undefined) {return replacement;}
      }
      return { ...type, args: type.args.map((argument) => substitute(argument, substitutions)) };
    }
    case "tuple": { return { ...type, items: type.items.map((item) => substitute(item, substitutions)) };
    }
    case "union": { return { ...type, items: type.items.map((item) => substitute(item, substitutions)) };
    }
    case "thunk": { return {
      ...type,
      computation: substitute(type.computation, substitutions),
    };
    }
    case "return": { return { ...type, value: substitute(type.value, substitutions) };
    }
    case "function": { return {
      ...type,
      parameters: type.parameters.map((parameter) => substitute(parameter, substitutions)),
      result: substitute(type.result, substitutions),
    };
    }
    case "bundle": { return { ...type, entries: type.entries.map((entry) => ({ ...entry, type: substitute(entry.type, substitutions) })) };
    }
    case "handler": { return {
      ...type,
      result: substitute(type.result, substitutions),
    };
    }
    case "mu": {
      const nested = new Map(substitutions);
      nested.delete(type.name);
      const free = substitutionFreeVariables(nested);
      if (!free.has(type.name)) {return { ...type, body: substitute(type.body, nested) };}
      const fresh = freshTypeName(type.name, type.body, nested);
      return { ...type, name: fresh, body: substitute(renameTypeVariable(type.body, type.name, fresh), nested) };
    }
    case "forall": {
      const nested = new Map(substitutions);
      for (const parameter of type.parameters) {nested.delete(parameter.name);}
      let {body} = type;
      const free = substitutionFreeVariables(nested);
      const parameters = type.parameters.map((parameter) => {
        if (!free.has(parameter.name)) {return { ...parameter };}
        const fresh = freshTypeName(parameter.name, body, nested);
        body = renameTypeVariable(body, parameter.name, fresh);
        return { ...parameter, name: fresh };
      });
      return { ...type, parameters, body: substitute(body, nested) };
    }
  }
};
