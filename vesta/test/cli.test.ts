import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";

const executeFile = promisify(execFile);
const cli = path.resolve(import.meta.dirname, "..", "src", "cli.ts");
const program = "fn add1(a: i32): i32 = a + 1\nfn main(): i32 = add1(41)\n";

interface Trace { readonly label: string; readonly cached: boolean }

const session = async (): Promise<{ readonly vesta: (...args: string[]) => Promise<readonly Trace[]>; readonly directory: string; readonly done: () => Promise<void> }> => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "vesta-cli-"));
  const vesta = async (...args: string[]): Promise<readonly Trace[]> => {
    await executeFile(process.execPath, [cli, ...args], { cwd: directory, env: { ...process.env, LUMO_CACHE: path.join(directory, "store") } });
    const trace: unknown = JSON.parse(await readFile(path.join(directory, ".vesta", "trace.json"), "utf8"));
    return Array.isArray(trace) ? trace.filter((entry): entry is Trace => typeof entry === "object" && entry !== null && "label" in entry) : [];
  };
  return { vesta, directory, done: async () => {
    await rm(directory, { recursive: true, force: true });
  } };
};
const ranOf = (report: string, kind: string): number => Number(new RegExp(`${kind}: (\\d+) ran`, "u").exec(report)?.[1]);
const ran = (trace: readonly Trace[]): readonly string[] => trace.filter((entry) => !entry.cached).map((entry) => entry.label).toSorted();

await test("a comment edit reruns only elaboration, because the LTIR it produces is unchanged", async () => {
  const { vesta, directory, done } = await session();
  try {
    await writeFile(path.join(directory, "add.lumo"), program);
    assert.deepEqual(ran(await vesta("build", "add.lumo", "--target", "js")), ["js add", "ltir add"]);
    assert.deepEqual(ran(await vesta("build", "add.lumo", "--target", "js")), []);
    await writeFile(path.join(directory, "add.lumo"), `// one more line\n${program}`);
    assert.deepEqual(ran(await vesta("build", "add.lumo", "--target", "js")), ["ltir add"]);
    await writeFile(path.join(directory, "add.lumo"), program.replace("a + 1", "a + 2"));
    assert.deepEqual(ran(await vesta("build", "add.lumo", "--target", "js")), ["js add", "ltir add"]);
    const { stdout } = await executeFile(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(path.join(directory, ".vesta", "out", "js", "add.mjs"))}); console.log(m.main(() => ({})))`]);
    assert.equal(stdout.trim(), "43");
  } finally {
    await done();
  }
});

await test("a compile error names the file and line, and leaves the store usable", async () => {
  const { vesta, directory, done } = await session();
  try {
    await writeFile(path.join(directory, "bad.lumo"), "enum C { .a }\nfn f(): C = ()\n");
    await assert.rejects(vesta("build", "bad.lumo", "--target", "js"), /bad\.lumo:2:13: /u);
    await writeFile(path.join(directory, "bad.lumo"), program);
    assert.deepEqual(ran(await vesta("build", "bad.lumo", "--target", "js")), ["js bad", "ltir bad"]);
  } finally {
    await done();
  }
});

await test("a package's #-folders are modules, the files of a module are read together, and errors name the file they are in", async () => {
  const { vesta, directory, done } = await session();
  try {
    await executeFile("mkdir", ["-p", path.join(directory, "src", "parts"), path.join(directory, "src", "#util")]);
    await writeFile(path.join(directory, "vesta.toml"), '[package]\nname = "demo"\ntargets = ["js"]\n');
    await writeFile(path.join(directory, "src", "parts", "color.lumo"), "enum Color { .red, .blue }\n");
    await writeFile(path.join(directory, "src", "main.lumo"), "fn main(): Color = Color.blue\n");
    await writeFile(path.join(directory, "src", "#util", "math.lumo"), "fn twice(x: i32): i32 = x + x\n");
    assert.deepEqual(ran(await vesta("build")), ["check demo.util", "js demo", "ltir demo"]);
    const { stdout } = await executeFile(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(path.join(directory, ".vesta", "out", "js", "demo.mjs"))}); console.log(JSON.stringify(m.main(() => ({}))))`]);
    assert.equal(stdout.trim(), '{"blue":{}}');
    await writeFile(path.join(directory, "src", "#util", "math.lumo"), "fn twice(x: i32): i32 = x + x\nfn broken(): i32 = ()\n");
    await assert.rejects(vesta("build"), /src\/#util\/math\.lumo:2:20: type mismatch/u);
    await writeFile(path.join(directory, "src", "#util", "math.lumo"), "fn twice(x: i32): i32 = x + x\n");
    await writeFile(path.join(directory, "src", "#util", "once.lumo"), "fn once(): i32 = {\n  let n = 1;\n  n = 2;\n  n\n}\n");
    await assert.rejects(vesta("build"), /src\/#util\/once\.lumo:3:3: n is not declared mut, .* \(declared at 2:\d+\)/u);
  } finally {
    await done();
  }
});

