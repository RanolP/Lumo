// A type whose target gives it (ltir.typ 타겟이 정하는 타입): the associated type `member` of the implicit cap `capability`. Each
// Target implements an implicit cap once, so the type is the same wherever the program names it, and LTIR writes it by
// Its cap and member, over the cap's type parameters, without saying what it is.

const targetTypeName = (capability: string, member: string): string => `_A${capability.length}${capability}${member.length}${member}`;
const targetTypeOf = (name: string): { readonly capability: string; readonly member: string } | undefined => {
  const digits = /^_A(?<size>[0-9]+)/u.exec(name)?.groups?.size;
  if (digits === undefined) { return undefined; }
  const start = "_A".length + digits.length;
  const capability = name.slice(start, start + Number(digits));
  return { capability, member: name.slice(start + Number(digits)).replace(/^[0-9]+/u, "") };
};
const isTargetType = (name: string): boolean => /^_A[0-9]/u.test(name);

export { isTargetType, targetTypeName, targetTypeOf };
