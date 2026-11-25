import type { Comput, Value } from "#src/syntax.ts";
import type { Mapper } from "#src/scope/traverse.ts";
import type { TypedComput, TypedFunctionDeclaration, TypedProgram, TypedValue } from "#src/typing/typed.ts";
import { computChild, mapComputChildren, mapValueChildren, patternNames } from "#src/scope/traverse.ts";
import { freeNames, sequenceDrop } from "#src/lowering/dup-drop.ts";

type Owed = ReadonlyMap<Comput, readonly string[]>;
type Visit = (body: Comput, state: Set<string>) => void;

// The owned names still live at each force, call, perform and abort, keyed by node, counting only names owned inside the innermost enclosing with body or function.
// Each with is keyed to the names it leaves owned outside. A typed tree is read through its syntax shape.
const owedAt = (expression: Comput, names: readonly string[], globals: ReadonlySet<string>): Owed => {
  const owed = new Map<Comput, readonly string[]>();
  // The computation visitor is passed in because closures and values recurse back into it.
  const closureBody = (body: Comput, parameters: readonly string[], state: Set<string>, visit: Visit): void => {
    const captures = [...freeNames(body, globals, new Set(parameters))].filter((name) => state.has(name));
    for (const name of captures) {state.delete(name);}
    visit(body, new Set([...parameters, ...captures].filter((name) => name !== "_")));
  };
  const visitValue = (current: Value, state: Set<string>, visit: Visit): void => {
    switch (current.kind) {
      case "name": { state.delete(current.name); break; }
      case "tag": { break; }
      case "tuple": { for (const item of current.items) {visitValue(item, state, visit);} break; }
      case "thunk": { closureBody(current.body, [], state, visit); break; }
      case "roll": case "unroll": case "assertValue": { visitValue(current.value, state, visit); break; }
    }
  };
  const visitComput = (current: Comput, state: Set<string>): void => {
    switch (current.kind) {
      case "function": { closureBody(current.body, current.parameters.map(({ name }) => name), state, visitComput); break; }
      case "return": case "drop": { visitValue(current.value, state, visitComput); break; }
      case "assertComput": { visitComput(current.value, state); break; }
      case "dup": { break; }
      case "force": { visitValue(current.value, state, visitComput); owed.set(current, [...state]); break; }
      case "call": {
        if (current.callee.kind !== "name") {visitComput(current.callee, state);}
        for (const argument of current.arguments) {visitValue(argument, state, visitComput);}
        owed.set(current, [...state]);
        break;
      }
      case "perform": {
        for (const argument of current.arguments) {visitValue(argument, state, visitComput);}
        owed.set(current, [...state]);
        break;
      }
      case "bundleAccess": { visitComput(current.bundle, state); break; }
      case "bundle": { for (const entry of current.entries) {visitComput(entry.value, state);} break; }
      case "handler": { for (const capability of current.capabilities) {for (const entry of capability.entries) {visitComput(entry.value, state);}} break; }
      case "let": {
        visitComput(current.value, state);
        if (current.name === "_") {visitComput(current.body, state); break;}
        state.add(current.name);
        visitComput(current.body, state);
        state.delete(current.name);
        break;
      }
      case "match": {
        visitValue(current.value, state, visitComput);
        let result: Set<string> | undefined;
        for (const matchCase of current.cases) {
          const branch = new Set(state);
          const bound = patternNames(matchCase.pattern).filter((name) => name !== "_");
          for (const name of bound) {branch.add(name);}
          visitComput(matchCase.body, branch);
          for (const name of bound) {branch.delete(name);}
          result ??= branch;
        }
        if (result !== undefined) {
          state.clear();
          for (const name of result) {state.add(name);}
        }
        break;
      }
      case "join": {
        visitComput(current.joinBody, new Set(current.parameters.map(({ name }) => name).filter((name) => name !== "_")));
        visitComput(current.body, state);
        break;
      }
      case "jump": { for (const argument of current.arguments) {visitValue(argument, state, visitComput);} break; }
      case "with": {
        visitComput(current.handler, state);
        // An abort this with catches resumes after it, where the names the body does not use are still needed.
        // The body owns only the names it uses, and the rest are dropped only when an abort passes through.
        const used = [...freeNames(current.body, globals)].filter((name) => state.has(name));
        for (const name of used) {state.delete(name);}
        owed.set(current, [...state]);
        visitComput(current.body, new Set(used));
        break;
      }
      case "abort": {
        visitValue(current.value, state, visitComput);
        owed.set(current, [...state]);
        state.clear();
        break;
      }
    }
  };
  visitComput(expression, new Set(names.filter((name) => name !== "_")));
  return owed;
};

