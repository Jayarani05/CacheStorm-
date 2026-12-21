import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CacheRepository } from '../src/database/repositories/CacheEntryRepository.js';
import { ClusterFailureSimulator } from '../src/cluster/ClusterFailureSimulator.js';

const config = {
  nodes: ['node-a', 'node-b', 'node-c'],
  virtualNodes: 32,
  capacityPerNode: 20,
  policy: 'lru' as const,
  keySpaceSize: 12,
  concurrency: 2,
  requestsBeforeFailure: 12,
  requestsDuringFailure: 12,
  requestsAfterRecovery: 6,
  failedNodeIds: ['node-a'],
  recoveredNodeIds: ['node-a'],
};

test('individual failure reroutes requests and recovery reinserts a cold node', async () => {
  const result = await new ClusterFailureSimulator().run(config);
  assert.equal(result.totalRequests, 30);
  assert.equal(result.failureEvents, 1);
  assert.equal(result.recoveryEvents, 1);
  assert.ok(result.reroutedRequests > 0);
  assert.ok(result.databaseFallbacks >= 12);
  assert.ok(result.remappedKeys > 0);
  assert.ok(result.recoveryDurationMs >= 0);
  assert.ok(result.cacheHitRatio >= 0 && result.cacheHitRatio <= 1);
  assert.equal(result.failedRequests, 0);
  assert.equal(result.nodeStats.find((node) => node.id === 'node-a')?.healthy, true);
});

test('multiple node and complete cluster failures fall back to repository and count database errors', async () => {
  let readAttempts = 0;
  const failingRepository: CacheRepository<string> = {
    async find(key) {
      readAttempts += 1;
      if (readAttempts > 12) throw new Error('repository down');
      return { found: true, value: key };
    },
    async put() {},
    async delete() {},
  };
  const result = await new ClusterFailureSimulator({ repository: failingRepository }).run({
    ...config,
    requestsDuringFailure: 4,
    requestsAfterRecovery: 0,
    failedNodeIds: ['node-a', 'node-b', 'node-c'],
    recoveredNodeIds: [],
  });
  assert.equal(result.failureEvents, 3);
  assert.equal(result.recoveryEvents, 0);
  assert.equal(result.databaseFallbacks, 16);
  assert.equal(result.databaseFailures, 4);
  assert.equal(result.failedRequests, 4);
  assert.equal(result.databaseReadAttempts, 16);
});

test('multiple failures leave remaining healthy nodes available and validate recovery set', async () => {
  const result = await new ClusterFailureSimulator().run({
    ...config,
    failedNodeIds: ['node-a', 'node-b'],
    recoveredNodeIds: ['node-a'],
    requestsDuringFailure: 8,
  });
  assert.equal(result.failureEvents, 2);
  assert.equal(result.recoveryEvents, 1);
  assert.ok(result.nodeStats.some((node) => node.healthy));
  assert.ok(result.nodeStats.some((node) => !node.healthy));

  await assert.rejects(new ClusterFailureSimulator().run({
    ...config,
    recoveredNodeIds: ['not-failed'],
  }), RangeError);
});

test('failure simulator bounds nodes, requests, concurrency and key space', async () => {
  const simulator = new ClusterFailureSimulator();
  await assert.rejects(simulator.run({ ...config, nodes: [] }), RangeError);
  await assert.rejects(simulator.run({ ...config, concurrency: 129 }), RangeError);
  await assert.rejects(simulator.run({ ...config, keySpaceSize: 10_001 }), RangeError);
  await assert.rejects(simulator.run({
    ...config,
    requestsBeforeFailure: 10_000,
    requestsDuringFailure: 1,
  }), RangeError);
});
