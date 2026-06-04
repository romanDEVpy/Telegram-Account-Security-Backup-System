/**
 * Simple TTL-based in-memory cache.
 * Eliminates redundant Telegram API calls for frequently-accessed data.
 */

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

export class TTLCache<T> {
  private store = new Map<string, CacheEntry<T>>();
  private readonly defaultTTL: number;

  /** @param defaultTTL Time-to-live in milliseconds */
  constructor(defaultTTL: number) {
    this.defaultTTL = defaultTTL;
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.data;
  }

  set(key: string, data: T, ttl?: number): void {
    this.store.set(key, {
      data,
      expiresAt: Date.now() + (ttl ?? this.defaultTTL),
    });
  }

  invalidate(key: string): void {
    this.store.delete(key);
  }

  invalidateAll(): void {
    this.store.clear();
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  /**
   * Get cached value or compute it if missing/expired.
   * Prevents thundering herd: concurrent calls for the same key share one Promise.
   */
  private pending = new Map<string, Promise<T>>();

  async getOrFetch(key: string, fetcher: () => Promise<T>, ttl?: number): Promise<T> {
    const cached = this.get(key);
    if (cached !== undefined) return cached;

    // Deduplicate concurrent fetches
    const inflight = this.pending.get(key);
    if (inflight) return inflight;

    const promise = fetcher().then((data) => {
      this.set(key, data, ttl);
      this.pending.delete(key);
      return data;
    }).catch((err) => {
      this.pending.delete(key);
      throw err;
    });

    this.pending.set(key, promise);
    return promise;
  }
}

// Shared cache instances
/** Dialogs: 2 min TTL (changes when user gets new messages) */
export const dialogsCache = new TTLCache<any>(2 * 60 * 1000);

/** Contacts: 5 min TTL (rarely changes) */
export const contactsCache = new TTLCache<any>(5 * 60 * 1000);

/** Sessions: 30s TTL (security-sensitive, keep fresh) */
export const sessionsCache = new TTLCache<any>(30 * 1000);

/** Folders: 5 min TTL (rarely changes) */
export const foldersCache = new TTLCache<any>(5 * 60 * 1000);

/** Privacy settings: 2 min TTL */
export const privacyCache = new TTLCache<any>(2 * 60 * 1000);

/** Generic short-lived cache for API responses: 60s */
export const apiCache = new TTLCache<any>(60 * 1000);
