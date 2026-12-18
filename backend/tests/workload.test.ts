import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CacheRead, CacheRepository } from '../src/database/repositories/CacheEntryRepository.js';
import { MetricsCollector } from '../src/metrics/MetricsCollector.js';
import {
  generateWorkloadKeys,
  type WorkloadConfig,
} from '../src/workload/WorkloadGenerator.js';
import { WorkloadRunner } from '../src/workload/WorkloadRunner.js';
import { createWorkloadExperiment } from '../src/workload/createWorkloadExperiment.js';

class Repository implements CacheRepository<string> {
  reads = 0;
  async find(key: string): Promise<CacheRead<string>> {
    this.reads += 1;
    return { found: true, value: key };
  }
  async put(): Promise<void> {}
  async delete(): Promise<void> {}
}

const config = (overrides: Partial<WorkloadConfig> = {}): WorkloadConfig => ({
  requestCount: 20,
  keySpaceSize: 10,
  concurrency: 3,
  seed: 42,
  distribution: 'uniform',
  ...overrides,
});

test('sequential workload cycles through key space in order', () => {
  assert.deepEqual(
    generateWorkloadKeys(config({ requestCount: 7, keySpaceSize: 3, distribution: 'sequential' })),
    ['key:0', 'key:1', 'key:2', 'key:0', 'key:1', 'key:2', 'key:0'],
  );
});

test('seeded uniform and hot-key workloads are reproducible and distributed', () => {
  const uniform = config({ requestCount: 100, distribution: 'uniform' });
  assert.deepEqual(generateWorkloadKeys(uniform), generateWorkloadKeys(uniform));
  assert.ok(new Set(generateWorkloadKeys(uniform)).size > 1);
  assert.ok(generateWorkloadKeys(uniform).every((key) => Number(key.slice(4)) < uniform.keySpaceSize));

  const hot = config({
    requestCount: 1_000,
    keySpaceSize: 100,
    distribution: 'hot-key',
    hotKeyCount: 2,
    hotKeyRequestRatio: 0.8,
  });
  const keys = generateWorkloadKeys(hot);
  const hotRequests = keys.filter((key) => Number(key.slice(4)) < 2).length;
  assert.ok(hotRequests > 750 && hotRequests < 850);
  assert.ok(new Set(keys).size < 100);
});

test('invalid configurations are rejected before workload allocation', () => {
  assert.throws(() => generateWorkloadKeys(config({ requestCount: 0 })), RangeError);
  assert.throws(() => generateWorkloadKeys(config({ keySpaceSize: 100_001 })), RangeError);
  assert.throws(() => generateWorkloadKeys(config({ concurrency: 257 })), RangeError);
  assert.throws(() => generateWorkloadKeys(config({ seed: -1 })), RangeError);
  assert.throws(() => generateWorkloadKeys(config({
    distribution: 'hot-key',
    hotKeyCount: 0,
  })), RangeError);
});

test('runner uses a bounded worker pool and reports successes, failures and throughput', async () => {
  let active = 0;
  let maximumActive = 0;
  const service = {
    async get(key: string): Promise<string> {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise<void>((resolve) => setImmediate(resolve));
      active -= 1;
      if (key === 'key:0') throw new Error('injected request failure');
      return key;
    },
  };
  const metrics = new MetricsCollector();
  let clock = 0;
  const runner = new WorkloadRunner(service, metrics, { now: () => clock++ * 10 });
  const result = await runner.run(config({
    requestCount: 12,
    keySpaceSize: 3,
    concurrency: 2,
    distribution: 'sequential',
  }));

  assert.equal(maximumActive, 2);
  assert.equal(result.successfulRequests, 8);
  assert.equal(result.failedRequests, 4);
  assert.equal(result.durationMs, 10);
  assert.equal(result.throughputRequestsPerSecond, 1_200);
  assert.equal(result.metrics.requestCount, 0);
});

test('each experiment receives fresh cache state and metrics', async () => {
  const repository = new Repository();
  const options = { repository, cacheCapacity: 10, evictionPolicy: 'lru' as const };
  const first = createWorkloadExperiment(options);
  const second = createWorkloadExperiment(options);
  assert.notEqual(first.cache, second.cache);
  assert.notEqual(first.metrics, second.metrics);

  const workload = config({ requestCount: 4, keySpaceSize: 1, concurrency: 1, distribution: 'sequential' });
  const firstResult = await first.runner.run(workload);
  const secondResult = await second.runner.run(workload);
  assert.equal(firstResult.successfulRequests, 4);
  assert.equal(secondResult.successfulRequests, 4);
  assert.equal(firstResult.metrics.databaseReads, 1);
  assert.equal(secondResult.metrics.databaseReads, 1);
  assert.equal(firstResult.metrics.cacheHits, 3);
  assert.equal(secondResult.metrics.cacheHits, 3);
  assert.equal(repository.reads, 2);
  assert.equal(firstResult.metrics.requestCount, 4);
});
