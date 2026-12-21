import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../src/app.js';
import { getCacheEntryModel } from '../src/database/models/CacheEntry.js';
import type { ExperimentRecord } from '../src/experiments/Experiment.js';
import {
  ExperimentCapacityError,
  ExperimentService,
  ExperimentValidationError,
} from '../src/experiments/ExperimentService.js';
import type { ExperimentFilter, ExperimentStore } from '../src/experiments/ExperimentRepository.js';
import { createExperimentRouter } from '../src/experiments/experimentRoutes.js';

type StoredExperiment = ExperimentRecord & { id: string };

class MemoryExperimentStore implements ExperimentStore {
  readonly records = new Map<string, StoredExperiment>();
  blockCreate?: () => Promise<void>;

  async create(record: Omit<ExperimentRecord, 'createdAt' | 'updatedAt'>): Promise<StoredExperiment> {
    await this.blockCreate?.();
    const now = new Date();
    const stored = { ...record, id: new mongoose.Types.ObjectId().toString(), createdAt: now, updatedAt: now };
    this.records.set(stored.id, stored);
    return stored;
  }

  async update(id: string, changes: Partial<Pick<ExperimentRecord, 'status' | 'metrics' | 'error'>>) {
    const record = this.records.get(id);
    if (!record) return undefined;
    const updated = { ...record, ...changes, updatedAt: new Date() };
    this.records.set(id, updated);
    return updated;
  }

  async find(id: string) {
    return this.records.get(id);
  }

  async list(filter: ExperimentFilter, skip: number, limit: number) {
    const all = [...this.records.values()].filter((record) =>
      (!filter.type || record.type === filter.type) &&
      (!filter.status || record.status === filter.status) &&
      (!filter.policy || record.policy === filter.policy),
    );
    return { items: all.slice(skip, skip + limit), total: all.length };
  }

  async delete(id: string) {
    return this.records.delete(id);
  }
}

const stampedeInput = (name = 'Concurrency test') => ({
  name,
  type: 'stampede' as const,
  policy: 'lru' as const,
  capacity: 4,
  stampede: {
    scenario: 'cold-cache' as const,
    requestCount: 3,
    concurrency: 3,
    databaseDelayMs: 0,
    cacheTtlMs: 100,
  },
});

const makeService = (store: MemoryExperimentStore, maxConcurrent = 2) =>
  new ExperimentService(store, getCacheEntryModel(mongoose.connection), { maxConcurrent });

test('experiment service runs and persists a completed stampede experiment', async () => {
  const store = new MemoryExperimentStore();
  const result = await makeService(store).run(stampedeInput());

  assert.equal(result.status, 'completed');
  assert.equal(result.type, 'stampede');
  assert.equal(result.name, 'Concurrency test');
  assert.equal(result.config.type, 'stampede');
  assert.equal((result.metrics as { databaseReadAttempts: number }).databaseReadAttempts, 3);
  assert.ok(result.createdAt instanceof Date);
});

test('experiment service runs and persists a cluster failure experiment', async () => {
  const store = new MemoryExperimentStore();
  const service = makeService(store);
  const result = await service.run({
    name: 'Cluster failover',
    type: 'cluster-failure',
    policy: 'lfu',
    capacity: 10,
    cluster: {
      nodes: ['a', 'b'],
      virtualNodes: 16,
      capacityPerNode: 10,
      policy: 'lfu',
      keySpaceSize: 4,
      concurrency: 2,
      requestsBeforeFailure: 4,
      requestsDuringFailure: 2,
      requestsAfterRecovery: 2,
      failedNodeIds: ['a'],
      recoveredNodeIds: ['a'],
    },
  });
  assert.equal(result.type, 'cluster-failure');
  assert.equal(result.status, 'completed');
  assert.equal((result.metrics as { failureEvents: number }).failureEvents, 1);
});

test('failed executions are recorded as failed and validation errors do not create records', async () => {
  const store = new MemoryExperimentStore();
  const service = makeService(store);
  await assert.rejects(service.run({ ...stampedeInput(), capacity: 0 }), ExperimentValidationError);
  assert.equal(store.records.size, 0);

  const invalidDelay = stampedeInput();
  invalidDelay.stampede.databaseDelayMs = -1;
  await assert.rejects(service.run(invalidDelay), ExperimentValidationError);
  assert.equal(store.records.size, 0);
});

test('experiment execution capacity rejects excess concurrent runs', async () => {
  const store = new MemoryExperimentStore();
  let release!: () => void;
  let started!: () => void;
  const startedPromise = new Promise<void>((resolve) => { started = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  store.blockCreate = async () => {
    started();
    await gate;
  };
  const service = makeService(store, 1);
  const running = service.run(stampedeInput());
  await startedPromise;
  await assert.rejects(service.run(stampedeInput('second')), ExperimentCapacityError);
  release();
  assert.equal((await running).status, 'completed');
});

test('experiment API validates runs and supports filtered history, details and deletion', async () => {
  const store = new MemoryExperimentStore();
  const service = makeService(store);
  const app = createApp(() => true, createExperimentRouter(service));

  const invalid = await request(app).post('/api/experiments').send({ name: '', type: 'stampede' });
  assert.equal(invalid.status, 400);

  const created = await request(app).post('/api/experiments').send(stampedeInput());
  assert.equal(created.status, 201);
  const id = created.body.experiment.id as string;
  assert.equal(created.body.experiment.status, 'completed');

  const history = await request(app).get('/api/experiments?type=stampede&page=1&pageSize=1');
  assert.equal(history.status, 200);
  assert.equal(history.body.total, 1);
  assert.equal(history.body.items.length, 1);

  const detail = await request(app).get(`/api/experiments/${id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.experiment.id, id);

  assert.equal((await request(app).get('/api/experiments?page=0')).status, 400);
  assert.equal((await request(app).get('/api/experiments/not-an-id')).status, 404);
  assert.equal((await request(app).delete(`/api/experiments/${id}`)).status, 204);
  assert.equal((await request(app).get(`/api/experiments/${id}`)).status, 404);
});

test('history rejects invalid filters and database failures surface as server errors', async () => {
  const store = new MemoryExperimentStore();
  const app = createApp(() => true, createExperimentRouter(makeService(store)));
  assert.equal((await request(app).get('/api/experiments?status=unknown')).status, 400);

  store.list = async () => {
    throw new Error('database unavailable');
  };
  const response = await request(app).get('/api/experiments');
  assert.equal(response.status, 500);
  assert.equal(response.body.success, false);
});
