import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';

test('GET /api/health returns a successful health response', async () => {
  const app = createApp(() => false);
  const response = await request(app).get('/api/health');

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.status, 'ok');
  assert.doesNotThrow(() => new Date(response.body.timestamp).toISOString());
});

test('GET /api/ready reports database readiness', async () => {
  let connected = false;
  const app = createApp(() => connected);

  const unavailable = await request(app).get('/api/ready');
  assert.equal(unavailable.status, 503);
  assert.deepEqual(unavailable.body, {
    success: false,
    status: 'not_ready',
    database: 'disconnected',
  });

  connected = true;
  const ready = await request(app).get('/api/ready');
  assert.equal(ready.status, 200);
  assert.deepEqual(ready.body, {
    success: true,
    status: 'ready',
    database: 'connected',
  });
});

test('unknown routes return the centralized JSON error response', async () => {
  const app = createApp(() => false);
  const response = await request(app).get('/api/unknown');

  assert.equal(response.status, 404);
  assert.deepEqual(response.body, {
    success: false,
    error: 'Route not found: GET /api/unknown',
  });
});
