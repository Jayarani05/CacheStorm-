import type { EvictionPolicy } from './EvictionPolicy.js';
import type { MetricsCollector } from '../metrics/MetricsCollector.js';

export interface CacheOptions<K> {
  maxEntries: number;
  evictionPolicy?: EvictionPolicy<K>;
  defaultTtlMs?: number;
  now?: () => number;
  metrics?: MetricsCollector;
}

export interface CacheSetOptions {
  ttlMs?: number | null;
}

interface CacheEntry<V> {
  value: V;
  expiresAt?: number;
}

export interface CacheEntryInspection<K, V> {
  key: K;
  value: V;
  expiresAt?: number;
  expired: boolean;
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
  private readonly metrics?: MetricsCollector;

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
    this.metrics = options.metrics;
    this.metrics?.setCacheStateProvider(() => {
      const size = this.inspect().filter((entry) => !entry.expired).length;
      return {
        size,
        capacity: this.maxEntries,
        capacityUtilization: size / this.maxEntries,
      };
    });
    this.validateTime(this.now());
  }

  get(key: K): V | undefined {
    return this.lookup(key).value;
  }

  lookup(key: K): { hit: boolean; value?: V } {
    const entry = this.entries.get(key);
    if (!entry || this.isExpired(entry)) {
      if (entry) this.remove(key, 'expired');
      this.metrics?.recordCacheRead(false);
      return { hit: false };
    }

    this.evictionPolicy?.onGet(key);
    this.metrics?.recordCacheRead(true);
    return { hit: true, value: entry.value };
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
    if (existing) this.remove(key, 'expired');

    if (this.entries.size >= this.maxEntries) {
      this.purgeExpiredAt(now);
    }

    if (this.entries.size >= this.maxEntries) {
      const eviction = this.evictionPolicy?.evict();
      if (!eviction?.evicted || !this.entries.has(eviction.key)) {
        throw new CacheCapacityError(this.maxEntries);
      }

      this.remove(eviction.key, 'eviction');
    }

    this.entries.set(key, { value, expiresAt });
    this.evictionPolicy?.onSet(key);
  }

  delete(key: K): boolean {
    return this.remove(key, 'explicit');
  }

  has(key: K): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    if (this.isExpired(entry)) {
      this.remove(key, 'expired');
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

  inspect(): CacheEntryInspection<K, V>[] {
    const now = this.now();
    this.validateTime(now);
    return Array.from(this.entries, ([key, entry]) => ({
      key,
      value: entry.value,
      expiresAt: entry.expiresAt,
      expired: entry.expiresAt !== undefined && now >= entry.expiresAt,
    }));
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
        this.remove(key, 'expired');
        removed += 1;
      }
    }
    return removed;
  }

  private remove(key: K, reason: 'expired' | 'explicit' | 'eviction'): boolean {
    if (!this.entries.delete(key)) return false;
    this.evictionPolicy?.onDelete(key);
    if (reason === 'expired') this.metrics?.increment('expiredEntries');
    if (reason === 'explicit') this.metrics?.increment('explicitDeletions');
    if (reason === 'eviction') this.metrics?.increment('cacheEvictions');
    return true;
  }
}
