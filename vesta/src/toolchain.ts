import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import type { Store } from "lumo-cache/src/store.ts";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { sha256 } from "lumo-cache/src/hash.ts";

const executeFile = promisify(execFile);

const repository = path.resolve(import.meta.dirname, "..", "..");
const bootstrap = path.join(repository, "bootstrap");

const filesUnder = async (directory: string): Promise<readonly string[]> => {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name)).toSorted();
};

// The compiler's identity: every source file of the bootstrap compiler and the Node that runs it.
const compilerDigest = async (store: Store): Promise<string> => {
  const files = await filesUnder(path.join(bootstrap, "src"));
  const hashes = await Promise.all(files.map(async (file) => `${path.relative(bootstrap, file)}\0${await store.fileHash(file)}`));
  return sha256(`node ${process.version}\n${hashes.join("\n")}`);
};

interface Zig { readonly binary: string; readonly digest: string; readonly version: string }

const findZig = async (): Promise<string> => {
  const configured = process.env.VESTA_ZIG;
  if (configured !== undefined) {return configured;}
  try {
    const { stdout } = await executeFile("mise", ["-C", repository, "which", "zig"]);
    return stdout.trim();
  } catch {
    const { stdout } = await executeFile("sh", ["-c", "command -v zig"]);
    return stdout.trim();
  }
};

// Zig is identified by its binary's content and its version, not by where it is installed.
// Assumption: zig's bundled lib directory is not edited in place; it ships with the binary and changes with its version.
const resolveZig = async (store: Store): Promise<Zig> => {
  const binary = await realpath(await findZig());
  const { stdout } = await executeFile(binary, ["version"]);
  const version = stdout.trim();
  return { binary, version, digest: sha256(`zig ${version}\n${await store.fileHash(binary)}`) };
};

const sandboxAvailable = async (): Promise<boolean> => {
  if (process.platform !== "linux") {return false;}
  try {
    await executeFile("unshare", ["-rn", "true"]);
    return true;
  } catch {
    return false;
  }
};

interface SandboxOptions { readonly store: Store; readonly zig: Zig; readonly sandboxed: boolean }

// Inside the sandbox every action sees the same paths, so no host path reaches an output: the action's files at /mnt/work,
// zig's cache (where it builds libc and compiler-rt) at /mnt/cache, and the zig installation at /mnt/zig.
const fixedPaths = `mount -t tmpfs vesta /mnt && mkdir /mnt/work /mnt/cache /mnt/zig && mount --bind "$1" /mnt/work && mount --bind "$2" /mnt/cache && mount --bind "$3" /mnt/zig && cd /mnt/work && zig="$4" && shift 4 && exec "/mnt/zig/$zig" "$@"`;

/**
 * Runs zig in a fresh directory holding only the action's inputs, with no network, a fixed environment and fixed paths,
 * and returns the files it was asked to produce. Without the sandbox the outputs still match on one machine, but they
 * carry its paths.
 * @param {SandboxOptions} options Where the store is, which zig to run, and whether to isolate it.
 * @param {ReadonlyMap<string, Buffer>} inputs The files to place in the directory, by name.
 * @param {{ arguments: readonly string[], outputs: readonly string[] }} command Zig's arguments and the files it writes.
 * @returns {Promise<Record<string, Buffer>>} The output files, by name.
 */
const runZig = async ({ store, zig, sandboxed }: SandboxOptions, inputs: ReadonlyMap<string, Buffer>, command: { readonly arguments: readonly string[]; readonly outputs: readonly string[] }): Promise<Record<string, Buffer>> => {
  const directory = await mkdtemp(path.join(store.root, "tmp", "action-"));
  try {
    await Promise.all([...inputs].map(async ([name, bytes]) => {
      await writeFile(path.join(directory, name), bytes);
    }));
    // Zig caches libc builds by its own key, which does not include the cache path, so sandboxed and plain builds keep apart.
    const globalCache = path.join(store.root, sandboxed ? "zig-cache-sandboxed" : "zig-cache");
    await mkdir(globalCache, { recursive: true });
    const work = sandboxed ? "/mnt/work" : directory;
    const zigArguments = [...command.arguments, `-ffile-prefix-map=${work}=/vesta`];
    const [program, ...argv] = sandboxed
      ? ["unshare", "-rnm", "--", "sh", "-c", fixedPaths, "vesta", directory, globalCache, path.dirname(zig.binary), path.basename(zig.binary), ...zigArguments]
      : [zig.binary, ...zigArguments];
    await executeFile(program, argv, {
      cwd: directory,
      env: { PATH: "/usr/bin:/bin", HOME: work, SOURCE_DATE_EPOCH: "0", ZIG_GLOBAL_CACHE_DIR: sandboxed ? "/mnt/cache" : globalCache, ZIG_LOCAL_CACHE_DIR: path.join(work, ".zig-cache"), LANG: "C" },
      maxBuffer: 64 * 1024 * 1024,
    });
    const outputs = await Promise.all(command.outputs.map(async (name): Promise<readonly [string, Buffer]> => [name, await readFile(path.join(directory, name))]));
    return Object.fromEntries(outputs);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

export { type Zig, bootstrap, compilerDigest, resolveZig, runZig, sandboxAvailable };
