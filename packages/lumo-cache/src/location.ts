import { access, mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

// Where the cache lives, from the environment and platform it runs on (tooling.typ, 캐시 저장소).
interface Place {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: NodeJS.Platform;
  readonly home: string;
}

// The limits collection keeps the store within: entries unused for 30 days go, then the least recently used beyond 5 GB.
const collectLimits = { maxBytes: 5 * 1024 * 1024 * 1024, maxAgeMilliseconds: 30 * 24 * 60 * 60 * 1000 } as const;

/**
 * The cache directory: $LUMO_CACHE, else the platform's cache directory for Lumo. macOS keeps caches in ~/Library/Caches,
 * which backups skip; Windows in %LOCALAPPDATA%, as uv does; other systems in $XDG_CACHE_HOME, else ~/.cache.
 * @param {Place} place The environment, the platform and the home directory.
 * @returns {string} The absolute path of the cache directory.
 */
const cacheRoot = ({ env, platform, home }: Place): string => {
  const configured = env.LUMO_CACHE;
  if (configured !== undefined && configured !== "") {return path.resolve(configured);}
  if (platform === "darwin") {return path.join(home, "Library", "Caches", "lumo");}
  if (platform === "win32") {return path.join(env.LOCALAPPDATA ?? path.join(home, "AppData", "Local"), "lumo", "cache");}
  return path.join(env.XDG_CACHE_HOME ?? path.join(home, ".cache"), "lumo");
};

const currentPlace = (): Place => ({ env: process.env, platform: process.platform, home: homedir() });

const defaultCacheRoot = (): string => cacheRoot(currentPlace());

// The store vesta kept before the cache was Lumo's, which is no longer read.
const formerVestaStore = async (place: Place): Promise<string | undefined> => {
  const former = place.env.VESTA_HOME ?? path.join(place.env.XDG_CACHE_HOME ?? path.join(place.home, ".cache"), "vesta");
  try {
    await access(path.join(former, "index.sqlite"));
    return former;
  } catch {
    return undefined;
  }
};

// The line that points out vesta's former store, once per cache: a marker in the cache records that it was said.
const formerStoreNotice = async (place: Place, root: string): Promise<string | undefined> => {
  const former = await formerVestaStore(place);
  const marker = path.join(root, "former-vesta-store-noticed");
  if (former === undefined || former === root) {return undefined;}
  try {
    await access(marker);
    return undefined;
  } catch {
    await mkdir(root, { recursive: true });
    await writeFile(marker, `${former}\n`);
    return `the cache moved to ${root}; ${former} is no longer read and can be deleted`;
  }
};

export { type Place, cacheRoot, collectLimits, currentPlace, defaultCacheRoot, formerStoreNotice, formerVestaStore };
