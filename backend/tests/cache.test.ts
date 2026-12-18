import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Cache, CacheCapacityError } from '../src/cache/Cache.js';

test('cache supports set, get, has, delete and size', () => {
  const cache = new Cache<string, number>({ maxEntries: 3 });

  cache.set('one', 1);
  assert.equal(cache.get('one'), 1);
  assert.equal(cache.has('one'), true);
  assert.equal(cache.size(), 1);
  assert.equal(cache.delete('one'), true);
  assert.equal(cache.has('one'), false);
  assert.equal(cache.size(), 0);
  assert.equal(cache.delete('one'), false);
});

test('missing keys return undefined and do not change cache state', () => {
  const cache = new Cache<string, string>({ maxEntries: 2 });

  assert.equal(cache.get('missing'), undefined);
  assert.equal(cache.has('missing'), false);
  assert.equal(cache.size(), 0);
});

test('updating an existing key replaces its value without consuming capacity', () => {
  const cache = new Cache<string, number>({ maxEntries: 1 });

  cache.set('key', 1);
  cache.set('key', 2);

  assert.equal(cache.get('key'), 2);
  assert.equal(cache.size(), 1);
});

test('full cache rejects new keys but accepts a new key after deletion', () => {
  const cache = new Cache<string, number>({ maxEntries: 1 });
  cache.set('first', 1);

  assert.throws(() => cache.set('second', 2), CacheCapacityError);
  assert.equal(cache.size(), 1);
  assert.equal(cache.has('first'), true);

  cache.delete('first');
  cache.set('second', 2);
  assert.equal(cache.get('second'), 2);
});

test('clear removes all entries and allows reuse', () => {
  const cache = new Cache<string, number>({ maxEntries: 2 });
  cache.set('one', 1);
  cache.set('two', 2);

  cache.clear();
  assert.equal(cache.size(), 0);
  assert.equal(cache.has('one'), false);
  cache.set('three', 3);
  assert.equal(cache.get('three'), 3);
});

test('capacity must be a positive safe integer', () => {
  for (const maxEntries of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN]) {
    assert.throws(
      () => new Cache<string, number>({ maxEntries }),
      RangeError,
      `expected capacity ${maxEntries} to be rejected`,
    );
  }
});

test('Map key identity permits distinct object keys with equal contents', () => {
  const cache = new Cache<object, string>({ maxEntries: 2 });
  const firstKey = { id: 1 };
  const secondKey = { id: 1 };

  cache.set(firstKey, 'first');
  cache.set(secondKey, 'second');

  assert.equal(cache.size(), 2);
  assert.equal(cache.get(firstKey), 'first');
  assert.equal(cache.get(secondKey), 'second');
});
