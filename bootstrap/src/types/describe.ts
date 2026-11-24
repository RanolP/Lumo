import type { EffectReference, Type } from "#src/syntax.ts";
import type { Alias } from "#src/types/declarations.ts";
import { normalize } from "#src/types/normalize.ts";

export const describeEffects = (effects: readonly EffectReference[]): string => effects.length === 0 ? "" : `{${effects.map((effect) => effect.kind === "row" ? `..${effect.row}` : (effect.name === undefined ? effect.capability : `${effect.name}: ${effect.capability}`)).join(", ")}} `;

export const describe = (aliases: ReadonlyMap<string, Alias>, type: Type): string => {
  const normalized = normalize(aliases, type);
  switch (normalized.kind) {
    case "tag": { return `\`${normalized.value}\``;
    }
    case "name": { return normalized.name + (normalized.args.length === 0 ? "" : `[${normalized.args.map((item) => describe(aliases, item)).join(", ")}]`);
    }
    case "tuple": { return `(${normalized.items.map((item) => describe(aliases, item)).join(", ")})`;
    }
    case "union": { return normalized.items.map((item) => describe(aliases, item)).join(" | ");
    }
    case "mu": { return `mu ${normalized.name}. ${describe(aliases, normalized.body)}`;
    }
    case "thunk": { return `thunk ${describeEffects(normalized.effects)}${describe(aliases, normalized.computation)}${normalized.captures.length === 0 ? "" : ` at {${normalized.captures.join(", ")}}`}`;
    }
    case "return": { return `return ${describe(aliases, normalized.value)}`;
    }
    case "function": { return `${describeEffects(normalized.effects)}(${normalized.parameters.map((item) => describe(aliases, item)).join(", ")}) -> ${describe(aliases, normalized.result)}`;
    }
    case "forall": { return `forall ${normalized.parameters.map(({ name }) => name).join(", ")}. ${describe(aliases, normalized.body)}`;
    }
    case "bundle": { return `bundle { ${normalized.entries.map(({ tag, type: entryType }) => `\`${tag}\`: ${describe(aliases, entryType)}`).join(", ")} }`;
    }
    case "handler": { return `handler[${describe(aliases, normalized.result)}] ${describeEffects(normalized.effects)}for ${normalized.capabilities.join(", ")}${normalized.captures.length === 0 ? "" : ` at {${normalized.captures.join(", ")}}`}`;
    }
  }
};
