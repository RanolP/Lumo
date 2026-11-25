import type { EffectReference, Type } from "#src/syntax.ts";

export const describeEffects = (effects: readonly EffectReference[]): string => effects.length === 0 ? "" : `{${effects.map((effect) => effect.kind === "row" ? `..${effect.row}` : (effect.name === undefined ? effect.capability : `${effect.name}: ${effect.capability}`)).join(", ")}} `;

// Prints a type as written, keeping alias names such as `Cb{Log}`, so `thunk F` and its expansion read differently in errors.
export const describe = (type: Type): string => {
  switch (type.kind) {
    case "tag": { return `\`${type.value}\``;
    }
    case "name": { return type.name + (type.args.length === 0 ? "" : `[${type.args.map((item) => describe(item)).join(", ")}]`) + (type.effectArgs === undefined ? "" : `{${describeEffects(type.effectArgs).trimEnd().slice(1, -1)}}`);
    }
    case "tuple": { return `(${type.items.map((item) => describe(item)).join(", ")})`;
    }
    case "union": { return type.items.map((item) => describe(item)).join(" | ");
    }
    case "mu": { return `mu ${type.name}. ${describe(type.body)}`;
    }
    case "thunk": { return `thunk ${describeEffects(type.effects)}${describe(type.computation)}${type.captures.length === 0 ? "" : ` at {${type.captures.join(", ")}}`}`;
    }
    case "return": { return `return ${describe(type.value)}`;
    }
    case "function": { return `${describeEffects(type.effects)}(${type.parameters.map((item) => describe(item)).join(", ")}) -> ${describe(type.result)}`;
    }
    case "forall": { return `forall ${type.parameters.map(({ name }) => name).join(", ")}. ${describe(type.body)}`;
    }
    case "bundle": { return `bundle { ${type.entries.map(({ tag, type: entryType }) => `\`${tag}\`: ${describe(entryType)}`).join(", ")} }`;
    }
    case "handler": { return `handler[${describe(type.result)}] ${describeEffects(type.effects)}for ${type.capabilities.join(", ")}${type.captures.length === 0 ? "" : ` at {${type.captures.join(", ")}}`}`;
    }
  }
};
