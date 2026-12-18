import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Cache } from '../src/cache/Cache.js';
import { LruEvictionPolicy } from '../src/cache/LruEvictionPolicy.js';

test('LRU promotes cache hits and evicts the least recently used entry', () => {
  const cache = new Cache<string, number>({
    maxEntries: 2,
    evictionPolicy: new LruEvictionPolicy(),
  });

  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.get('a'), 1);
  cache.set('c', 3);

  assert.equal(cache.has('a'), true);
  assert.equal(cache.has('b'), false);
  assert.equal(cache.get('c'), 3);
  assert.equal(cache.size(), 2);
});

test('LRU updates promote existing keys without changing size', () => {
  const cache = new Cache<string, number>({
    maxEntries: 2,
    evictionPolicy: new LruEvictionPolicy(),
  });

  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('a', 10);
  cache.set('c', 3);

  assert.equal(cache.has('b'), false);
  assert.equal(cache.get('a'), 10);
  assert.equal(cache.size(), 2);
});

test('LRU handles capacity one and undefined keys', () => {
  const cache = new Cache<string | undefined, number>({
    maxEntries: 1,
    evictionPolicy: new LruEvictionPolicy(),
  });

  cache.set(undefined, 1);
  cache.set('next', 2);

  assert.equal(cache.has(undefined), false);
  assert.equal(cache.get('next'), 2);
  assert.equal(cache.size(), 1);
});

test('LRU deletion and clear keep policy metadata synchronized', () => {
  const policy = new LruEvictionPolicy<string>();
  const cache = new Cache<string, number>({ maxEntries: 2, evictionPolicy: policy });

  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.delete('a'), true);
  cache.set('c', 3);
  assert.equal(cache.has('b'), true);
  assert.equal(cache.has('c'), true);

  cache.clear();
  assert.deepEqual(policy.evict(), { evicted: false });
  cache.set('d', 4);
  assert.deepEqual(policy.evict(), { evicted: true, key: 'd' });
});
