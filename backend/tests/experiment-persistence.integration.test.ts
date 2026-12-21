import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { getExperimentModel } from '../src/experiments/Experiment.js';
import { ExperimentRepository } from '../src/experiments/ExperimentRepository.js';

const testUri = process.env.MONGODB_TEST_URI;

test('MongoDB persists experiment configuration, status, metrics and history filters',
  { skip: !testUri },
  async () => {
    if (!testUri) return;
    const databaseName = new URL(testUri).pathname.replace(/^\/+/, '');
    if (!databaseName.endsWith('_cache_aside_test')) {
      throw new Error('MONGODB_TEST_URI must target a dedicated *_cache_aside_test database');
    }

    const connection = mongoose.createConnection(testUri);
    const fixtureName = `integration-${randomUUID()}`;
    const clusterFixtureName = `integration-cluster-${randomUUID()}`;
    const model = getExperimentModel(connection);
    const fixtureIds: string[] = [];
    try {
      await connection.asPromise();
      await model.init();
      const repository = new ExperimentRepository(model);
      const created = await repository.create({
        name: fixtureName,
        type: 'workload',
        policy: 'lfu',
        capacity: 25,
        ttlMs: 5_000,
        seed: 123,
        config: {
          type: 'workload',
          workload: {
            requestCount: 10,
            keySpaceSize: 5,
            concurrency: 2,
            seed: 123,
            distribution: 'uniform',
          },
        },
        status: 'running',
      });
      fixtureIds.push(created.id);
      assert.equal(created.name, fixtureName);
      assert.ok(created.createdAt instanceof Date);

      const completed = await repository.update(created.id, {
        status: 'completed',
        metrics: { databaseReads: 4, cacheHits: 6 },
      });
      assert.equal(completed?.status, 'completed');
      assert.deepEqual(completed?.metrics, { databaseReads: 4, cacheHits: 6 });
      assert.equal((await repository.find(created.id))?.seed, 123);
      const history = await repository.list({ type: 'workload', policy: 'lfu' }, 0, 10);
      assert.ok(history.items.some((record) => record.id === created.id));
      assert.ok(history.total >= 1);
      const clusterRecord = await repository.create({
        name: clusterFixtureName,
        type: 'cluster-failure',
        policy: 'lru',
        capacity: 10,
        config: {
          type: 'cluster-failure',
          cluster: {
            nodes: ['a', 'b'],
            failedNodeIds: ['a'],
            recoveredNodeIds: ['a'],
          },
        },
        status: 'completed',
        metrics: { failureEvents: 1, reroutedRequests: 2 },
      });
      fixtureIds.push(clusterRecord.id);
      assert.equal((await repository.find(clusterRecord.id))?.type, 'cluster-failure');
      assert.equal(await repository.delete(created.id), true);
      assert.equal(await repository.find(created.id), undefined);
    } finally {
      try {
        if (connection.readyState === 1) {
          await model.deleteMany({ _id: { $in: fixtureIds } }).exec();
        }
      } finally {
        await connection.close();
      }
    }
  });
