interface RawCode { readonly code: string; readonly cost?: number }

type SimpleTsNode<Child> =
  | (RawCode & { readonly kind: "raw"; readonly terminates: boolean; readonly switchCode?: RawCode })
  | { readonly kind: "tagTest"; readonly subject: string; readonly literal: string; readonly code: string }
  | { readonly kind: "if"; readonly test: Child; readonly consequent: Child; readonly otherwise: Child }
  | { readonly kind: "switch"; readonly subject: string; readonly cases: readonly SwitchArm<Child>[]; readonly otherwise: Child };

interface SwitchArm<Child> {
  readonly literal: string;
  readonly body: Child;
  readonly terminates: boolean;
}

const mapSimpleTs = <From, To>(node: Readonly<SimpleTsNode<From>>, child: (value: From) => To): SimpleTsNode<To> => {
  switch (node.kind) {
    case "raw":
    case "tagTest": { return node; }
    case "if": { return { kind: "if", test: child(node.test), consequent: child(node.consequent), otherwise: child(node.otherwise) }; }
    case "switch": {
      const cases = node.cases.map(({ literal, body, terminates }) => ({ literal, body: child(body), terminates }));
      return { kind: "switch", subject: node.subject, cases, otherwise: child(node.otherwise) };
    }
    default: { return node satisfies never; }
  }
};

const printSimpleTsNode = (node: Readonly<SimpleTsNode<string>>, keyAnnotation = ""): string => {
  switch (node.kind) {
    case "raw":
    case "tagTest": { return node.code; }
    case "if": { return `if (${node.test}) ${node.consequent} else ${node.otherwise}`; }
    case "switch": {
      const cases = node.cases.map(({ literal, body, terminates }) => `case ${literal}: ${body}${terminates ? "" : " break;"} `).join("");
      return `switch (${node.subject}${keyAnnotation}) { ${cases}default: ${node.otherwise} }`;
    }
    default: { return node satisfies never; }
  }
};

export type { SimpleTsNode, SwitchArm };
export { mapSimpleTs, printSimpleTsNode };
