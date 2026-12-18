// The identity of a tool that runs from source, as gopls keys its cache on its own executable: the content of every file
// Under its source directories and the Node that runs it. A tool whose source changed never reads what the old one kept.
import { readdir } from "node:fs/promises";
import type { Store } from "#cache/store.ts";
import path from "node:path";
import { sha256 } from "#cache/hash.ts";

const filesUnder = async (directory: string): Promise<readonly string[]> => {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name)).toSorted();
};

/**
 * The digest of the files under some directories, each named by its path from base, and of this Node.
 * @param {Store} store - Remembers file hashes by size, time and inode, so unchanged files are not read again.
 * @param {string} base - The directory the names are relative to, so the digest does not depend on where it is.
 * @param {readonly string[]} directories - The directories, under base.
 * @returns {Promise<string>} The digest.
 */
const treeDigest = async (store: Store, base: string, directories: readonly string[]): Promise<string> => {
  const files = (await Promise.all(directories.map(async (directory) => filesUnder(directory)))).flat();
  const hashes = await Promise.all(files.map(async (file) => `${path.relative(base, file)}\0${await store.fileHash(file)}`));
  return sha256(`node ${process.version}\n${hashes.join("\n")}`);
};

export { treeDigest };
