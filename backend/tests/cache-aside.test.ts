import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Cache, CacheCapacityError } from '../src/cache/Cache.js';
import { CacheAsideService } from '../src/cache/CacheAsideService.js';
import { MetricsCollector } from '../src/metrics/MetricsCollector.js';
import type {
  CacheRead,
  CacheRepository,
} from '../src/database/repositories/CacheEntryRepository.js';

class FakeRepository<V> implements CacheRepository<V> {
  readonly values = new Map<string, V>();
  reads = 0;
  writes = 0;
  deletes = 0;
  failure?: Error;

  async find(key: string): Promise<CacheRead<V>> {
    this.reads += 1;
    if (this.failure) throw this.failure;
    return this.values.has(key)
      ? { found: true, value: this.values.get(key) as V }
      : { found: false };
  }

  async put(key: string, value: V): Promise<void> {
    this.writes += 1;
    if (this.failure) throw this.failure;
    this.values.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.deletes += 1;
    if (this.failure) throw this.failure;
    this.values.delete(key);
  }
}

test('cache hit returns cached value without querying repository', async () => {
  const repository = new FakeRepository<string>();
  repository.values.set('key', 'database');
  const cache = new Cache<string, string>({ maxEntries: 2 });
  cache.set('key', 'cached');
  const service = new CacheAsideService(cache, repository);

  assert.equal(await service.get('key'), 'cached');
  assert.equal(repository.reads, 0);
});

test('cache miss reads repository and populates cache', async () => {
  const repository = new FakeRepository<string>();
  repository.values.set('key', 'database');
  const cache = new Cache<string, string>({ maxEntries: 2 });
  const service = new CacheAsideService(cache, repository);

  assert.equal(await service.get('key'), 'database');
  assert.equal(cache.get('key'), 'database');
  assert.equal(repository.reads, 1);
});

test('single-flight shares concurrent misses and counts only joined callers as coalesced', async () => {
  const repository = new FakeRepository<string>();
  repository.values.set('shared', 'value');
  let release!: () => void;
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const find = repository.find.bind(repository);
  repository.find = async (key) => {
    markStarted();
    await gate;
    return find(key);
  };
  const metrics = new MetricsCollector();
  const service = new CacheAsideService(
    new Cache<string, string>({ maxEntries: 2, metrics }),
    repository,
    metrics,
    { singleFlight: true },
  );

  const requests = Array.from({ length: 5 }, () => service.get('shared'));
  await started;
  assert.equal(repository.reads, 0);
  release();
  assert.deepEqual(await Promise.all(requests), Array(5).fill('value'));
  assert.equal(repository.reads, 1);
  assert.equal(metrics.snapshot().coalescedRequests, 4);
  assert.equal(metrics.snapshot().databaseReads, 1);
});

test('single-flight shares missing results and clears rejected reads for retry', async () => {
  const repository = new FakeRepository<string>();
  const metrics = new MetricsCollector();
  const service = new CacheAsideService(
    new Cache<string, string>({ maxEntries: 2, metrics }),
    repository,
    metrics,
    { singleFlight: true },
  );
  let release!: () => void;
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let attempts = 0;
  repository.find = async () => {
    attempts += 1;
    if (attempts === 1) {
      markStarted();
      await gate;
      throw new Error('temporary database failure');
    }
    return { found: false };
  };

  const failures = [service.get('retry'), service.get('retry')];
  await started;
  release();
  const rejected = await Promise.allSettled(failures);
  assert.ok(rejected.every((result) => result.status === 'rejected'));
  assert.equal(attempts, 1);
  assert.equal(await service.get('retry'), undefined);
  assert.equal(attempts, 2);
  assert.equal(metrics.snapshot().databaseReads, 2);
});

test('missing records and valid null values are distinguished', async () => {
  const repository = new FakeRepository<string | null>();
  repository.values.set('null-value', null);
  const cache = new Cache<string, string | null>({ maxEntries: 2 });
  const service = new CacheAsideService(cache, repository);

  assert.equal(await service.get('missing'), undefined);
  assert.equal(await service.get('null-value'), null);
  assert.equal(cache.has('null-value'), true);
  assert.equal(repository.reads, 2);
});

