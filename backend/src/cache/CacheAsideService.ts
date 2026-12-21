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
  private readonly keyActivity = new Map<string, { generation: number; active: number }>();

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
    const activity = this.beginKeyActivity(key);
    const readGeneration = activity.generation;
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
        if (result.found && activity.generation === readGeneration) {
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
      this.endKeyActivity(key, activity);
      if (requestStart !== undefined) this.metrics?.recordRequestEnd(requestStart);
    }
  }

  async set(key: string, value: V): Promise<void> {
    const requestStart = this.metrics?.recordRequestStart();
    const activity = this.beginKeyActivity(key);
    try {
      this.metrics?.increment('databaseWrites');
      try {
        await this.repository.put(key, value);
      } catch (error) {
        this.metrics?.increment('databaseFailures');
        throw error;
      }
      activity.generation += 1;
      this.cache.delete(key);
    } finally {
      this.endKeyActivity(key, activity);
      if (requestStart !== undefined) this.metrics?.recordRequestEnd(requestStart);
    }
  }

  async delete(key: string): Promise<void> {
    const requestStart = this.metrics?.recordRequestStart();
    const activity = this.beginKeyActivity(key);
    try {
      this.metrics?.increment('databaseWrites');
      try {
        await this.repository.delete(key);
      } catch (error) {
        this.metrics?.increment('databaseFailures');
        throw error;
      }
      activity.generation += 1;
      this.cache.delete(key);
    } finally {
      this.endKeyActivity(key, activity);
      if (requestStart !== undefined) this.metrics?.recordRequestEnd(requestStart);
    }
  }

  private beginKeyActivity(key: string): { generation: number; active: number } {
    let activity = this.keyActivity.get(key);
    if (!activity) {
      activity = { generation: 0, active: 0 };
      this.keyActivity.set(key, activity);
    }
    activity.active += 1;
    return activity;
  }

  private endKeyActivity(key: string, activity: { generation: number; active: number }): void {
    activity.active -= 1;
    if (activity.active === 0 && this.keyActivity.get(key) === activity) this.keyActivity.delete(key);
  }
}
