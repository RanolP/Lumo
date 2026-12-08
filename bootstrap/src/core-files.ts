import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const coreDirectory = new URL("../../lib/core/src/", import.meta.url);

/**
 * The files of the core library that ships with the toolchain, in the path order that joins them into the module core.
 * @returns {Promise<readonly string[]>} Absolute paths of core's .lumo files.
 */
const coreFiles = async (): Promise<readonly string[]> => {
  const names = await readdir(coreDirectory);
  return names.filter((name) => name.endsWith(".lumo")).toSorted().map((name) => fileURLToPath(new URL(name, coreDirectory)));
};

/**
 * The source of the module core, its files joined in path order.
 * @returns {Promise<string>} Core's Lumo source.
 */
const readCore = async (): Promise<string> => {
  const files = await coreFiles();
  const texts = await Promise.all(files.map(async (file) => {
    const text = await readFile(file, "utf8");
    return text;
  }));
  return texts.map((text) => text.endsWith("\n") ? text : `${text}\n`).join("");
};

export { coreFiles, readCore };
