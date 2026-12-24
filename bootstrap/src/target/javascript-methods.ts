import type { Annotation, Hosted, JavaScriptTypes } from "#src/target/javascript-types.ts";
import type { Program, Type } from "#src/lipir/syntax.ts";
import { apiName, signature, values } from "#src/target/javascript-api.ts";
import { enumOf, headTag, primitive } from "#src/target/javascript-layout.ts";
import type { ApiExport } from "#src/target/javascript-api.ts";
import type { JavaScriptAdapters } from "#src/target/javascript-adapters.ts";
import type { JavaScriptLayout } from "#src/target/javascript-layout.ts";
import { holdsMethods } from "#src/target/javascript-adapters.ts";
import { readVariantTag } from "#src/types/variant-tags.ts";

// The methods of a module's enum and struct values (lipir.typ JS 내보내기): on each one's class, and in the d.mts on the
// Type of a value the module returns.

// An export that is a method: its name, and a tag of the enum or struct it is a method of.
interface Method { readonly api: ApiExport; readonly index: number; readonly tag: string; readonly name: string }

// The tags of the variants a value of the type may be.
const tagsOf = (type: Type, layout: Readonly<JavaScriptLayout>): readonly string[] => layout.shapes(type).flatMap((shape) => {
  if (shape.kind === "record") { return headTag(shape) ?? []; }
  return shape.kind === "tag" && readVariantTag(shape.value) !== undefined ? [shape.value] : [];
});

// A type whose values are primitives has no methods.
const methodsOf = (all: readonly ApiExport[], layout: Readonly<JavaScriptLayout>): readonly Method[] => all.flatMap((api, index) => {
  const receiver = api.receiver ? api.item.parameters.at(api.parameters.length)?.type : undefined;
  const tag = receiver === undefined ? undefined : tagsOf(receiver, layout).at(0);
  return tag === undefined || primitive(tag) ? [] : [{ api, index, tag, name: api.path.slice(1).join(".") }];
});

// The enums and structs that have methods.
const methodOwners = (all: readonly ApiExport[], layout: Readonly<JavaScriptLayout>): ReadonlySet<string> => new Set(methodsOf(all, layout).map(({ tag }) => enumOf(tag)));

interface Rendering { readonly annotate: Annotation; readonly layout: Readonly<JavaScriptLayout> }

// Puts a method on its type's class, which calls the export with the object as the receiver.
const registration = ({ api, index, tag, name }: Readonly<Method>, { annotate, layout }: Readonly<Rendering>): string => {
  const any = annotate(() => ": any");
  const names = values(api).slice(1).map((_value, at) => `$ltir_a${at}`);
  const binders = names.map((each) => `${each}${any}`).join(", ");
  const receiver = annotate(() => "this: any");
  const passed = (self: string): string => [self, ...names].join(", ");
  const given = `${apiName(index)}.with($ltir_handlers)`;
  const member = api.handlers.length === 0
    ? `writable: true, value: function (${[receiver, binders].filter((part) => part !== "").join(", ")}) { return ${apiName(index)}(${passed("this")}); }`
    : `get: function (${receiver}) { const $ltir_self = this; return { with: ($ltir_handlers${any}) => { const $ltir_given = ${given}; return { run: (${binders}) => $ltir_given.run(${passed("$ltir_self")}) }; } }; }`;
  return `Object.defineProperty(${layout.classOf(tag)}.prototype, ${JSON.stringify(name)}, { configurable: true, ${member} });\n`;
};

const registrations = (all: readonly ApiExport[], rendering: Readonly<Rendering>): string => methodsOf(all, rendering.layout).map((method) => registration(method, rendering)).join("");

interface Hosting { readonly api: readonly ApiExport[]; readonly adapters: Readonly<JavaScriptAdapters>; readonly types: Readonly<JavaScriptTypes>; readonly methods: Readonly<ReadonlySet<string>> }

// A method's type, whose receiver's type arguments are the alias's parameters.
const member = ({ api, name }: Readonly<Method>, parameters: readonly string[], adapters: Readonly<JavaScriptAdapters>): string => {
  const receiver = api.item.parameters[api.parameters.length].type;
  const args = receiver.kind === "named" ? receiver.args : [];
  const bound = new Map(args.flatMap((argument, index) => argument.kind === "var" ? [[argument.name, parameters[index]] as const] : []));
  return `${JSON.stringify(name)}${api.handlers.length === 0 ? "" : ": "}${signature(api, adapters, { bound })}`;
};

// The names of a struct's fields among a type's shapes, each of which hides a method of its name.
const fieldsOf = (shapes: readonly Type[], layout: Readonly<JavaScriptLayout>): ReadonlySet<string> => new Set(shapes.flatMap((shape) => {
  const tag = shape.kind === "record" ? headTag(shape) : undefined;
  if (shape.kind !== "record" || tag === undefined || !layout.isStruct(tag)) { return []; }
  return shape.items.slice(1).map((_item, at) => layout.path(tag, at + 1).at(-1) ?? "");
}));

// What a d.mts says of the types with methods.
const hosted = (program: Readonly<Program>, { api, adapters, types, methods }: Readonly<Hosting>): Hosted => {
  const holds = (type: Type): boolean => holdsMethods(type, { layout: types.layout, methods });
  const bodyOf = (name: string): Type | undefined => program.types.find((item) => item.name === name)?.body;
  const shapesOf = (name: string): readonly Type[] => {
    const body = bodyOf(name);
    return body === undefined ? [] : types.layout.shapes(body);
  };
  return {
    holds,
    holdsWithin: (name) => shapesOf(name).some((shape) => shape.kind === "record" && shape.items.slice(1).some((item) => holds(item))),
    methods: (name, parameters): string | undefined => {
      const body = bodyOf(name);
      const owners = new Set(body === undefined ? [] : tagsOf(body, types.layout).map((tag) => enumOf(tag)));
      const fields = fieldsOf(shapesOf(name), types.layout);
      const own = methodsOf(api, types.layout).filter((method) => owners.has(enumOf(method.tag)) && !fields.has(method.name));
      return own.length === 0 ? undefined : `{ ${own.map((method) => member(method, parameters, adapters)).join("; ")} }`;
    },
  };
};

export { hosted, methodOwners, registrations };
