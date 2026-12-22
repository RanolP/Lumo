import type { Body, CValue } from "#src/target/c-values.ts";
import type { CSignature, CType } from "#src/target/c-types.ts";
import { abortC, prototypeParameters, resultC, returnC } from "#src/target/c-types.ts";
import { addressOf, assign, fieldOf, generic, held, numeral, storage, stringLiteral, tagOf, witness } from "#src/target/c-values.ts";
import { evidenceFits, prototypeOf, sameBytes, sameForm } from "#src/target/c-represent.ts";
import type { Type } from "#src/lipir/syntax.ts";
import { expand } from "#src/lipir/types.ts";

// A value of one LIPIR type where a supertype stands (lipir.typ 값과 타입): types the C backend gives one C form need
// Nothing, and the rest are rebuilt: a tag or a record goes into its case of a sum, a numeral tag becomes an integer, a
// Tag a String, and a record or a sum is converted part by part.
// A value passed or returned where a different C form stands for the same LIPIR type: a type parameter's bytes for a
// Native value or back, and a function value whose code takes its operands in another form (an adapter around it).

const undecided = (from: Readonly<CType>, to: Readonly<CType>): never => {throw new Error(`C representation conversion of ${from.key} to ${to.key} is undecided`);};

// The slot a record of evidence keeps its entry `key` in.
const slotOf = (record: Readonly<CType>, key: string | undefined): string => {
  const slot = record.fields.find((field) => field.key === key);
  if (slot === undefined) {throw new Error(`internal error: evidence ${record.key} has no entry ${key ?? ""}`);}
  return slot.name;
};

const caseIndex = (target: Readonly<CType>, tag: string | undefined): number => target.fields.findIndex((field) => field.tag === tag);

// The forms an adapter takes a call in (`to`) and calls the original in (`from`). `direct` names the C function the
// Adapter calls with its own `self`, when the adapter is the code of a function value built with the original's
// Environment; `bound` gives the witnesses of type parameters the environment holds.
interface AdapterShapes {
  readonly from: Readonly<CSignature>;
  readonly to: Readonly<CSignature>;
  readonly direct?: string;
  readonly bound?: Readonly<ReadonlyMap<string, string>>;
}

// Adapters that call a C function on the same environment, made once per program and pair of forms.
const directAdapters = new WeakMap<object, Map<string, string>>();

class Conversion {
  private readonly body: Readonly<Body>;

  public constructor(body: Readonly<Body>) {
    this.body = body;
  }

  // Converts a value to a type; the result may be the value itself.
  public convert(value: Readonly<CValue>, to: Type): CValue {
    const target = this.body.types.lower(to);
    if (value.ctype.kind === "closure" && target.kind === "closure") {return { ...this.represent(value, target), type: to };}
    if (value.ctype.key === target.key || (generic(value.ctype) && generic(target) && sameBytes(value.ctype, target))) {return { ...value, type: to, ctype: target };}
    if (expand(this.body.types.declared, value.type).kind === "never") {return this.unreachable(to);}
    if (generic(target) !== generic(value.ctype)) {return { ...this.represent(value, target), type: to };}
    return this.rebuild(value, to);
  }

  // A value in the C form `target` gives for its own type.
  public represent(value: Readonly<CValue>, target: Readonly<CType>): CValue {
    if (value.ctype.kind === "closure" && target.kind === "closure") {return this.adaptClosure(value, target);}
    if (generic(target) && !generic(value.ctype)) {return this.widened(value, target);}
    if (!generic(target) && generic(value.ctype)) {return { expression: `(*(${target.native} *)${value.expression})`, type: value.type, ctype: target };}
    return { ...value, ctype: target };
  }

  // A value of a concrete C type in the bytes form of `target`. A tag, such as a sum's nullary alternative, is an int,
  // Narrower than the sum whose witness size the reader copies, so it goes at the front of a zeroed buffer of that size.
  // Any other value has the bytes of its target and is read in place.
  private widened(value: Readonly<CValue>, target: Readonly<CType>): CValue {
    const kept = held(this.body, value);
    if (value.ctype.witness !== "&lumo_w_tag" || !generic(this.body.types.lower(target.source))) {return { expression: `&${kept.expression}`, type: value.type, ctype: target };}
    const buffer = storage(this.body, target.source, "widened");
    this.body.line(`memcpy(${buffer.expression}, &${kept.expression}, sizeof ${kept.expression});`);
    return { expression: buffer.expression, type: value.type, ctype: target };
  }

