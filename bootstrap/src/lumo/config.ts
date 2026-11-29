import type { IntegerType } from "#src/lumo/typing/types.ts";

const narrowPointerWidth = 32;

// "placeholder until build config is specified (lumo.typ: build config 미정)"
export const defaultPointerWidth = 64;
export type PointerWidth = typeof narrowPointerWidth | typeof defaultPointerWidth;
export interface IntegerOptions {
  readonly defaultInteger?: IntegerType;
  readonly pointerWidth?: PointerWidth;
}
