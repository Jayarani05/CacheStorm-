import assert from 'node:assert/strict';
import { Router } from 'express';
import { test } from 'node:test';
import request from 'supertest';
import { CacheExplorerService } from '../src/cache/CacheExplorerService.js';
import { createCacheExplorerRouter } from '../src/cache/cacheExplorerRoutes.js';
import { createApp } from '../src/app.js';

test('inspection exposes expiry without changing reads or eviction order', () => {
  let now = 100;
  const service = new CacheExplorerService(() => now, () => 'session-a');
  const created = service.create({ capacity: 2, policy: 'lru', ttlMs: 10 });
  service.operate(created.id, { type: 'set', key: 'first', value: 1 });
  service.operate(created.id, { type: 'set', key: 'second', value: 2 });
  service.inspect(created.id);
  service.operate(created.id, { type: 'get', key: 'first' });
  service.operate(created.id, { type: 'set', key: 'third', value: 3 });
  assert.deepEqual(service.inspect(created.id).entries.map(({ key }) => key), ['first', 'third']);

  now = 110;
  const expiredSnapshot = service.inspect(created.id);
  assert.ok(expiredSnapshot.entries.every(({ expired }) => expired));
  assert.equal(expiredSnapshot.metrics.expiredEntries, 0);
  assert.equal(expiredSnapshot.metrics.cacheReadRequests, 1);
});

test('cache sessions validate configuration, operations and bounded values', () => {
  const service = new CacheExplorerService(() => 0, () => 'session-a');
  assert.throws(() => service.create({ capacity: 501, policy: 'lru' }), /capacity/);
  assert.throws(() => service.create({ capacity: 2, policy: 'none' as never }), /policy/);
  const session = service.create({ capacity: 2, policy: 'lfu' });
  assert.throws(() => service.operate(session.id, { type: 'get', key: '' }), /key/);
  assert.throws(() => service.operate(session.id, { type: 'set', key: 'large', value: 'x'.repeat(9000) }), /bytes/);
  assert.throws(() => service.operate(session.id, { type: 'set', key: 'empty' }), /JSON serializable/);
});

test('GET misses, DELETE and CLEAR return actual results and update metrics', () => {
  const service = new CacheExplorerService(() => 100, () => 'operations');
  const { id } = service.create({ capacity: 2, policy: 'lfu' });
  assert.deepEqual(service.operate(id, { type: 'get', key: 'missing' }).operation, {
    type: 'get',
    key: 'missing',
    hit: false,
  });
  service.operate(id, { type: 'set', key: 'a', value: 1 });
  assert.equal(service.operate(id, { type: 'delete', key: 'a' }).operation.deleted, true);
  service.operate(id, { type: 'set', key: 'b', value: 2 });
  assert.equal(service.operate(id, { type: 'clear' }).operation.cleared, true);
  const snapshot = service.inspect(id);
  assert.equal(snapshot.entries.length, 0);
  assert.equal(snapshot.metrics.cacheMisses, 1);
  assert.equal(snapshot.metrics.explicitDeletions, 1);
});

test('sessions are isolated, expire after inactivity and enforce active capacity', () => {
  let now = 0;
  let nextId = 0;
  const service = new CacheExplorerService(() => now, () => `session-${++nextId}`);
  const first = service.create({ capacity: 1, policy: 'lru' });
  const second = service.create({ capacity: 1, policy: 'lfu' });
  service.operate(first.id, { type: 'set', key: 'key', value: 'first' });
  assert.deepEqual(service.inspect(second.id).entries, []);

  now = 30 * 60 * 1000;
  assert.throws(() => service.inspect(first.id), /not found/);
  assert.throws(() => service.inspect(second.id), /not found/);

  const capacityService = new CacheExplorerService(() => 0, () => `capacity-${nextId++}`);
  for (let index = 0; index < 100; index += 1) {
    capacityService.create({ capacity: 1, policy: 'lru' });
  }
  assert.throws(() => capacityService.create({ capacity: 1, policy: 'lru' }), /Maximum active cache sessions/);

  const aggregateService = new CacheExplorerService(() => 0, () => `aggregate-${nextId++}`);
  for (let index = 0; index < 10; index += 1) {
    aggregateService.create({ capacity: 500, policy: 'lru' });
  }
  assert.throws(() => aggregateService.create({ capacity: 1, policy: 'lru' }), /Maximum total cache session capacity/);
});

test('cache explorer API supports session creation, operations, inspection and disposal', async () => {
  const service = new CacheExplorerService(() => 100, () => 'api-session');
  const app = createApp(() => false, Router(), createCacheExplorerRouter(service));
  const created = await request(app)
    .post('/api/cache-sessions')
    .send({ capacity: 2, policy: 'lru', ttlMs: 30000 });
  assert.equal(created.status, 201);
  const id = created.body.session.id as string;

  const set = await request(app).post(`/api/cache-sessions/${id}/operations`)
    .send({ type: 'set', key: 'hello', value: { ok: true } });
  assert.equal(set.status, 200);
  const read = await request(app).post(`/api/cache-sessions/${id}/operations`)
    .send({ type: 'get', key: 'hello' });
  assert.equal(read.body.operation.hit, true);
  assert.deepEqual(read.body.operation.value, { ok: true });

  const invalid = await request(app).post(`/api/cache-sessions/${id}/operations`)
    .send({ type: 'set', key: 'bad', value: 'x'.repeat(9000) });
  assert.equal(invalid.status, 400);
  const removed = await request(app).delete(`/api/cache-sessions/${id}`);
  assert.equal(removed.status, 204);
  const missing = await request(app).get(`/api/cache-sessions/${id}`);
  assert.equal(missing.status, 404);
});
