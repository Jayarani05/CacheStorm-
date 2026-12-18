import type { EvictionPolicy } from './EvictionPolicy.js';

export interface CacheOptions<K> {
  maxEntries: number;
  evictionPolicy?: EvictionPolicy<K>;
}

export class CacheCapacityError extends Error {
  constructor(maxEntries: number) {
    super(`Cache capacity of ${maxEntries} entries has been reached`);
    this.name = 'CacheCapacityError';
  }
}

export class Cache<K, V> {
  private readonly entries = new Map<K, V>();
  private readonly maxEntries: number;
  private readonly evictionPolicy?: EvictionPolicy<K>;

  constructor(options: CacheOptions<K>) {
    if (!Number.isSafeInteger(options.maxEntries) || options.maxEntries <= 0) {
      throw new RangeError('maxEntries must be a positive safe integer');
    }

    this.maxEntries = options.maxEntries;
    this.evictionPolicy = options.evictionPolicy;
  }

  get(key: K): V | undefined {
    if (!this.entries.has(key)) {
      return undefined;
    }

    this.evictionPolicy?.onGet(key);
    return this.entries.get(key);
  }

  set(key: K, value: V): void {
    if (this.entries.has(key)) {
      this.entries.set(key, value);
      this.evictionPolicy?.onSet(key);
      return;
    }

    if (this.entries.size >= this.maxEntries) {
      const evictedKey = this.evictionPolicy?.evict();
      if (evictedKey === undefined || !this.entries.has(evictedKey)) {
        throw new CacheCapacityError(this.maxEntries);
      }

      this.entries.delete(evictedKey);
      this.evictionPolicy?.onDelete(evictedKey);
    }

    this.entries.set(key, value);
    this.evictionPolicy?.onSet(key);
  }

  delete(key: K): boolean {
    if (!this.entries.delete(key)) {
      return false;
    }

    this.evictionPolicy?.onDelete(key);
    return true;
  }

  has(key: K): boolean {
    return this.entries.has(key);
  }

  clear(): void {
    this.entries.clear();
    this.evictionPolicy?.onClear();
  }

  size(): number {
    return this.entries.size;
  }
}