  // The code of a function value whose function `code` takes its operands in the form `from` and that is called in the
  // Form `to`: the function itself, or an adapter that calls it on the same environment.
  public codeIn(code: string, shapes: Omit<AdapterShapes, "direct">): string {
    if (sameForm(shapes.from, shapes.to)) {return code;}
    const known = directAdapters.get(this.body.types) ?? new Map<string, string>();
    directAdapters.set(this.body.types, known);
    const key = `${code} ${prototypeOf(shapes.to)} ${shapes.to.evidence.key} ${shapes.to.result.key} ${shapes.to.parameters.map(({ key: part }) => part).join(",")} ${[...shapes.bound ?? []].join(",")}`;
    const found = known.get(key) ?? this.adapterCode(undefined, { ...shapes, direct: code });
    known.set(key, found);
    return found;
  }

  // A value of type never is never made; code after it does not run.
  private unreachable(to: Type): CValue {
    this.body.line("__builtin_unreachable();");
    return storage(this.body, to);
  }

  private rebuild(value: Readonly<CValue>, to: Type): CValue {
    const [from, target] = [value.ctype, this.body.types.lower(to)];
    const source = expand(this.body.types.declared, value.type);
    if (target.native === "int" && from.native === "int") {return { ...value, type: to, ctype: target };}
    if (target.kind === "plain" && target.source.kind === "int" && from.native === "int") {return numeral(this.body, value, to);}
    if (target.native === "LumoString *" && source.kind === "tag") {return stringLiteral(this.body, source.value, to);}
    return this.restructure(value, to);
  }

  private restructure(value: Readonly<CValue>, to: Type): CValue {
    const target = this.body.types.lower(to);
    if (target.kind === "sum") {return this.inject(value, to);}
    if (target.kind === "record" && value.ctype.kind === "record") {return this.fieldwise(value, to);}
    if (target.native !== undefined && target.native === value.ctype.native) {return { ...value, type: to, ctype: target };}
    return undecided(value.ctype, target);
  }

  // A tag, a record, or a narrower sum into a sum.
  private inject(value: Readonly<CValue>, to: Type): CValue {
    if (value.ctype.kind === "sum") {return this.resum(value, to);}
    const result = storage(this.body, to, "variant");
    if (value.ctype.native === "int" && value.ctype.kind === "plain" && expand(this.body.types.declared, value.type).kind !== "tag") {
      this.body.line(`*(int *)&${result.expression} = ${value.expression};`);
      return result;
    }
    this.intoCase(value, result);
    return result;
  }

  // A tag or a record into its case of the sum `result` holds.
  private intoCase(value: Readonly<CValue>, result: Readonly<CValue>): void {
    const target = result.ctype;
    const tag = tagOf(expand(this.body.types.declared, value.type));
    const field = target.fields.at(caseIndex(target, tag));
    if (field === undefined) {
      undecided(value.ctype, target);
      return;
    }
    const converted = this.convert(value, field.type.source);
    if (generic(target)) {assign(this.body, `((unsigned char *)${result.expression})`, converted);}
    else {this.body.line(`${result.expression}.${field.name} = ${converted.expression};`);}
  }

  // A sum into one with more cases or wider ones, case by case.
  private resum(value: Readonly<CValue>, to: Type): CValue {
    const result = storage(this.body, to, "resum");
    const kept = held(this.body, value);
    this.body.line(`switch (*(const int *)&${kept.expression}) {`);
    for (const field of value.ctype.fields) {
      this.body.line(`case ${this.body.types.tag(field.tag ?? "")}: {`);
      const converted = this.convert({ expression: `(${kept.expression}).${field.name}`, type: field.type.source, ctype: field.type }, to);
      this.body.line(`${result.expression} = ${converted.expression}; break; }`);
    }
    this.body.line("default: __builtin_unreachable();", "}");
    return result;
  }

