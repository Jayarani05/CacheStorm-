import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Cache } from '../src/cache/Cache.js';
import { CacheAsideService } from '../src/cache/CacheAsideService.js';
import { LruEvictionPolicy } from '../src/cache/LruEvictionPolicy.js';
import { MetricsCollector } from '../src/metrics/MetricsCollector.js';
import type {
  CacheRead,
  CacheRepository,
} from '../src/database/repositories/CacheEntryRepository.js';

class Repository implements CacheRepository<string> {
  readonly values = new Map<string, string>();
  failure?: Error;

  async find(key: string): Promise<CacheRead<string>> {
    if (this.failure) throw this.failure;
    return this.values.has(key)
      ? { found: true, value: this.values.get(key)! }
      : { found: false };
  }

  async put(key: string, value: string): Promise<void> {
    if (this.failure) throw this.failure;
    this.values.set(key, value);
  }

  async delete(key: string): Promise<void> {
    if (this.failure) throw this.failure;
    this.values.delete(key);
  }
}

test('empty metrics snapshot has zero counters, ratios, latency and cache utilization', () => {
  const metrics = new MetricsCollector();
  assert.deepEqual(metrics.snapshot(), {
    cacheReadRequests: 0,
    cacheHits: 0,
    cacheMisses: 0,
    hitRatio: 0,
    missRatio: 0,
    cacheEvictions: 0,
    expiredEntries: 0,
    explicitDeletions: 0,
    databaseReads: 0,
    databaseWrites: 0,
    databaseFailures: 0,
    coalescedRequests: 0,
    requestCount: 0,
    latency: {
      sampleCount: 0,
      averageMs: 0,
      minimumMs: 0,
      maximumMs: 0,
      p95Ms: 0,
      p99Ms: 0,
    },
    cache: { size: 0, capacity: 0, capacityUtilization: 0 },
  });
});

test('cache reads, evictions, expiration and explicit deletion are distinct', () => {
  let time = 0;
  const metrics = new MetricsCollector();
  const cache = new Cache<string, string>({
    maxEntries: 2,
    defaultTtlMs: 10,
    now: () => time,
    evictionPolicy: new LruEvictionPolicy(),
    metrics,
  });

  cache.set('expired', 'value');
  cache.set('evicted', 'value', null);
  assert.equal(cache.get('missing'), undefined);
  assert.equal(cache.get('evicted'), 'value');
  cache.set('third', 'value', null);
  assert.equal(cache.has('expired'), false);
  time = 10;
  cache.set('will-expire', 'value');
  assert.equal(cache.delete('third'), true);
  assert.equal(cache.delete('absent'), false);
  time = 20;
  assert.equal(cache.get('will-expire'), undefined);

  const snapshot = metrics.snapshot();
  assert.equal(snapshot.cacheReadRequests, 3);
  assert.equal(snapshot.cacheHits, 1);
  assert.equal(snapshot.cacheMisses, 2);
  assert.equal(snapshot.hitRatio, 1 / 3);
  assert.equal(snapshot.missRatio, 2 / 3);
  assert.equal(snapshot.cacheEvictions, 2);
  assert.equal(snapshot.expiredEntries, 1);
  assert.equal(snapshot.explicitDeletions, 1);
  assert.equal(snapshot.cache.size, 0);
  assert.equal(snapshot.cache.capacityUtilization, 0);
});

test('cache-aside counts public reads once and records DB fallback and writes', async () => {
  const times = [0, 4, 4, 6, 6, 9];
  const metrics = new MetricsCollector({ now: () => times.shift() ?? 9 });
  const cache = new Cache<string, string>({
    maxEntries: 2,
    metrics,
  });
  const repository = new Repository();
  repository.values.set('db', 'value');
  const service = new CacheAsideService(cache, repository, metrics);

  assert.equal(await service.get('db'), 'value');
  assert.equal(await service.get('db'), 'value');
  await service.set('next', 'written');

  const snapshot = metrics.snapshot();
  assert.equal(snapshot.cacheReadRequests, 2);
  assert.equal(snapshot.cacheHits, 1);
  assert.equal(snapshot.cacheMisses, 1);
  assert.equal(snapshot.databaseReads, 1);
  assert.equal(snapshot.databaseWrites, 1);
  assert.equal(snapshot.requestCount, 3);
  assert.deepEqual(snapshot.latency, {
    sampleCount: 3,
    averageMs: 3,
    minimumMs: 2,
    maximumMs: 4,
    p95Ms: 4,
    p99Ms: 4,
  });
  assert.equal(snapshot.cache.size, 1);
  assert.equal(snapshot.cache.capacityUtilization, 0.5);
});

test('database failures increment failure counts and still record request latency', async () => {
  const times = [10, 15, 15, 17];
  const metrics = new MetricsCollector({ now: () => times.shift() ?? 17 });
  const repository = new Repository();
  repository.failure = new Error('database unavailable');
  const service = new CacheAsideService(
    new Cache<string, string>({ maxEntries: 1, metrics }),
    repository,
    metrics,
  );

  await assert.rejects(service.get('read'), /database unavailable/);
  await assert.rejects(service.set('write', 'value'), /database unavailable/);

  const snapshot = metrics.snapshot();
  assert.equal(snapshot.databaseReads, 1);
  assert.equal(snapshot.databaseWrites, 1);
  assert.equal(snapshot.databaseFailures, 2);
  assert.equal(snapshot.requestCount, 2);
  assert.equal(snapshot.latency.averageMs, 3.5);
  assert.equal(snapshot.latency.p95Ms, 5);
});

test('latency samples are bounded and use nearest-rank percentiles', () => {
  const times = [0, 1, 1, 3, 3, 6, 6, 10, 10, 110];
  const metrics = new MetricsCollector({
    maxLatencySamples: 4,
    now: () => times.shift() ?? 110,
  });

  for (let index = 0; index < 5; index += 1) {
    const start = metrics.recordRequestStart();
    metrics.recordRequestEnd(start);
  }

  const snapshot = metrics.snapshot();
  assert.equal(snapshot.requestCount, 5);
  assert.deepEqual(snapshot.latency, {
    sampleCount: 4,
    averageMs: 27.25,
    minimumMs: 2,
    maximumMs: 100,
    p95Ms: 100,
    p99Ms: 100,
  });
});

test('reset clears counters and latency samples but preserves cache contents', () => {
  const times = [0, 7];
  const metrics = new MetricsCollector({ now: () => times.shift() ?? 7 });
  const cache = new Cache<string, string>({ maxEntries: 3, metrics });
  cache.set('key', 'value');
  cache.get('key');
  const start = metrics.recordRequestStart();
  metrics.recordRequestEnd(start);

  metrics.reset();
  const snapshot = metrics.snapshot();
  assert.equal(snapshot.cacheReadRequests, 0);
  assert.equal(snapshot.cacheHits, 0);
  assert.equal(snapshot.requestCount, 0);
  assert.equal(snapshot.latency.sampleCount, 0);
  assert.equal(snapshot.cache.size, 1);
  assert.equal(snapshot.cache.capacityUtilization, 1 / 3);
});

test('metrics reject invalid sample capacities and backwards clocks', () => {
  assert.throws(() => new MetricsCollector({ maxLatencySamples: 0 }), RangeError);

  const times = [5, 4];
  const metrics = new MetricsCollector({ now: () => times.shift() ?? 4 });
  const start = metrics.recordRequestStart();
  assert.throws(() => metrics.recordRequestEnd(start), RangeError);
});