await test("a module imports another by its path, and editing the imported body rebuilds the importer", async () => {
  const { vesta, directory, done } = await session();
  const output = async (): Promise<string> => {
    const { stdout } = await executeFile(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(path.join(directory, ".vesta", "out", "js", "demo.mjs"))}); console.log(m.main(() => ({})))`]);
    return stdout.trim();
  };
  try {
    await executeFile("mkdir", ["-p", path.join(directory, "src", "#util")]);
    await writeFile(path.join(directory, "vesta.toml"), '[package]\nname = "demo"\ntargets = ["js"]\n');
    await writeFile(path.join(directory, "src", "main.lumo"), "import demo.util\nfn pick(c: util.Color): i32 = match c { util.Color.red => util.twice(20), util.Color.blue => 0 }\nfn main(): i32 = pick(util.Color.red)\n");
    await writeFile(path.join(directory, "src", "#util", "util.lumo"), "enum Color { .red, .blue }\nfn twice(x: i32): i32 = x + x + 2\n");
    assert.deepEqual(ran(await vesta("build")), ["check demo.util", "js demo", "ltir demo"]);
    assert.equal(await output(), "42");
    await writeFile(path.join(directory, "src", "#util", "util.lumo"), "enum Color { .red, .blue }\nfn twice(x: i32): i32 = x + x + 3\n");
    assert.deepEqual(ran(await vesta("build")), ["check demo.util", "js demo", "ltir demo"]);
    assert.equal(await output(), "43");
  } finally {
    await done();
  }
});

await test("a rebuilt package takes the lowering of untouched modules and the check of untouched functions from the cache", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "vesta-cli-"));
  const build = async (): Promise<string> => {
    const { stderr } = await executeFile(process.execPath, [cli, "build"], { cwd: directory, env: { ...process.env, LUMO_CACHE: path.join(directory, "store") } });
    return stderr;
  };
  try {
    await executeFile("mkdir", ["-p", path.join(directory, "src", "#util")]);
    await writeFile(path.join(directory, "vesta.toml"), '[package]\nname = "demo"\ntargets = ["js"]\n');
    await writeFile(path.join(directory, "src", "main.lumo"), "import demo.util\nfn main(): i32 = util.twice(20)\n");
    await writeFile(path.join(directory, "src", "#util", "util.lumo"), "fn twice(x: i32): i32 = x + x\n");
    assert.ok(ranOf(await build(), "lumo.lower") > 1);
    await writeFile(path.join(directory, "src", "#util", "util.lumo"), "// moved\nfn twice(x: i32): i32 = x + x + x\n");
    const report = await build();
    // The edit keeps twice's effects, so demo, which imports it, keeps its lowering.
    assert.equal(ranOf(report, "lumo.lower"), 1, report);
    // Twice, in demo.util's program and in demo's.
    assert.equal(ranOf(report, "lumo.check"), 2, report);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

await test("an unnamed impl in a module of the package that nothing imports is still linked and found", async () => {
  // Regression: vesta handed the linker only the modules main reached through imports, so demo.money's impl was missed.
  const { vesta, directory, done } = await session();
  try {
    await executeFile("mkdir", ["-p", path.join(directory, "src", "#shapes"), path.join(directory, "src", "#money")]);
    await writeFile(path.join(directory, "vesta.toml"), '[package]\nname = "demo"\ntargets = ["js"]\n');
    await writeFile(path.join(directory, "src", "#shapes", "shapes.lumo"), "cap Describe { fn describe(it: Self): i32; }\nstruct Money(i32)\nimpl[T] T: Describe { fn describe(it: T): i32 = 1; }\n");
    await writeFile(path.join(directory, "src", "#money", "money.lumo"), "import demo.shapes\nimpl shapes.Money: shapes.Describe { fn describe(it: shapes.Money): i32 = 40; }\n");
    await writeFile(path.join(directory, "src", "main.lumo"), "import demo.shapes\nfn main(): i32 = shapes.Describe.describe(shapes.Money(5))\n");
    await vesta("build");
    const { stdout } = await executeFile(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(path.join(directory, ".vesta", "out", "js", "demo.mjs"))}); console.log(m.main(() => ({})))`]);
    assert.equal(stdout.trim(), "40");
  } finally {
    await done();
  }
});

