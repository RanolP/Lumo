import type { TargetOptions } from "liblumoc";

type Mode = NonNullable<Extract<TargetOptions, { readonly backend: "js" }>["mode"]>;

// The JavaScript backend has three output modes. C sets the pointer width from the Zig triple.
type Target = { readonly backend: "js"; readonly mode: Mode; readonly pointerWidth: 32 | 64 } | { readonly backend: "c"; readonly triple: string; readonly pointerWidth: 32 | 64 };

const narrowArchitectures: ReadonlySet<string> = new Set(["x86", "arm", "armeb", "thumb", "thumbeb", "wasm32", "riscv32", "mips", "mipsel", "powerpc", "powerpcle", "sparc", "hexagon", "csky", "m68k", "xtensa"]);
const architectures: Readonly<Record<string, string>> = { x64: "x86_64", arm64: "aarch64", ia32: "x86", arm: "arm", riscv64: "riscv64" };
const systems: Readonly<Record<string, string>> = { linux: "linux", darwin: "macos", win32: "windows", freebsd: "freebsd" };
const abis: Readonly<Record<string, string>> = { linux: "musl", windows: "gnu", macos: "none", freebsd: "none" };

// The host as an explicit triple. Linux defaults to musl, so binaries are static and do not depend on the host's glibc.
const hostTriple = (): string => {
  const architecture = architectures[process.arch];
  const system = systems[process.platform];
  if (architecture === undefined || system === undefined) {throw new Error(`vesta does not know a zig triple for ${process.arch}-${process.platform}; pass --target c:<triple>`);}
  return `${architecture}-${system}-${abis[system] ?? "none"}`;
};

const pointerWidthOf = (triple: string): 32 | 64 => {
  const [architecture = ""] = triple.split("-");
  return narrowArchitectures.has(architecture) ? 32 : 64;
};

const parseTarget = (text: string): Target => {
  if (text === "js" || text === "ts" || text === "js:dts") {return { backend: "js", mode: text, pointerWidth: 64 };}
  if (text === "c") {
    const triple = hostTriple();
    return { backend: "c", triple, pointerWidth: pointerWidthOf(triple) };
  }
  if (text.startsWith("c:") && /^[\w.]+-[\w.]+(?:-[\w.]+)?$/u.test(text.slice("c:".length))) {
    const triple = text.slice("c:".length);
    return { backend: "c", triple, pointerWidth: pointerWidthOf(triple) };
  }
  throw new Error(`unknown target ${text}: use ts, js, js:dts, c, or c:<zig triple> such as c:aarch64-linux-musl`);
};

const targetDirectory = (target: Target): string => target.backend === "js" ? target.mode.replace(":", "-") : target.triple;

export { type Target, hostTriple, parseTarget, pointerWidthOf, targetDirectory };
