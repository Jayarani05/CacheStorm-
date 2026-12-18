import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createDatabaseConnection,
  type DatabaseClient,
} from '../src/database/connection.js';

const createHarness = (connect: DatabaseClient['connect'] = async () => undefined) => {
  let connected = false;
  let disconnectCalls = 0;
  const errors: unknown[][] = [];
  const logs: string[] = [];
  const client: DatabaseClient = {
    async connect(uri) {
      await connect(uri);
      connected = true;
    },
    async disconnect() {
      disconnectCalls += 1;
      connected = false;
    },
    isConnected: () => connected,
  };
  const database = createDatabaseConnection(client, {
    error: (...args) => errors.push(args),
    info: (message) => logs.push(message),
  });

  return { database, errors, logs, get disconnectCalls() { return disconnectCalls; } };
};

test('database connection lifecycle connects, reports state, and disconnects', async () => {
  let receivedUri = '';
  const harness = createHarness(async (uri) => {
    receivedUri = uri;
  });

  await harness.database.connect('mongodb://localhost/test');
  assert.equal(receivedUri, 'mongodb://localhost/test');
  assert.equal(harness.database.isConnected(), true);

  await harness.database.disconnect();
  assert.equal(harness.database.isConnected(), false);
  assert.equal(harness.disconnectCalls, 1);
  assert.deepEqual(harness.logs, ['MongoDB connected', 'MongoDB disconnected']);
});

test('database connection failures are logged and rethrown', async () => {
  const failure = new Error('connection refused');
  const harness = createHarness(async () => {
    throw failure;
  });

  await assert.rejects(harness.database.connect('mongodb://localhost/test'), failure);
  assert.equal(harness.database.isConnected(), false);
  assert.equal(harness.errors.length, 1);
  assert.deepEqual(harness.errors[0], ['MongoDB connection failed', failure]);
});

test('database disconnection failures are logged and rethrown', async () => {
  const failure = new Error('disconnect failed');
  const harness = createHarness();
  const client = {
    connect: async () => undefined,
    disconnect: async () => {
      throw failure;
    },
    isConnected: () => true,
  };
  const database = createDatabaseConnection(client, {
    error: (...args) => harness.errors.push(args),
    info: (message) => harness.logs.push(message),
  });

  await assert.rejects(database.disconnect(), failure);
  assert.deepEqual(harness.errors, [['MongoDB disconnection failed', failure]]);
});
