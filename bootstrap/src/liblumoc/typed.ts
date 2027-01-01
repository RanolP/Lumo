// A module's tree with types, for tools that ask what the checker found, such as lint rules. Its shape is the checker's own
// And changes with it.
export { children, patternBindings, termsOf } from "#src/lumo/typing/elaborated.ts";
export type { Argument, Binding, Condition, Contract, ElaboratedFunction, ElaboratedModule, Expression, Pattern } from "#src/lumo/typing/elaborated.ts";
export type { ModuleText } from "#src/liblumoc/module-text.ts";
