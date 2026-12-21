import { performance } from 'node:perf_hooks';
import { Cache } from '../cache/Cache.js';
import { CacheAsideService } from '../cache/CacheAsideService.js';
import type { CacheRead, CacheRepository } from '../database/repositories/CacheEntryRepository.js';
import { MetricsCollector } from '../metrics/MetricsCollector.js';

export type StampedeScenario = 'cold-cache' | 'expired-entry';

export interface StampedeConfig {
  scenario: StampedeScenario;
  requestCount: number;
  concurrency: number;
  databaseDelayMs: number;
  cacheTtlMs: number;
}

export interface StampedeResult {
  totalRequests: number;
  cacheHits: number;
  cacheMisses: number;
  databaseReadAttempts: number;
  coalescedRequests: number;
  databaseReadAmplification: number;
  requestLatency: {
    sampleCount: number;
    averageMs: number;
    minimumMs: number;
    maximumMs: number;
    p95Ms: number;
    p99Ms: number;
  };
  executionDurationMs: number;
}

export interface StampedeComparisonResult {
  withoutSingleFlight: StampedeResult;
  withSingleFlight: StampedeResult;
  databaseReadsReduced: number;
  databaseReadReductionRatio: number;
}

export interface StampedeSimulatorOptions<V> {
  value: V;
  delay?: (delayMs: number) => Promise<void>;
  now?: () => number;
}

export const MAX_STAMPEDE_REQUESTS = 1_000;
export const MAX_STAMPEDE_CONCURRENCY = 256;
export const MAX_DATABASE_DELAY_MS = 60_000;
export const MAX_CACHE_TTL_MS = 86_400_000;

export const validateStampedeConfig = (config: StampedeConfig): void => {
  if (config.scenario !== 'cold-cache' && config.scenario !== 'expired-entry') {
    throw new RangeError('scenario must be cold-cache or expired-entry');
  }
  if (!Number.isSafeInteger(config.requestCount) ||
      config.requestCount < 1 || config.requestCount > MAX_STAMPEDE_REQUESTS) {
    throw new RangeError(`requestCount must be between 1 and ${MAX_STAMPEDE_REQUESTS}`);
  }
  if (!Number.isSafeInteger(config.concurrency) ||
      config.concurrency < 1 || config.concurrency > MAX_STAMPEDE_CONCURRENCY) {
    throw new RangeError(`concurrency must be between 1 and ${MAX_STAMPEDE_CONCURRENCY}`);
  }
  if (!Number.isFinite(config.databaseDelayMs) ||
      config.databaseDelayMs < 0 || config.databaseDelayMs > MAX_DATABASE_DELAY_MS) {
    throw new RangeError(`databaseDelayMs must be between 0 and ${MAX_DATABASE_DELAY_MS}`);
  }
  if (!Number.isFinite(config.cacheTtlMs) ||
      config.cacheTtlMs <= 0 || config.cacheTtlMs > MAX_CACHE_TTL_MS) {
    throw new RangeError(`cacheTtlMs must be greater than 0 and at most ${MAX_CACHE_TTL_MS}`);
  }
};

class DelayedRepository<V> implements CacheRepository<V> {
  readAttempts = 0;

  constructor(
    private readonly value: V,
    private readonly delay: (delayMs: number) => Promise<void>,
    private readonly delayMs: number,
  ) {}

  async find(_key: string): Promise<CacheRead<V>> {
    this.readAttempts += 1;
    await this.delay(this.delayMs);
    return { found: true, value: this.value };
  }

  async put(): Promise<void> {
    throw new Error('Stampede simulator repository is read-only');
  }

  async delete(): Promise<void> {
    throw new Error('Stampede simulator repository is read-only');
  }
}

const wait = (delayMs: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, delayMs));

export class StampedeSimulator<V> {
  constructor(private readonly options: StampedeSimulatorOptions<V>) {}

  async run(config: StampedeConfig, options: { singleFlight?: boolean } = {}): Promise<StampedeResult> {
    validateStampedeConfig(config);

    let cacheTime = 0;
    const metrics = new MetricsCollector();
    const cache = new Cache<string, V>({
      maxEntries: 1,
      defaultTtlMs: config.cacheTtlMs,
      now: () => cacheTime,
      metrics,
    });
    const repository = new DelayedRepository(
      this.options.value,
      this.options.delay ?? wait,
      config.databaseDelayMs,
    );
    const service = new CacheAsideService(cache, repository, metrics, {
      singleFlight: options.singleFlight,
    });

    if (config.scenario === 'expired-entry') {
      cache.set('stampede-key', this.options.value);
      cacheTime = config.cacheTtlMs;
    }

    const now = this.options.now ?? (() => performance.now());
    const start = now();
    if (!Number.isFinite(start)) throw new RangeError('Simulator clock must be finite');

    let nextRequestIndex = 0;
    const worker = async (): Promise<void> => {
      while (true) {
        const index = nextRequestIndex;
        nextRequestIndex += 1;
        if (index >= config.requestCount) return;
        await service.get('stampede-key');
      }
    };

    const workerCount = Math.min(config.concurrency, config.requestCount);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    const end = now();
    if (!Number.isFinite(end) || end < start) {
      throw new RangeError('Simulator clock must be finite and monotonic');
    }

    const snapshot = metrics.snapshot();
    return {
      totalRequests: config.requestCount,
      cacheHits: snapshot.cacheHits,
      cacheMisses: snapshot.cacheMisses,
      databaseReadAttempts: repository.readAttempts,
      coalescedRequests: snapshot.coalescedRequests,
      databaseReadAmplification:
        config.requestCount === 0 ? 0 : repository.readAttempts / config.requestCount,
      requestLatency: snapshot.latency,
      executionDurationMs: end - start,
    };
  }

  async compare(config: StampedeConfig): Promise<StampedeComparisonResult> {
    const withoutSingleFlight = await this.run(config);
    const withSingleFlight = await this.run(config, { singleFlight: true });
    const databaseReadsReduced =
      withoutSingleFlight.databaseReadAttempts - withSingleFlight.databaseReadAttempts;
    return {
      withoutSingleFlight,
      withSingleFlight,
      databaseReadsReduced,
      databaseReadReductionRatio:
        withoutSingleFlight.databaseReadAttempts === 0
          ? 0
          : databaseReadsReduced / withoutSingleFlight.databaseReadAttempts,
    };
  }
}
