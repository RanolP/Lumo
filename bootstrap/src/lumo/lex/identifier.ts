// Whether text is a Lumo identifier: an XID word that is neither a keyword nor the wildcard `_`.
const keywords = new Set(["type", "fn", "enum", "struct", "cap", "impl", "ext", "let", "mut", "match", "import", "box", "as", "priv", "with", "abort", "if", "else"]);

export const isIdentifier = (text: string): boolean => {
  const normalized = text.normalize("NFC");
  return /^[\p{XID_Start}_$][\p{XID_Continue}$]*$/u.test(normalized) && normalized !== "_" && !keywords.has(normalized);
};
