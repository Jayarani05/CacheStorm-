import { Cache, CacheCapacityError } from './Cache.js';
import type { CacheRepository } from '../database/repositories/CacheEntryRepository.js';

export class CacheAsideService<V> {
  constructor(
    private readonly cache: Cache<string, V>,
    private readonly repository: CacheRepository<V>,
  ) {}

  async get(key: string): Promise<V | undefined> {
    const cachedValue = this.cache.get(key);
    if (cachedValue !== undefined) return cachedValue;

    const result = await this.repository.find(key);
    if (!result.found) return undefined;

    try {
      this.cache.set(key, result.value);
    } catch (error) {
      if (!(error instanceof CacheCapacityError)) throw error;
    }

    return result.value;
  }

  async set(key: string, value: V): Promise<void> {
    await this.repository.put(key, value);
    this.cache.delete(key);
  }

  async delete(key: string): Promise<void> {
    await this.repository.delete(key);
    this.cache.delete(key);
  }
}
