export interface CachedSnapshot<T> {
  data: T;
  cachedAt: string;
}

const CACHE_PREFIX = 'janavani_cache_v1_';

export function readCachedSnapshot<T>(key: string): CachedSnapshot<T> | null {
  try {
    const raw = window.localStorage.getItem(`${CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedSnapshot<T>;
    if (!parsed || typeof parsed.cachedAt !== 'string' || parsed.data === undefined) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeCachedSnapshot<T>(key: string, data: T): CachedSnapshot<T> {
  const snapshot: CachedSnapshot<T> = {
    data,
    cachedAt: new Date().toISOString(),
  };
  try {
    window.localStorage.setItem(`${CACHE_PREFIX}${key}`, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors cleanly
  }
  return snapshot;
}

export function removeCachedSnapshot(key: string): void {
  try {
    window.localStorage.removeItem(`${CACHE_PREFIX}${key}`);
  } catch {
    // ignore
  }
}

export function clearAllCachedSnapshots(): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) {
        toRemove.push(k);
      }
    }
    toRemove.forEach((k) => window.localStorage.removeItem(k));
  } catch {
    // ignore
  }
}

export function formatCachedTime(isoString: string | undefined): string {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export async function fetchWithNetworkRetry(
  url: string,
  init: RequestInit,
  maxRetries = 1
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await fetch(url, init);
      if (res.status >= 500 && res.status <= 504 && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 550 * (attempt + 1)));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if ((err as Error)?.name === 'AbortError' || attempt >= maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
  throw lastError;
}