type AnnotateComput = (current: TypedComput) => TypedComput;

const annotateValue = (current: TypedValue, comput: AnnotateComput): TypedValue => {
  switch (current.kind) {
    case "name": case "tag": { return current; }
    case "tuple": { return { ...current, items: current.items.map((item) => annotateValue(item, comput)) }; }
    case "thunk": { return { ...current, body: comput(current.body) }; }
    case "roll": case "unroll": case "assertValue": { return { ...current, value: annotateValue(current.value, comput) }; }
  }
};

const annotateComput = (current: TypedComput, owed: Owed): TypedComput => {
  const comput = (child: TypedComput): TypedComput => annotateComput(child, owed);
  const value = (child: TypedValue): TypedValue => annotateValue(child, comput);
  const abortOwed = (node: TypedComput & { readonly mayAbort: boolean }): readonly string[] | undefined => node.mayAbort ? owed.get(node) : undefined;
  switch (current.kind) {
    case "return": case "dup": case "drop": case "abort": { return { ...current, value: value(current.value) }; }
    case "force": { return { ...current, value: value(current.value), abortOwed: abortOwed(current) }; }
    case "assertComput": { return { ...current, value: comput(current.value) }; }
    case "call": {
      const callee = current.callee.kind === "name" ? current.callee : comput(current.callee);
      return { ...current, callee, arguments: current.arguments.map(value), abortOwed: abortOwed(current) };
    }
    case "perform": { return { ...current, arguments: current.arguments.map(value), abortOwed: abortOwed(current) }; }
    case "jump": { return { ...current, arguments: current.arguments.map(value) }; }
    case "bundleAccess": { return { ...current, bundle: comput(current.bundle) }; }
    case "bundle": { return { ...current, entries: current.entries.map((entry) => ({ ...entry, value: comput(entry.value) })) }; }
    case "handler": { return { ...current, capabilities: current.capabilities.map((capability) => ({ ...capability, entries: capability.entries.map((entry) => ({ ...entry, value: comput(entry.value) })) })) }; }
    case "function": { return { ...current, body: comput(current.body) }; }
    case "let": { return { ...current, value: comput(current.value), body: comput(current.body) }; }
    case "match": { return { ...current, value: value(current.value), cases: current.cases.map((matchCase) => ({ ...matchCase, body: comput(matchCase.body) })) }; }
    case "join": { return { ...current, joinBody: comput(current.joinBody), body: comput(current.body) }; }
    case "with": { return { ...current, handler: comput(current.handler), body: comput(current.body), abortOwed: owed.get(current) }; }
  }
};

// Runs after the lowered program is re-checked, since only the check knows which calls may abort.
export const annotateAbortOwed = (program: TypedProgram): TypedProgram => {
  const globals = new Set(program.declarations.filter((declaration): declaration is TypedFunctionDeclaration => declaration.kind === "functionDeclaration").map(({ name }) => name));
  return {
    declarations: program.declarations.map((declaration) => {
      if (declaration.kind !== "functionDeclaration") {return declaration;}
      const owed = owedAt(declaration.body, declaration.parameters.map(({ name }) => name), globals);
      return { ...declaration, body: annotateComput(declaration.body, owed) };
    }),
  };
};

// Lowering drops every name still owned before an abort leaves the function.
export const dropBeforeAbort = (expression: Comput, names: readonly string[], globals: ReadonlySet<string>): Comput => {
  const owed = owedAt(expression, names, globals);
  const mapper: Mapper = {
    value: ({ node }) => mapValueChildren(node, mapper),
    comput: ({ node }) => {
      const mapped = mapComputChildren(node, mapper);
      if (mapped.kind !== "abort") {return mapped;}
      let body: Comput = mapped;
      for (const name of (owed.get(node) ?? []).toReversed()) {body = sequenceDrop(body, name);}
      return body;
    },
  };
  return mapper.comput(computChild("body", expression));
};
