import { Cache } from '../cache/Cache.js';
import { CacheAsideService } from '../cache/CacheAsideService.js';
import type { CacheRepository } from '../database/repositories/CacheEntryRepository.js';
import { LfuEvictionPolicy } from '../cache/LfuEvictionPolicy.js';
import { LruEvictionPolicy } from '../cache/LruEvictionPolicy.js';
import { MetricsCollector } from '../metrics/MetricsCollector.js';
import { WorkloadRunner, type WorkloadRunnerOptions } from './WorkloadRunner.js';

export type WorkloadEvictionPolicy = 'lru' | 'lfu' | 'none';

export interface WorkloadExperimentOptions<V> {
  repository: CacheRepository<V>;
  cacheCapacity: number;
  evictionPolicy?: WorkloadEvictionPolicy;
  defaultTtlMs?: number;
  maxLatencySamples?: number;
  runner?: WorkloadRunnerOptions;
}

export const createWorkloadExperiment = <V>(
  options: WorkloadExperimentOptions<V>,
) => {
  const metrics = new MetricsCollector({
    maxLatencySamples: options.maxLatencySamples,
  });
  const evictionPolicy = options.evictionPolicy === 'lru'
    ? new LruEvictionPolicy<string>()
    : options.evictionPolicy === 'lfu'
      ? new LfuEvictionPolicy<string>()
      : undefined;
  const cache = new Cache<string, V>({
    maxEntries: options.cacheCapacity,
    evictionPolicy,
    defaultTtlMs: options.defaultTtlMs,
    metrics,
  });
  const service = new CacheAsideService(cache, options.repository, metrics);
  const runner = new WorkloadRunner(service, metrics, options.runner);

  return { cache, metrics, service, runner };
};