await test("an unnamed impl in a module of a dependency package that nothing imports is still linked and found", async () => {
  // Regression: vesta handed the linker only the program's package and the dependency modules it imported, so caps.b's impl
  // Was missed and the call took the blanket impl.
  const { vesta, directory, done } = await session();
  try {
    await executeFile("mkdir", ["-p", path.join(directory, "src"), path.join(directory, "deps", "caps", "src", "#a"), path.join(directory, "deps", "caps", "src", "#b")]);
    await writeFile(path.join(directory, "vesta.toml"), '[package]\nname = "demo"\ntargets = ["js"]\n\n[dependencies]\ncaps = { path = "deps/caps" }\n');
    await writeFile(path.join(directory, "deps", "caps", "vesta.toml"), '[package]\nname = "caps"\n');
    await writeFile(path.join(directory, "deps", "caps", "src", "#a", "a.lumo"), "cap Describe { fn describe(it: Self): i32; }\nstruct Money(i32)\nimpl[T] T: Describe { fn describe(it: T): i32 = 1; }\n");
    await writeFile(path.join(directory, "deps", "caps", "src", "#b", "b.lumo"), "import caps.a\nimpl a.Money: a.Describe { fn describe(it: a.Money): i32 = 40; }\nfn unreachedHelper(): i32 = 99\n");
    await writeFile(path.join(directory, "src", "main.lumo"), "import caps.a\nfn main(): i32 = a.Describe.describe(a.Money(5))\n");
    await vesta("build");
    const bundle = path.join(directory, ".vesta", "out", "js", "demo.mjs");
    const { stdout } = await executeFile(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(bundle)}); console.log(m.main(() => ({})))`]);
    assert.equal(stdout.trim(), "40");
    // The linked caps.b adds only what the program reaches.
    assert.doesNotMatch(await readFile(bundle, "utf8"), /unreachedHelper/u);
  } finally {
    await done();
  }
});

await test("a dotted package name is one dependency, and an import resolves to the package with the longest matching path", async () => {
  // Lumo.typ, 모듈: `x.text.case.upper` is the module upper of the package x.text.case, not of a package x.
  const { vesta, directory, done } = await session();
  try {
    await executeFile("mkdir", ["-p", path.join(directory, "src"), path.join(directory, "deps", "x", "text", "case", "src", "#upper")]);
    await writeFile(path.join(directory, "vesta.toml"), '[package]\nname = "demo"\ntargets = ["js"]\n\n[dependencies]\n"x.text.case" = { path = "deps/x/text/case" }\n');
    await writeFile(path.join(directory, "deps", "x", "text", "case", "vesta.toml"), '[package]\nname = "x.text.case"\n');
    await writeFile(path.join(directory, "deps", "x", "text", "case", "src", "case.lumo"), "fn base(): i32 = 40\n");
    await writeFile(path.join(directory, "deps", "x", "text", "case", "src", "#upper", "upper.lumo"), "import x.text.case\nfn shift(): i32 = case.base() + 2\n");
    await writeFile(path.join(directory, "src", "main.lumo"), "import x.text.case.upper\nfn main(): i32 = upper.shift()\n");
    await vesta("build");
    const { stdout } = await executeFile(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(path.join(directory, ".vesta", "out", "js", "demo.mjs"))}); console.log(m.main(() => ({})))`]);
    assert.equal(stdout.trim(), "42");
  } finally {
    await done();
  }
});

