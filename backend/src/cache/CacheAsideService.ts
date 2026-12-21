import { Cache, CacheCapacityError } from './Cache.js';
import type { CacheRepository } from '../database/repositories/CacheEntryRepository.js';
import type { MetricsCollector } from '../metrics/MetricsCollector.js';
import { SingleFlight } from './SingleFlight.js';
import type { CacheRead } from '../database/repositories/CacheEntryRepository.js';

export interface CacheAsideServiceOptions {
  singleFlight?: boolean;
}

export class CacheAsideService<V> {
  private readonly singleFlight?: SingleFlight<string, CacheRead<V>>;

  constructor(
    private readonly cache: Cache<string, V>,
    private readonly repository: CacheRepository<V>,
    private readonly metrics?: MetricsCollector,
    options: CacheAsideServiceOptions = {},
  ) {
    if (options.singleFlight) this.singleFlight = new SingleFlight();
  }

  async get(key: string): Promise<V | undefined> {
    const requestStart = this.metrics?.recordRequestStart();
    try {
      const cached = this.cache.lookup(key);
      if (cached.hit) return cached.value;

      const load = async (): Promise<CacheRead<V>> => {
        this.metrics?.increment('databaseReads');
        let result: CacheRead<V>;
        try {
          result = await this.repository.find(key);
        } catch (error) {
          this.metrics?.increment('databaseFailures');
          throw error;
        }
        if (result.found) {
          try {
            this.cache.set(key, result.value);
          } catch (error) {
            if (!(error instanceof CacheCapacityError)) throw error;
          }
        }
        return result;
      };
      const result = this.singleFlight
        ? await this.singleFlight.run(key, load, () => this.metrics?.increment('coalescedRequests'))
        : await load();
      return result.found ? result.value : undefined;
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
