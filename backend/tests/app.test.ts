import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import express from 'express';
import { createApp } from '../src/app.js';
import { createRateLimit } from '../src/middleware/rateLimit.js';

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

test('malformed JSON receives a sanitized 400 response', async () => {
  const response = await request(createApp(() => false))
    .post('/api/cache-sessions')
    .set('Content-Type', 'application/json')
    .send('{invalid');

  assert.equal(response.status, 400);
  assert.deepEqual(response.body, { success: false, error: 'Request body must contain valid JSON' });
});

test('JSON larger than 32 KB receives a 413 response', async () => {
  const response = await request(createApp(() => false))
    .post('/api/cache-sessions')
    .set('Content-Type', 'application/json')
    .send(`{"data":"${'x'.repeat(33_000)}"}`);

  assert.equal(response.status, 413);
  assert.deepEqual(response.body, { success: false, error: 'Request body exceeds the 32 KB limit' });
});

test('rate limits return 429 with retry guidance after the configured allowance', async () => {
  const app = express();
  app.use('/api', createRateLimit({ limit: 1, windowMs: 60_000, now: () => 1_000 }));
  app.get('/api/check', (_req, res) => res.json({ success: true }));

  assert.equal((await request(app).get('/api/check')).status, 200);
  const limited = await request(app).get('/api/check');
  assert.equal(limited.status, 429);
  assert.equal(limited.headers['retry-after'], '60');
});
