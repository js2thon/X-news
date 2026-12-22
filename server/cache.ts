import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { APP_CONFIG } from './config.ts';

export interface StoredCacheEntry<T = unknown> {
  key: string;
  storedAt: number;
  expiresAt: number;
  staleUntil: number;
  status: number;
  endpoint: string;
  origin: string;
  payload: T;
}

export interface CacheLookupResult<T = unknown> {
  entry: StoredCacheEntry<T>;
  tier: 'memory' | 'disk';
  isStale: boolean;
}

const memoryStore = new Map<string, StoredCacheEntry>();
let diskReady = false;

function ensureCacheDir(): boolean {
  if (diskReady) return true;
  try {
    fs.mkdirSync(APP_CONFIG.cacheDir, { recursive: true });
    diskReady = true;
    return true;
  } catch {
    return false;
  }
}

function getSafeCachePath(key: string): string | null {
  const hash = crypto.createHash('sha256').update(key).digest('hex');
  const baseDir = path.resolve(APP_CONFIG.cacheDir);
  const resolved = path.resolve(baseDir, `${hash}.json`);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

export function readCache<T = unknown>(key: string, allowStale: boolean): CacheLookupResult<T> | null {
  const now = Date.now();

  const mem = memoryStore.get(key);
  if (mem) {
    if (now <= mem.expiresAt) {
      return { entry: mem as StoredCacheEntry<T>, tier: 'memory', isStale: false };
    }
    if (allowStale && now <= mem.staleUntil) {
      return { entry: mem as StoredCacheEntry<T>, tier: 'memory', isStale: true };
    }
    if (now > mem.staleUntil) {
      memoryStore.delete(key);
    }
  }

  if (!ensureCacheDir()) return null;
  const filePath = getSafeCachePath(key);
  if (!filePath || !fs.existsSync(filePath)) return null;

  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as StoredCacheEntry<T>;
    if (!parsed || typeof parsed.storedAt !== 'number' || typeof parsed.staleUntil !== 'number') {
      return null;
    }

    if (now <= parsed.expiresAt) {
      putMemory(parsed);
      return { entry: parsed, tier: 'disk', isStale: false };
    }
    if (allowStale && now <= parsed.staleUntil) {
      putMemory(parsed);
      return { entry: parsed, tier: 'disk', isStale: true };
    }
    return null;
  } catch {
    return null;
  }
}

function putMemory<T>(entry: StoredCacheEntry<T>): void {
  if (memoryStore.size >= APP_CONFIG.maxMemoryCacheEntries) {
    const oldestKey = memoryStore.keys().next().value;
    if (oldestKey) memoryStore.delete(oldestKey);
  }
  memoryStore.set(entry.key, entry);
}

export function writeCache<T>(
  key: string,
  status: number,
  endpoint: string,
  origin: string,
  payload: T
): StoredCacheEntry<T> {
  const now = Date.now();
  const entry: StoredCacheEntry<T> = {
    key,
    storedAt: now,
    expiresAt: now + APP_CONFIG.cacheTtlMs,
    staleUntil: now + APP_CONFIG.staleTtlMs,
    status,
    endpoint,
    origin,
    payload,
  };

  putMemory(entry);

  if (ensureCacheDir()) {
    const filePath = getSafeCachePath(key);
    if (filePath) {
      const tmpPath = `${filePath}.${process.pid}.${now}.tmp`;
      try {
        fs.writeFileSync(tmpPath, JSON.stringify(entry), 'utf8');
        fs.renameSync(tmpPath, filePath);
      } catch {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          // Ignore cleanup errors
        }
      }
    }
  }

  return entry;
}

export function getCacheStats() {
  let diskFiles = 0;
  try {
    if (fs.existsSync(APP_CONFIG.cacheDir)) {
      diskFiles = fs.readdirSync(APP_CONFIG.cacheDir).filter((f) => f.endsWith('.json')).length;
    }
  } catch {
    diskFiles = 0;
  }
  return {
    memoryEntries: memoryStore.size,
    diskSnapshots: diskFiles,
  };
}

export function listCachedStatusEntries(): Array<{ key: string; payload: unknown }> {
  const results = new Map<string, unknown>();

  for (const [key, entry] of memoryStore.entries()) {
    if (key.startsWith('fx:/2/profile/') && key.includes('/statuses')) {
      results.set(key, entry.payload);
    }
  }

  if (ensureCacheDir()) {
    try {
      const files = fs.readdirSync(APP_CONFIG.cacheDir).filter((f) => f.endsWith('.json')).slice(0, 80);
      const baseDir = path.resolve(APP_CONFIG.cacheDir);
      for (const file of files) {
        const resolved = path.resolve(baseDir, file);
        if (!resolved.startsWith(baseDir + path.sep)) continue;
        try {
          const raw = fs.readFileSync(resolved, 'utf8');
          const entry = JSON.parse(raw) as StoredCacheEntry;
          if (entry && typeof entry.key === 'string' && entry.key.startsWith('fx:/2/profile/') && entry.key.includes('/statuses')) {
            if (!results.has(entry.key)) {
              results.set(entry.key, entry.payload);
            }
          }
        } catch {
          // Skip malformed snapshot files
        }
      }
    } catch {
      // Ignore directory read errors
    }
  }

  return Array.from(results.entries()).map(([key, payload]) => ({ key, payload }));
}

