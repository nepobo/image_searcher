/**
 * Vitest + jsdom 31 quirk: `localStorage` exists as a window property but its
 * value is `undefined`, so any access throws. Real browsers are unaffected —
 * this polyfill only installs when storage is missing or broken.
 *
 * Runs as a vitest setup file (see vite.config.ts).
 */

function makeMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.has(String(key)) ? data.get(String(key))! : null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(String(key));
    },
    setItem(key: string, value: string) {
      data.set(String(key), String(value));
    },
  } as Storage;
}

function storageUsable(candidate: unknown): boolean {
  if (!candidate) return false;
  try {
    const s = candidate as Storage;
    s.setItem("__probe__", "1");
    s.removeItem("__probe__");
    return true;
  } catch {
    return false;
  }
}

const target = globalThis as typeof globalThis & { window?: Window & typeof globalThis };
const w = target.window;

if (!storageUsable(target.localStorage)) {
  const storage = makeMemoryStorage();
  Object.defineProperty(target, "localStorage", {
    value: storage,
    configurable: true,
    writable: true,
  });
  if (w && !storageUsable(tryGet(w, "localStorage"))) {
    try {
      Object.defineProperty(w, "localStorage", {
        value: storage,
        configurable: true,
        writable: true,
      });
    } catch {
      /* window may be frozen in some environments */
    }
  }
}

function tryGet(obj: object, key: string): unknown {
  try {
    return (obj as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}
