import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Cache, CacheCapacityError } from '../src/cache/Cache.js';
import { LfuEvictionPolicy } from '../src/cache/LfuEvictionPolicy.js';
import { LruEvictionPolicy } from '../src/cache/LruEvictionPolicy.js';

const createClock = () => {
  let time = 0;
  return {
    now: () => time,
    set: (value: number) => {
      time = value;
    },
    advance: (milliseconds: number) => {
      time += milliseconds;
    },
  };
};

test('TTL expires at its exact deadline and lazy get removes policy metadata', () => {
  const clock = createClock();
  const policy = new LruEvictionPolicy<string>();
  const cache = new Cache<string, string>({
    maxEntries: 2,
    evictionPolicy: policy,
    now: clock.now,
  });

  cache.set('expires', 'value', 10);
  clock.set(9);
  assert.equal(cache.get('expires'), 'value');
  clock.set(10);
  assert.equal(cache.get('expires'), undefined);
  assert.equal(cache.has('expires'), false);
  assert.deepEqual(policy.evict(), { evicted: false });
});

test('default TTL applies to inserts and resets on updates', () => {
  const clock = createClock();
  const cache = new Cache<string, number>({
    maxEntries: 2,
    defaultTtlMs: 10,
    now: clock.now,
  });

  cache.set('key', 1);
  clock.advance(8);
  cache.set('key', 2);
  clock.advance(9);
  assert.equal(cache.get('key'), 2);
  clock.advance(1);
  assert.equal(cache.get('key'), undefined);
});

test('per-entry TTL overrides defaults and null opts out of expiration', () => {
  const clock = createClock();
  const cache = new Cache<string, number>({
    maxEntries: 3,
    defaultTtlMs: 5,
    now: clock.now,
  });

  cache.set('override', 1, 10);
  cache.set('never', 2, null);
  cache.set('never-option', 3, { ttlMs: null });
  clock.advance(6);

  assert.equal(cache.get('override'), 1);
  assert.equal(cache.get('never'), 2);
  assert.equal(cache.get('never-option'), 3);
});

test('undefined per-entry TTL uses the default and omitted default does not expire', () => {
  const clock = createClock();
  const defaulted = new Cache<string, number>({
    maxEntries: 2,
    defaultTtlMs: 5,
    now: clock.now,
  });
  const persistent = new Cache<string, number>({ maxEntries: 1, now: clock.now });

  defaulted.set('key', 1, {});
  persistent.set('key', 2);
  clock.advance(5);

  assert.equal(defaulted.get('key'), undefined);
  assert.equal(persistent.get('key'), 2);
});

test('invalid default, entry TTL and clock values are rejected', () => {
  for (const ttl of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => new Cache<string, number>({ maxEntries: 1, defaultTtlMs: ttl }),
      RangeError,
    );
    const cache = new Cache<string, number>({ maxEntries: 1 });
    assert.throws(() => cache.set('key', 1, ttl), RangeError);
  }

  assert.throws(
    () => new Cache<string, number>({ maxEntries: 1, now: () => Number.NaN }),
    RangeError,
  );
  assert.throws(
    () => new Cache<string, number>({ maxEntries: 1, now: () => Infinity }),
    RangeError,
  );
});

test('purgeExpired removes all expired entries and returns the count', () => {
  const clock = createClock();
  const cache = new Cache<string, number>({ maxEntries: 4, now: clock.now });

  cache.set('one', 1, 5);
  cache.set('two', 2, 10);
  cache.set('three', 3, null);
  clock.advance(5);

  assert.equal(cache.purgeExpired(), 1);
  assert.equal(cache.size(), 2);
  assert.equal(cache.purgeExpired(), 0);
});

test('size lazily purges expired entries', () => {
  const clock = createClock();
  const cache = new Cache<string, number>({ maxEntries: 2, now: clock.now });

  cache.set('expired', 1, 1);
  cache.set('live', 2, null);
  clock.advance(1);

  assert.equal(cache.size(), 1);
  assert.equal(cache.has('expired'), false);
});

test('set reclaims expired capacity before evicting live LRU entries', () => {
  const clock = createClock();
  const policy = new LruEvictionPolicy<string>();
  const cache = new Cache<string, number>({
    maxEntries: 2,
    evictionPolicy: policy,
    now: clock.now,
  });

  cache.set('expired', 1, 5);
  cache.set('live', 2, null);
  clock.advance(5);
  cache.set('new', 3);

  assert.equal(cache.has('expired'), false);
  assert.equal(cache.has('live'), true);
  assert.equal(cache.has('new'), true);
});

test('updating an expired key treats it as a new entry', () => {
  const clock = createClock();
  const policy = new LruEvictionPolicy<string>();
  const cache = new Cache<string, number>({
    maxEntries: 2,
    evictionPolicy: policy,
    now: clock.now,
  });

  cache.set('expired', 1, 5);
  cache.set('live', 2, null);
  clock.advance(5);
  cache.set('expired', 3, null);

  assert.equal(cache.get('expired'), 3);
  assert.equal(cache.has('live'), true);
  assert.deepEqual(policy.evict(), { evicted: true, key: 'live' });
});

test('expired metadata is removed from LFU so only live entries can be evicted', () => {
  const clock = createClock();
  const policy = new LfuEvictionPolicy<string>();
  const cache = new Cache<string, number>({
    maxEntries: 2,
    evictionPolicy: policy,
    now: clock.now,
  });

  cache.set('expired', 1, 1);
  cache.set('live', 2, null);
  clock.advance(1);
  assert.equal(cache.get('expired'), undefined);
  assert.deepEqual(policy.evict(), { evicted: true, key: 'live' });
});

test('when all entries expire, insertion recovers full capacity without eviction', () => {
  const clock = createClock();
  const policy = new LfuEvictionPolicy<string>();
  const cache = new Cache<string, number>({
    maxEntries: 2,
    evictionPolicy: policy,
    now: clock.now,
  });

  cache.set('one', 1, 5);
  cache.set('two', 2, 5);
  clock.advance(5);

  assert.equal(cache.purgeExpired(), 2);
  cache.set('three', 3);
  assert.equal(cache.size(), 1);
  assert.deepEqual(policy.evict(), { evicted: true, key: 'three' });
});

test('capacity still evicts a live entry when no entries have expired', () => {
  const clock = createClock();
  const cache = new Cache<string, number>({
    maxEntries: 1,
    evictionPolicy: new LruEvictionPolicy(),
    now: clock.now,
  });

  cache.set('live', 1, 10);
  cache.set('next', 2);

  assert.equal(cache.has('live'), false);
  assert.equal(cache.get('next'), 2);
});

test('a TTL whose computed deadline overflows is rejected', () => {
  const cache = new Cache<string, number>({
    maxEntries: 1,
    now: () => Number.MAX_VALUE,
  });

  assert.throws(() => cache.set('key', 1, Number.MAX_VALUE), RangeError);
});

test('capacity rejection leaves the cache unchanged when a policy cannot evict', () => {
  const clock = createClock();
  const policy = {
    onGet: () => undefined,
    onSet: () => undefined,
    onDelete: () => undefined,
    onClear: () => undefined,
    evict: () => ({ evicted: false as const }),
  };
  const cache = new Cache<string, number>({
    maxEntries: 1,
    evictionPolicy: policy,
    now: clock.now,
  });

  cache.set('live', 1, null);
  assert.throws(() => cache.set('rejected', 2), CacheCapacityError);
  assert.equal(cache.get('live'), 1);
  assert.deepEqual(policy.evict(), { evicted: false });
});