  private fieldwise(value: Readonly<CValue>, to: Type): CValue {
    const result = storage(this.body, to, "converted");
    const kept = held(this.body, value);
    for (const [index, field] of result.ctype.fields.entries()) {
      const converted = this.convert(fieldOf(this.body, kept, { index }), field.type.source);
      assign(this.body, fieldOf(this.body, result, { index }).expression, converted);
    }
    return result;
  }

  // A value in the form `target` gives: a function value's form is the target's own, which an instantiated shape keeps
  // Even where lowering its LIPIR type would give the form of the type arguments.
  private toForm(value: Readonly<CValue>, target: Readonly<CType>): CValue {
    return value.ctype.kind === "closure" && target.kind === "closure" ? this.adaptClosure(value, target) : this.convert(value, target.source);
  }

  // A function value in the form another function type gives; a static value gets a static adapter.
  private adaptClosure(value: Readonly<CValue>, target: Readonly<CType>): CValue {
    const [from, to] = [value.ctype.signature, target.signature];
    if (from === undefined || to === undefined || sameForm(from, to)) {return { ...value, ctype: target };}
    if (value.constant === true) {return this.staticAdapter(value, target, { from, to });}
    const original = held(this.body, value);
    const name = this.body.types.fresh("adapted");
    this.body.line(`LumoClosure *${name} = (LumoClosure *)lumo_environment(NULL, sizeof(LumoClosure), 1, (const LumoWitness *[]){&lumo_w_pointer}, (const void *[]){&${original.expression}}, 0, NULL, NULL);`, `${name}->code = (void (*)(void))${this.adapterCode(undefined, { from, to })};`);
    return { expression: name, type: value.type, ctype: target };
  }

  // A static function value's adapter is static too.
  private staticAdapter(value: Readonly<CValue>, target: Readonly<CType>, shapes: Readonly<Pick<AdapterShapes, "from" | "to">>): CValue {
    const name = this.body.types.fresh("static_adapter");
    this.body.define(`static LumoClosure ${name} = {.env = {.header = {0}}, .code = (void (*)(void))${this.adapterCode(value.expression, shapes)}};`);
    return { expression: `(&${name})`, type: value.type, ctype: target, constant: true };
  }

  // The C function that takes a call in the form `to` gives and calls the original, held by the adapter's environment or
  // Static, in the form `from` gives, converting each operand and the result by its LIPIR type.
  private adapterCode(original: string | undefined, shapes: AdapterShapes): string {
    const lines: string[] = [];
    const inner = new Conversion({ types: this.body.types, line: (...more): void => {lines.push(...more);}, define: (...more): void => {this.body.define(...more);}, witnesses: new Map([...shapes.bound ?? [], ...shapes.to.types.map((name, index) => [name, `type_${index}`] as const)]) });
    const name = this.body.types.fresh("adapter");
    if (shapes.direct === undefined) {lines.push(`LumoClosure *inner = ${original ?? "*(LumoClosure **)lumo_capture((const LumoEnv *)self, 0)"};`);}
    inner.forward(shapes);
    this.body.define(`static ${resultC(shapes.to)} ${name}(${prototypeParameters(shapes.to).join(", ")}) { ${lines.join(" ")} }`);
    return name;
  }

  // An adapter's body: the call of the original and the return of its result.
  private forward({ from, to, direct }: AdapterShapes): void {
    const operands = from.parameters.map((type, index) => this.operand(type, to.parameters[index], index));
    const types = from.types.length === to.types.length ? to.types.map((_type, index) => `type_${index}`) : [];
    const out = generic(from.result) ? storage(this.body, from.result.source, "adapted") : undefined;
    const call = `${direct ?? `((${prototypeOf(from)})inner->code)`}(${[direct === undefined ? "inner" : "self", this.evidenceFor(from.evidence, to.evidence), ...types, ...out === undefined ? [] : [addressOf(out)], ...operands].join(", ")})`;
    const result = out ?? { expression: this.body.types.fresh("adapted"), type: from.result.source, ctype: from.result };
    this.body.line(...this.called({ from, to }, call, out === undefined ? result.expression : undefined));
    this.giveBack(result, to);
  }

