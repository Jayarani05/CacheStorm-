import { Cache, CacheCapacityError } from './Cache.js';
import type { CacheRepository } from '../database/repositories/CacheEntryRepository.js';
import type { MetricsCollector } from '../metrics/MetricsCollector.js';

export class CacheAsideService<V> {
  constructor(
    private readonly cache: Cache<string, V>,
    private readonly repository: CacheRepository<V>,
    private readonly metrics?: MetricsCollector,
  ) {}

  async get(key: string): Promise<V | undefined> {
    const requestStart = this.metrics?.recordRequestStart();
    try {
      const cached = this.cache.lookup(key);
      if (cached.hit) return cached.value;

      this.metrics?.increment('databaseReads');
      let result;
      try {
        result = await this.repository.find(key);
      } catch (error) {
        this.metrics?.increment('databaseFailures');
        throw error;
      }
      if (!result.found) return undefined;

      try {
        this.cache.set(key, result.value);
      } catch (error) {
        if (!(error instanceof CacheCapacityError)) throw error;
      }

      return result.value;
    } finally {
      if (requestStart !== undefined) this.metrics?.recordRequestEnd(requestStart);
    }
  }

  async set(key: string, value: V): Promise<void> {
    const requestStart = this.metrics?.recordRequestStart();
    try {
      this.metrics?.increment('databaseWrites');
      try {
        await this.repository.put(key, value);
      } catch (error) {
        this.metrics?.increment('databaseFailures');
        throw error;
      }
      this.cache.delete(key);
    } finally {
      if (requestStart !== undefined) this.metrics?.recordRequestEnd(requestStart);
    }
  }

  async delete(key: string): Promise<void> {
    const requestStart = this.metrics?.recordRequestStart();
    try {
      this.metrics?.increment('databaseWrites');
      try {
        await this.repository.delete(key);
      } catch (error) {
        this.metrics?.increment('databaseFailures');
        throw error;
      }
      this.cache.delete(key);
    } finally {
      if (requestStart !== undefined) this.metrics?.recordRequestEnd(requestStart);
    }
  }
}