await test("a cap main requires is implemented by the module vesta.toml names for the target, and a missing one stops the build", async () => {
  const { vesta, directory, done } = await session();
  try {
    await executeFile("mkdir", ["-p", path.join(directory, "src", "#util"), path.join(directory, "native")]);
    const manifest = '[package]\nname = "demo"\ntargets = ["js"]\n\n[caps.util.Clock]\njs = "native/clock.mjs"\n';
    await writeFile(path.join(directory, "vesta.toml"), manifest);
    await writeFile(path.join(directory, "src", "main.lumo"), "import demo.util\ncap Out { fn show(x: i32); }\nfn after(read: box fn () -> i32, n: i32): i32 = if n == 0 { read() } else { after(read, n - 1) }\nfn main{Out, util.Clock}() = Out.show(after(fn (): i32 = util.Clock.now(), 3) + 2)\n");
    await writeFile(path.join(directory, "src", "#util", "clock.lumo"), "cap Clock { fn now(): i32; }\n");
    await writeFile(path.join(directory, "native", "clock.mjs"), "export const now = () => 40;\n");
    await writeFile(path.join(directory, "native", "out.mjs"), "export const show = (x) => { console.log(`shown ${x}`); };\n");
    await assert.rejects(vesta("build"), /main requires cap Out, which has no js implementation; add js = "file\.mjs" under \[caps\.Out\]/u);
    await writeFile(path.join(directory, "vesta.toml"), `${manifest}\n[caps.Out]\njs = "native/out.mjs"\n`);
    assert.deepEqual(ran(await vesta("build")), ["bundle demo"]);
    const { stdout } = await executeFile(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(path.join(directory, ".vesta", "out", "js", "demo.mjs"))}); m.main()`]);
    assert.equal(stdout.trim(), "shown 42");
    await writeFile(path.join(directory, "native", "clock.mjs"), "export const now = () => 41;\n");
    assert.deepEqual(ran(await vesta("build")), ["bundle demo"]);
    await vesta("build", "--target", "ts", "--target", "js:dts");
    const output = path.join(directory, ".vesta", "out");
    const typed = path.join(output, "ts", "demo.ts");
    const declared = path.join(output, "js-dts", "demo");
    assert.equal(await readFile(`${declared}.mjs`, "utf8"), await readFile(path.join(output, "js", "demo.mjs"), "utf8"));
    assert.match(await readFile(`${declared}.d.mts`, "utf8"), /export declare function main\([^)]*\?/u);
    const runTyped = await executeFile(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(typed)}); m.main()`]);
    assert.equal(runTyped.stdout.trim(), "shown 43");
  } finally {
    await done();
  }
});

const git = async (cwd: string, ...args: string[]): Promise<void> => { await executeFile("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", ...args], { cwd }); };

