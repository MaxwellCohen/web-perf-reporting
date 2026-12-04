const STORAGE_KEY = "crux-recent-urls";
const MAX = 8;
const EMPTY: string[] = [];
const CHANGE_EVENT = "crux-recent-urls-change";

let cachedRaw: string | null | undefined;
let cached: string[] = EMPTY;

function parseRecent(raw: string | null): string[] {
  if (!raw) return EMPTY;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return EMPTY;
    const urls = parsed.filter((item): item is string => typeof item === "string").slice(0, MAX);
    return urls.length ? urls : EMPTY;
  } catch {
    return EMPTY;
  }
}

/** Cached so useSyncExternalStore does not loop on referential inequality. */
export function readRecentCruxUrls(): string[] {
  if (typeof window === "undefined") return EMPTY;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cached;
    cachedRaw = raw;
    cached = parseRecent(raw);
    return cached;
  } catch {
    cachedRaw = null;
    cached = EMPTY;
    return EMPTY;
  }
}

export function rememberRecentCruxUrl(url: string): string[] {
  const trimmed = url.trim();
  if (!trimmed || typeof window === "undefined") return readRecentCruxUrls();
  const next = [trimmed, ...readRecentCruxUrls().filter((item) => item !== trimmed)].slice(0, MAX);
  const serialized = JSON.stringify(next);
  try {
    window.localStorage.setItem(STORAGE_KEY, serialized);
  } catch {
    // storage unavailable
  }
  cachedRaw = serialized;
  cached = next;
  window.dispatchEvent(new Event(CHANGE_EVENT));
  return next;
}

export function subscribeRecentCruxUrls(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) onStoreChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(CHANGE_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CHANGE_EVENT, onStoreChange);
  };
}
