import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Cache } from '../src/cache/Cache.js';
import { LfuEvictionPolicy } from '../src/cache/LfuEvictionPolicy.js';

test('LFU evicts the entry with the lowest access frequency', () => {
  const cache = new Cache<string, number>({
    maxEntries: 3,
    evictionPolicy: new LfuEvictionPolicy(),
  });

  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('c', 3);
  cache.get('a');
  cache.get('a');
  cache.get('b');
  cache.set('d', 4);

  assert.equal(cache.has('c'), false);
  assert.equal(cache.has('a'), true);
  assert.equal(cache.has('b'), true);
  assert.equal(cache.get('d'), 4);
});

test('LFU breaks frequency ties by least recent access', () => {
  const cache = new Cache<string, number>({
    maxEntries: 3,
    evictionPolicy: new LfuEvictionPolicy(),
  });

  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('c', 3);
  cache.get('a');
  cache.get('a');
  cache.get('b');
  cache.get('c');
  cache.set('d', 4);

  assert.equal(cache.has('a'), true);
  assert.equal(cache.has('b'), false);
  assert.equal(cache.has('c'), true);
});

test('LFU existing-key updates count as access and replace the value', () => {
  const cache = new Cache<string, number>({
    maxEntries: 2,
    evictionPolicy: new LfuEvictionPolicy(),
  });

  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('a', 10);
  cache.set('c', 3);

  assert.equal(cache.has('a'), true);
  assert.equal(cache.get('a'), 10);
  assert.equal(cache.has('b'), false);
});

test('LFU deletion and clear keep frequency buckets synchronized', () => {
  const policy = new LfuEvictionPolicy<string>();
  const cache = new Cache<string, number>({ maxEntries: 2, evictionPolicy: policy });

  cache.set('a', 1);
  cache.set('b', 2);
  cache.get('a');
  assert.equal(cache.delete('b'), true);
  cache.set('c', 3);
  assert.equal(cache.has('a'), true);
  assert.equal(cache.has('c'), true);

  cache.clear();
  assert.deepEqual(policy.evict(), { evicted: false });
  cache.set('d', 4);
  assert.deepEqual(policy.evict(), { evicted: true, key: 'd' });
});

test('LFU evicts undefined keys correctly', () => {
  const cache = new Cache<string | undefined, number>({
    maxEntries: 1,
    evictionPolicy: new LfuEvictionPolicy(),
  });

  cache.set(undefined, 1);
  cache.set('next', 2);

  assert.equal(cache.has(undefined), false);
  assert.equal(cache.get('next'), 2);
});
