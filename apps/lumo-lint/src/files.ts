// The .lumo files a command runs on: those under the paths it names, or under the current package's src/ without any.
import { readdir, stat } from "node:fs/promises";
import path from "node:path";

const under = async (directory: string): Promise<readonly string[]> => {
  const names = await readdir(directory, { recursive: true });
  return names.filter((name) => name.endsWith(".lumo") && !name.includes("node_modules")).map((name) => path.join(directory, name));
};

const filesAt = async (root: string): Promise<readonly string[]> => {
  const found = await stat(root);
  if (!found.isDirectory()) { return [root]; }
  const files = await under(root);
  return files;
};

const lumoFiles = async (paths: readonly string[], cwd: string): Promise<readonly string[]> => {
  const roots = paths.length === 0 ? [path.join(cwd, "src")] : paths.map((given) => path.resolve(cwd, given));
  const found = await Promise.all(roots.map(async (root) => {
    const files = await filesAt(root);
    return files;
  }));
  return [...new Set(found.flat())].toSorted();
};

export { lumoFiles };