await test("a path dependency's git dependencies resolve once into vesta.lock, stay pinned there, and move only on update", async () => {
  const { vesta, directory, done } = await session();
  const write = async (file: string, text: string): Promise<void> => {
    await executeFile("mkdir", ["-p", path.dirname(path.join(directory, file))]);
    await writeFile(path.join(directory, file), text);
  };
  const output = async (): Promise<string> => {
    const { stdout } = await executeFile(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(path.join(directory, ".vesta", "out", "js", "app.mjs"))}); console.log(m.main())`]);
    return stdout.trim();
  };
  const clock = path.join(directory, "deps", "clock");
  try {
    await write("deps/clock/vesta.toml", '[package]\nname = "clock"\n\n[caps.Clock]\njs = "native/clock.mjs"\n');
    await write("deps/clock/src/clock.lumo", "cap Clock { fn now(): i32; }\nfn read{Clock}(): i32 = Clock.now()\n");
    await write("deps/clock/native/clock.mjs", "export const now = () => 30;\n");
    await git(clock, "init", "-q");
    await git(clock, "add", "-A");
    await git(clock, "commit", "-qm", "one");
    await write("deps/mathx/vesta.toml", `[package]\nname = "mathx"\n\n[dependencies]\nclock = { git = ${JSON.stringify(`file://${clock}`)}, branch = "main" }\n`);
    await write("deps/mathx/src/mathx.lumo", "import clock\nfn plus{clock.Clock}(x: i32): i32 = clock.read() + x\n");
    const manifest = '[package]\nname = "app"\ntargets = ["js"]\n\n[dependencies]\nmathx = { path = "deps/mathx", git = "https://example.invalid/mathx" }\n';
    await write("vesta.toml", manifest);
    await write("src/main.lumo", "import mathx\nimport clock\nfn main{clock.Clock}(): i32 = mathx.plus(12)\n");
    await vesta("build");
    assert.equal(await output(), "42");
    const lock = await readFile(path.join(directory, "vesta.lock"), "utf8");
    assert.match(lock, /\[\[package\]\]\nname = "app"\nresolution = "path:\."\ndependencies = \["mathx"\]/u);
    assert.match(lock, /name = "clock"\nresolution = "git:file:\/\/.*#commit=[\da-f]{40}"\ndescriptors = \["git:file:\/\/.*#branch=main"\]\nchecksum = "tree1\/[\da-f]{64}"/u);
    await write("deps/clock/native/clock.mjs", "export const now = () => 31;\n");
    await git(clock, "commit", "-qam", "two");
    assert.deepEqual(ran(await vesta("build")), []);
    assert.equal(await readFile(path.join(directory, "vesta.lock"), "utf8"), lock);
    await vesta("update");
    assert.deepEqual(ran(await vesta("build")), ["bundle app"]);
    assert.equal(await output(), "43");
    await write("deps/other/vesta.toml", '[package]\nname = "other"\n');
    await write("deps/other/src/other.lumo", "fn one(): i32 = 1\n");
    await write("vesta.toml", `${manifest}other = { path = "deps/other" }\n`);
    await assert.rejects(vesta("build", "--locked"), /vesta\.lock does not match vesta\.toml/u);
    // The app's own clock at the first commit and mathx's at the branch are two packages, each seen by its own dependents.
    await write("vesta.toml", `${manifest}clock = { git = ${JSON.stringify(`file://${clock}`)}, rev = ${JSON.stringify(lock.match(/commit=([\da-f]{40})/u)?.[1])} }\n`);
    await write("src/main.lumo", "import mathx\nimport clock\nfn main{clock.Clock}(): i32 = clock.read()\n");
    await vesta("build");
    assert.equal((await readFile(path.join(directory, "vesta.lock"), "utf8")).match(/name = "clock"/gu)?.length, 2);
    // A key other than the package's name needs package = "…", as in Cargo.
    const renamed = `${manifest}early = { git = ${JSON.stringify(`file://${clock}`)}, rev = ${JSON.stringify(lock.match(/commit=([\da-f]{40})/u)?.[1])}`;
    await write("vesta.toml", `${renamed} }\n`);
    await assert.rejects(vesta("build"), /dependency early is package clock .*write package = "clock" to import it as early/u);
    await write("vesta.toml", `${renamed}, package = "clock" }\n`);
    await write("src/main.lumo", "import early\nfn main{early.Clock}(): i32 = early.read()\n");
    await vesta("build");
    // A lockfile with merge conflicts keeps both sides' pins and is written back without them, as Yarn does.
    const clean = await readFile(path.join(directory, "vesta.lock"), "utf8");
    await writeFile(path.join(directory, "vesta.lock"), clean.replace("[[package]]\nname = \"mathx\"", "<<<<<<< ours\n[[package]]\nname = \"mathx\"").concat("=======\n[[package]]\nname = \"gone\"\n>>>>>>> theirs\n"));
    await assert.rejects(vesta("build", "--locked"), /does not match/u);
    await vesta("build");
    assert.equal(await readFile(path.join(directory, "vesta.lock"), "utf8"), clean);
  } finally {
    await done();
  }
});

// A closure, a recursive enum, a Vec, a String and an abort. Main's result, 31 + 11, is the exit code.
const varied = `import core
enum Cb { .mk(box fn (i32) -> i32) }
enum List { .nil, .cons(i32, List) }
fn adding(n: i32): Cb = Cb.mk(fn (x: i32): i32 = x + n)
fn run(c: Cb, v: i32): i32 = match c { Cb.mk(f) => f(v) }
fn sum(l: List): i32 = match l { List.nil => 0, List.cons(x, rest) => x + sum(rest) }
fn found(o: Option[i32]): i32 = match o { Option.some(x) => x, Option.none => 30 }
fn main(): i32 = {
  let mut v = Vec[i32]#{1, 2};
  v.push(3);
  let missing = found({ with Raise[Missing] = Option.capture(); v.get(7) });
  let text = "a" + v.len().to_string();
  let spelled = match text == "a3" { Bool.true => 1, Bool.false => 0 };
  run(adding(missing + spelled), sum(List.cons(v[0], List.cons(10, List.nil))))
}
`;
const c = "c:x86_64-linux-musl";

// A step hands the program it made to the steps after it, and a kept step's program is read from the store.
await test("the LTIR a build made and the LTIR a store kept give the same JS", async () => {
  const sessions = await Promise.all([session(), session()]);
  try {
    const [made = [], kept = []] = await Promise.all(sessions.map(async ({ vesta, directory }, index) => {
      await writeFile(path.join(directory, "varied.lumo"), varied);
      if (index === 1) {await vesta("build", "varied.lumo", "--target", "ts");}
      const steps = ran(await vesta("build", "varied.lumo", "--target", "js", "--target", "js:dts"));
      assert.deepEqual(steps, index === 1 ? ["js varied", "js:dts varied"] : ["js varied", "js:dts varied", "ltir varied"]);
      return Promise.all(["js/varied.mjs", "js-dts/varied.mjs", "js-dts/varied.d.mts"].map(async (name) => readFile(path.join(directory, ".vesta", "out", name), "utf8")));
    }));
    assert.deepEqual(kept, made);
  } finally {
    await Promise.all(sessions.map(async ({ done }) => {
      await done();
    }));
  }
});

const canIsolate = async (): Promise<boolean> => {
  try {
    await executeFile("unshare", ["-rnm", "true"]);
    await executeFile("mise", ["-C", path.resolve(import.meta.dirname, "..", ".."), "which", "zig"]);
    return true;
  } catch {
    return false;
  }
};
const isolation = await canIsolate();

// Each store builds zig's libc once, so this test takes about a minute.
await test("two stores at different paths build the same C binary, one from LTIR it kept, and it runs", { skip: isolation ? false : "needs zig through mise and Linux user namespaces" }, async () => {
  const sessions = await Promise.all([session(), session()]);
  try {
    const built = await Promise.all(sessions.map(async ({ vesta, directory }, index) => {
      const source = path.join(directory, ...Array.from({ length: index }, () => "nested"), "varied.lumo");
      await executeFile("mkdir", ["-p", path.dirname(source)]);
      await writeFile(source, varied);
      if (index === 1) {await vesta("build", path.relative(directory, source), "--target", "js");}
      await vesta("build", path.relative(directory, source), "--target", c);
      return readFile(path.join(directory, ".vesta", "out", "x86_64-linux-musl", "varied"));
    }));
    assert.ok(built[0]?.equals(built[1] ?? Buffer.alloc(0)));
    assert.ok(!built[0]?.includes(sessions[0]?.directory ?? "unreachable"));
    if (process.arch === "x64") {await assert.rejects(executeFile(path.join(sessions[0]?.directory ?? "", ".vesta", "out", "x86_64-linux-musl", "varied")), { code: 42 });}
  } finally {
    await Promise.all(sessions.map(async ({ done }) => {
      await done();
    }));
  }
});

await test("vesta test runs the #[test] fns of each module that declares them, and fails when one fails", async () => {
  const { directory, done } = await session();
  try {
    await executeFile("mkdir", ["-p", path.join(directory, "src", "#util"), path.join(directory, "src", "#other")]);
    await writeFile(path.join(directory, "vesta.toml"), '[package]\nname = "demo"\ntargets = ["js"]\n');
    await writeFile(path.join(directory, "src", "main.lumo"), "fn main() = ()\n");
    await writeFile(path.join(directory, "src", "#other", "other.lumo"), "fn three(): i32 = 3\n");
    await writeFile(path.join(directory, "src", "#util", "math.lumo"), [
      "import std.test",
      "fn twice(x: i32): i32 = x + x",
      "#[test] fn doubles{test.Test}() = test.assert_eq(twice(21), 42)",
      "#[test] fn wrong{test.Test}() = test.assert_eq(twice(2), 5)",
      "",
    ].join("\n"));
    const run = executeFile(process.execPath, [cli, "test"], { cwd: directory, env: { ...process.env, LUMO_CACHE: path.join(directory, "store") } });
    await assert.rejects(run, (error: unknown) => {
      assert.ok(error instanceof Error && "stdout" in error && "code" in error);
      assert.equal(error.code, 1);
      assert.equal(error.stdout, "demo.util\ntest doubles\n  ok\ntest wrong\n  failed: values differ\n    expected: 5\n    actual: 4\n  FAILED\n1 passed, 1 failed, 0 skipped\n");
      return true;
    });
    await writeFile(path.join(directory, "src", "#util", "math.lumo"), "import std.test\nfn twice(x: i32): i32 = x + x\n#[test] fn doubles{test.Test}() = test.assert_eq(twice(21), 42)\n");
    const { stdout } = await executeFile(process.execPath, [cli, "test"], { cwd: directory, env: { ...process.env, LUMO_CACHE: path.join(directory, "store") } });
    assert.equal(stdout, "demo.util\ntest doubles\n  ok\n1 passed, 0 failed, 0 skipped\n");
  } finally {
    await done();
  }
});

await test("vesta run on JS writes what main printed and exits with main's result", async () => {
  const { directory, done } = await session();
  try {
    await writeFile(path.join(directory, "say.lumo"), "import std.fs\nimport std.io\nfn main{fs.Fs}(): i32 = { io.println(\"hi\"); 3 }\n");
    const run = executeFile(process.execPath, [cli, "run", "say.lumo", "--target", "js"], { cwd: directory, env: { ...process.env, LUMO_CACHE: path.join(directory, "store") } });
    await assert.rejects(run, { code: 3, stdout: "hi\n" });
  } finally {
    await done();
  }
});

await Promise.all(["js", "c"].map(async (target) => {
  await test(`vesta run gives a program with floats the runtime's float caps on ${target}`, { skip: target === "js" || isolation ? false : "needs zig through mise and Linux user namespaces" }, async () => {
    const { directory, done } = await session();
    try {
      await writeFile(path.join(directory, "third.lumo"), "import std.fs\nimport std.io\nfn main{fs.Fs}() = { let x: f32 = 1; io.println((x / 3).sqrt().mul_add(3, f32.from_nearest(16777217i32)).to_string() + \" \" + (0.1 + 0.2).to_string()) }\n");
      const { stdout } = await executeFile(process.execPath, [cli, "run", "third.lumo", "--target", target], { cwd: directory, env: { ...process.env, LUMO_CACHE: path.join(directory, "store") } });
      assert.equal(stdout, "16777218.0 0.30000000000000004\n");
    } finally {
      await done();
    }
  });
}));

