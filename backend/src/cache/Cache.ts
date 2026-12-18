import type { EvictionPolicy } from './EvictionPolicy.js';

export interface CacheOptions<K> {
  maxEntries: number;
  evictionPolicy?: EvictionPolicy<K>;
  defaultTtlMs?: number;
  now?: () => number;
}

export interface CacheSetOptions {
  ttlMs?: number | null;
}

interface CacheEntry<V> {
  value: V;
  expiresAt?: number;
}

export class CacheCapacityError extends Error {
  constructor(maxEntries: number) {
    super(`Cache capacity of ${maxEntries} entries has been reached`);
    this.name = 'CacheCapacityError';
  }
}

export class Cache<K, V> {
  private readonly entries = new Map<K, CacheEntry<V>>();
  private readonly maxEntries: number;
  private readonly evictionPolicy?: EvictionPolicy<K>;
  private readonly defaultTtlMs?: number;
  private readonly now: () => number;

  constructor(options: CacheOptions<K>) {
    if (!Number.isSafeInteger(options.maxEntries) || options.maxEntries <= 0) {
      throw new RangeError('maxEntries must be a positive safe integer');
    }
    if (options.defaultTtlMs !== undefined) {
      this.validateTtl(options.defaultTtlMs);
    }

    this.maxEntries = options.maxEntries;
    this.evictionPolicy = options.evictionPolicy;
    this.defaultTtlMs = options.defaultTtlMs;
    this.now = options.now ?? Date.now;
    this.validateTime(this.now());
  }

  get(key: K): V | undefined {
    const entry = this.entries.get(key);
    if (!entry || this.isExpired(entry)) {
      if (entry) this.remove(key);
      return undefined;
    }

    this.evictionPolicy?.onGet(key);
    return entry.value;
  }

  set(key: K, value: V, ttl?: CacheSetOptions | number | null): void {
    const ttlMs = this.resolveTtl(ttl);
    const now = this.now();
    this.validateTime(now);
    const expiresAt = ttlMs === undefined ? undefined : now + ttlMs;
    if (expiresAt !== undefined && !Number.isFinite(expiresAt)) {
      throw new RangeError('TTL expiration time must be finite');
    }

    const existing = this.entries.get(key);
    if (existing && !this.isExpired(existing)) {
      this.entries.set(key, { value, expiresAt });
      this.evictionPolicy?.onSet(key);
      return;
    }
    if (existing) this.remove(key);

    if (this.entries.size >= this.maxEntries) {
      this.purgeExpiredAt(now);
    }

    if (this.entries.size >= this.maxEntries) {
      const eviction = this.evictionPolicy?.evict();
      if (!eviction?.evicted || !this.entries.has(eviction.key)) {
        throw new CacheCapacityError(this.maxEntries);
      }

      this.entries.delete(eviction.key);
      this.evictionPolicy?.onDelete(eviction.key);
    }

    this.entries.set(key, { value, expiresAt });
    this.evictionPolicy?.onSet(key);
  }

  delete(key: K): boolean {
    return this.remove(key);
  }

  has(key: K): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    if (this.isExpired(entry)) {
      this.remove(key);
      return false;
    }

    return true;
  }

  clear(): void {
    this.entries.clear();
    this.evictionPolicy?.onClear();
  }

  size(): number {
    this.purgeExpired();
    return this.entries.size;
  }

  purgeExpired(): number {
    const now = this.now();
    this.validateTime(now);
    return this.purgeExpiredAt(now);
  }

  private resolveTtl(ttl?: CacheSetOptions | number | null): number | undefined {
    if (ttl === null) return undefined;
    if (typeof ttl === 'number') {
      this.validateTtl(ttl);
      return ttl;
    }
    if (ttl !== undefined && Object.hasOwn(ttl, 'ttlMs')) {
      if (ttl.ttlMs === null) return undefined;
      if (ttl.ttlMs !== undefined) {
        this.validateTtl(ttl.ttlMs);
        return ttl.ttlMs;
      }
    }
    return this.defaultTtlMs;
  }

  private validateTtl(ttlMs: number): void {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new RangeError('TTL must be a positive finite number');
    }
  }

  private validateTime(now: number): void {
    if (!Number.isFinite(now)) {
      throw new RangeError('Clock must return a finite number');
    }
  }

  private isExpired(entry: CacheEntry<V>): boolean {
    if (entry.expiresAt === undefined) return false;
    const now = this.now();
    this.validateTime(now);
    return now >= entry.expiresAt;
  }

  private purgeExpiredAt(now: number): number {
    let removed = 0;
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt !== undefined && now >= entry.expiresAt) {
        this.remove(key);
        removed += 1;
      }
    }
    return removed;
  }

  private remove(key: K): boolean {
    if (!this.entries.delete(key)) return false;
    this.evictionPolicy?.onDelete(key);
    return true;
  }
}
