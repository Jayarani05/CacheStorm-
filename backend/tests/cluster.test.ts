import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CacheCluster } from '../src/cluster/CacheCluster.js';
import { ConsistentHashRing } from '../src/cluster/ConsistentHashRing.js';
import type { CacheRepository } from '../src/database/repositories/CacheEntryRepository.js';

const numericHash = (value: string): number => {
  const key = /^key-(\d+)$/.exec(value);
  if (key) return Number(key[1]);
  const node = /^node-(\d+)#(\d+)$/.exec(value);
  if (node) return Number(node[1]) * 100 + Number(node[2]) * 10;
  return 0;
};

test('ring routes to the first token at or clockwise after key and wraps around', () => {
  const ring = new ConsistentHashRing({ virtualNodes: 1, hash: numericHash });
  ring.addNode('node-1');
  ring.addNode('node-2');

  assert.equal(ring.locate('key-100'), 'node-1');
  assert.equal(ring.locate('key-199'), 'node-2');
  assert.equal(ring.locate('key-301'), 'node-1');
});

test('hash collisions are resolved in a stable node-id order', () => {
  const ring = new ConsistentHashRing({ virtualNodes: 2, hash: () => 10 });
  ring.addNode('zeta');
  ring.addNode('alpha');
  assert.equal(ring.locate('anything'), 'alpha');
  ring.removeNode('alpha');
  assert.equal(ring.locate('anything'), 'zeta');
});

test('virtual nodes distribute a deterministic key sample across cluster nodes', () => {
  const cluster = new CacheCluster<string>({ virtualNodes: 100 });
  cluster.addNode('node-a');
  cluster.addNode('node-b');
  cluster.addNode('node-c');
  let state = 0x12345678;
  const keys = Array.from({ length: 3_000 }, () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return `distribution-key:${state.toString(16)}`;
  });
  const counts = new Map(cluster.getNodeStats().map((node) => [node.id, 0]));

  for (const key of keys) {
    const owner = cluster.getNodeForKey(key)!;
    counts.set(owner, counts.get(owner)! + 1);
  }

  assert.equal(counts.size, 3);
  assert.ok([...counts.values()].every((count) => count > 0));
  assert.ok([...counts.values()].every((count) => count > 500 && count < 1_500));
});

test('cluster nodes keep independent caches, policies, TTL configuration and metrics', () => {
  const cluster = new CacheCluster<string>({
    virtualNodes: 8,
    defaultCapacity: 3,
    defaultTtlMs: 10,
  });
  cluster.addNode({ id: 'node-a', policy: 'lru' });
  cluster.addNode({ id: 'node-b', policy: 'lfu', capacity: 2, ttlMs: 20 });

  const key = 'customer-session-1';
  const nodeId = cluster.getNodeForKey(key)!;
  cluster.set(key, 'cached');
  assert.equal(cluster.get(key), 'cached');
  const otherNode = cluster.getNodeStats().find((node) => node.id !== nodeId)!;
  assert.equal(otherNode.keyCount, 0);

  const owning = cluster.getNodeStats().find((node) => node.id === nodeId)!;
  assert.equal(owning.keyCount, 1);
  assert.equal(owning.metrics.cacheHits, 1);
  assert.equal(owning.capacityUtilization, 1 / owning.capacity);
});

test('node add/remove reports sampled key remapping', () => {
  const cluster = new CacheCluster<string>({ virtualNodes: 50 });
  const keys = Array.from({ length: 1_000 }, (_, index) => `user:${index}`);
  const addedFirst = cluster.addNode('node-a', keys);
  assert.equal(addedFirst.remappedKeys, keys.length);
  cluster.addNode('node-b', keys);
  const addResult = cluster.addNode('node-c', keys);
  assert.ok(addResult.remappedKeys > 0);
  assert.ok(addResult.remappedKeys < keys.length);
  const removeResult = cluster.removeNode('node-b', keys);
  assert.ok(removeResult.remappedKeys > 0);
  assert.ok(removeResult.remappedKeys < keys.length);
});

test('node and virtual-node configuration are validated', () => {
  assert.throws(() => new ConsistentHashRing({ virtualNodes: 0 }), RangeError);
  const cluster = new CacheCluster();
  assert.throws(() => cluster.addNode(''), TypeError);
  cluster.addNode('one');
  assert.throws(() => cluster.addNode('one'), /already exists/);
  assert.throws(() => cluster.removeNode('missing'), /does not exist/);
});

test('failed node requests reroute to healthy owners and recovered nodes start cold', async () => {
  const cluster = new CacheCluster<string>({ virtualNodes: 16 });
  cluster.addNode('node-a');
  cluster.addNode('node-b');
  const keys = Array.from({ length: 100 }, (_, index) => `failover:${index}`);
  const key = keys.find((candidate) => cluster.getNodeForKey(candidate) === 'node-a')!;
  cluster.set(key, 'warm');
  const before = cluster.getNodeForKey(key);
  const remapping = cluster.failNode('node-a', keys);
  assert.ok(remapping.remappedKeys > 0);
  assert.equal(cluster.getNodeStats().find((node) => node.id === 'node-a')?.healthy, false);

  const repository: CacheRepository<string> = {
    async find() { return { found: true, value: 'from-repository' }; },
    async put() {},
    async delete() {},
  };
  assert.equal(await cluster.getWithRepository(key, repository), 'from-repository');
  assert.notEqual(cluster.getNodeForKey(key), before);
  assert.equal(cluster.failureSnapshot.reroutedRequests, 1);
  assert.equal(cluster.failureSnapshot.databaseFallbacks, 1);

  assert.throws(() => cluster.failNode('node-a'), /already failed/);
  cluster.recoverNode('node-a', keys);
  assert.equal(cluster.getNodeStats().find((node) => node.id === 'node-a')?.healthy, true);
  assert.equal(cluster.get(key), undefined);
  assert.throws(() => cluster.recoverNode('node-a'), /already healthy/);
});