await test("vesta run gives the program what follows --", async () => {
  const { directory, done } = await session();
  try {
    const source = `import std.cli
import std.fs
import std.io
import std.os
fn show{cli.Args, fs.Fs}(at: usize) = {
  let found: Option[os.OsString] = { with Raise[Missing] = Option.capture(); cli.Args.get(at) };
  match found { Option.some(word) => { io.println(word.escape()); show(at + 1) }, Option.none => () }
}
fn main{cli.Args, fs.Fs}() = show(0)
`;
    await writeFile(path.join(directory, "say.lumo"), source);
    const { stdout } = await executeFile(process.execPath, [cli, "run", "say.lumo", "--target", "js", "--", "--target", "in put.json"], { cwd: directory, env: { ...process.env, LUMO_CACHE: path.join(directory, "store") } });
    assert.equal(stdout, "--target\nin put.json\n");
    // The shell writes the byte FF, since Node gives a child process only UTF-8. Under a heap cap vesta starts itself
    // Again, which hands the byte on too.
    const withByte = async (heap: string): Promise<string> => {
      const command = `exec "$0" "${cli}" run say.lumo --target js -- "$(printf 'a\\377')"`;
      const byVesta = await executeFile("sh", ["-c", command, process.execPath], { cwd: directory, env: { ...process.env, LUMO_CACHE: path.join(directory, "store"), VESTA_HEAP_MB: heap } });
      return byVesta.stdout;
    };
    assert.equal(await withByte("0"), "$'a\\377'\n");
    assert.equal(await withByte("1024"), "$'a\\377'\n");
    await assert.rejects(executeFile(process.execPath, [cli, "build", "say.lumo", "--", "x"], { cwd: directory }), /only vesta run takes -- /u);
  } finally {
    await done();
  }
});