test('successful writes update database first then invalidate cache', async () => {
  const repository = new FakeRepository<string>();
  const cache = new Cache<string, string>({ maxEntries: 2 });
  cache.set('key', 'old');
  const service = new CacheAsideService(cache, repository);

  await service.set('key', 'new');
  assert.equal(repository.values.get('key'), 'new');
  assert.equal(cache.has('key'), false);
  assert.equal(repository.writes, 1);
});

test('a read already in flight cannot repopulate stale data after a successful write', async () => {
  const repository = new FakeRepository<string>();
  repository.values.set('key', 'old');
  const cache = new Cache<string, string>({ maxEntries: 2 });
  const service = new CacheAsideService(cache, repository);
  let markStarted!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  repository.find = async () => {
    markStarted();
    await gate;
    return { found: true, value: 'old' };
  };

  const pendingRead = service.get('key');
  await started;
  await service.set('key', 'new');
  release();

  assert.equal(await pendingRead, 'old');
  assert.equal(cache.has('key'), false);
  repository.find = async (key) => repository.values.has(key)
    ? { found: true, value: repository.values.get(key)! }
    : { found: false };
  assert.equal(await service.get('key'), 'new');
  assert.equal(cache.get('key'), 'new');
});

test('successful deletes delete database first then invalidate cache', async () => {
  const repository = new FakeRepository<string>();
  repository.values.set('key', 'old');
  const cache = new Cache<string, string>({ maxEntries: 2 });
  cache.set('key', 'old');
  const service = new CacheAsideService(cache, repository);

  await service.delete('key');
  assert.equal(repository.values.has('key'), false);
  assert.equal(cache.has('key'), false);
  assert.equal(repository.deletes, 1);
});

test('database read failures propagate without populating cache', async () => {
  const repository = new FakeRepository<string>();
  const failure = new Error('database unavailable');
  repository.failure = failure;
  const cache = new Cache<string, string>({ maxEntries: 2 });
  const service = new CacheAsideService(cache, repository);

  await assert.rejects(service.get('key'), failure);
  assert.equal(cache.has('key'), false);
});

test('database write and delete failures propagate without invalidating cache', async () => {
  const repository = new FakeRepository<string>();
  const failure = new Error('database unavailable');
  repository.failure = failure;
  const cache = new Cache<string, string>({ maxEntries: 2 });
  cache.set('key', 'cached');
  const service = new CacheAsideService(cache, repository);

  await assert.rejects(service.set('key', 'new'), failure);
  assert.equal(cache.get('key'), 'cached');
  await assert.rejects(service.delete('key'), failure);
  assert.equal(cache.get('key'), 'cached');
});

test('capacity errors do not hide successful database values or cache failures', async () => {
  const repository = new FakeRepository<string>();
  repository.values.set('requested', 'from-database');
  const cache = new Cache<string, string>({ maxEntries: 1 });
  cache.set('occupied', 'still-cached');
  const service = new CacheAsideService(cache, repository);

  assert.equal(await service.get('requested'), 'from-database');
  assert.equal(cache.get('occupied'), 'still-cached');
  assert.equal(cache.has('requested'), false);
  assert.throws(() => cache.set('another', 'value'), CacheCapacityError);

  const unexpectedCacheFailure = new Error('policy failure');
  const brokenCache = new Cache<string, string>({
    maxEntries: 1,
    evictionPolicy: {
      onGet: () => undefined,
      onSet: () => {
        throw unexpectedCacheFailure;
      },
      onDelete: () => undefined,
      onClear: () => undefined,
      evict: () => ({ evicted: false }),
    },
  });
  const brokenService = new CacheAsideService(brokenCache, repository);
  await assert.rejects(brokenService.get('requested'), unexpectedCacheFailure);
});