  // The evidence the original reads, from the record `given` its caller hands the adapter: that record when the original
  // Reads its entries where they sit, otherwise a record of the original's own layout holding the same entries.
  private evidenceFor(taken: Readonly<CType>, given: Readonly<CType>): string {
    if (evidenceFits(taken, given)) {return "evidence";}
    const name = this.body.types.fresh("evidence");
    const source = `((const ${given.native ?? ""})evidence)`;
    this.body.line(`${taken.native?.replace(/\s*\*$/u, "") ?? ""} ${name} = {0};`);
    this.body.line(...taken.fields.map((field) => `${name}.${field.name} = ${source}->${slotOf(given, field.key)};`));
    return `(&${name})`;
  }

  // The adapter's call of the original, which keeps its result in `kept` when it returns one natively; an abort of the
  // Original returns its boundary to the adapter's caller.
  private called({ from, to }: Readonly<Pick<AdapterShapes, "from" | "to">>, call: string, kept: string | undefined): readonly string[] {
    if (!from.aborts) {return [kept === undefined ? `${call};` : `${from.result.native} ${kept} = ${call};`];}
    const returned = this.body.types.fresh("returned");
    // A form that cannot abort has no way to return the boundary, as a function that is not fn! has none (lipir.typ abort).
    if (!to.aborts) {
      if (kept === undefined) {return [`if (${call} != NULL) { lumo_trap(); }`];}
      return [`${resultC(from)} ${returned} = ${call};`, `if (${returned}.aborted != NULL) { lumo_trap(); }`, `${from.result.native} ${kept} = ${returned}.value;`];
    }
    if (kept === undefined) {return [`const LumoBoundary *${returned} = ${call};`, `if (${returned} != NULL) { ${abortC(to, returned)} }`];}
    return [`${resultC(from)} ${returned} = ${call};`, `if (${returned}.aborted != NULL) { ${abortC(to, `${returned}.aborted`)} }`, `${from.result.native} ${kept} = ${returned}.value;`];
  }

  // The adapter's operand `arg_index`, given in the form `given`, in the form `type` the original takes it.
  private operand(type: Readonly<CType>, given: Readonly<CType>, index: number): string {
    const value = this.toForm({ expression: generic(given) ? `((unsigned char *)arg_${index})` : `arg_${index}`, type: given.source, ctype: given }, type);
    if (generic(type)) {return generic(value.ctype) ? value.expression : addressOf(held(this.body, value));}
    return generic(value.ctype) ? `(*(${type.native} *)${value.expression})` : value.expression;
  }

  // Returns the original's result in the form `target` the adapter's caller takes it. A result the caller takes as bytes
  // May be of a type parameter only the caller knows, so the adapter copies as many bytes as the original returned.
  private giveBack(result: Readonly<CValue>, to: Readonly<CSignature>): void {
    const target = to.result;
    if (generic(target) && !generic(result.ctype)) {
      this.body.line(`memcpy(output, &${result.expression}, sizeof ${result.expression});`, returnC(to, ""));
      return;
    }
    if (generic(target)) {
      const converted = this.convert(result, target.source);
      this.body.line(`memcpy(output, ${converted.expression}, (${witness(this.body, converted.type)})->size);`, returnC(to, ""));
      return;
    }
    const converted = held(this.body, this.toForm(result, target));
    this.body.line(returnC(to, generic(converted.ctype) ? `*(${target.native} *)${converted.expression}` : converted.expression));
  }
}

const convert = (body: Readonly<Body>, value: Readonly<CValue>, to: Type): CValue => new Conversion(body).convert(value, to);
const represent = (body: Readonly<Body>, value: Readonly<CValue>, target: Readonly<CType>): CValue => new Conversion(body).represent(value, target);
const codeIn = (body: Readonly<Body>, code: string, shapes: Omit<AdapterShapes, "direct">): string => new Conversion(body).codeIn(code, shapes);

export { codeIn, convert, represent };
