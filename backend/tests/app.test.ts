import assert from 'node:assert/strict';
import { test } from 'node:test';
import request from 'supertest';
import app from '../src/app.js';

test('GET /api/health returns a successful health response', async () => {
  const response = await request(app).get('/api/health');

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.status, 'ok');
  assert.doesNotThrow(() => new Date(response.body.timestamp).toISOString());
});

test('unknown routes return the centralized JSON error response', async () => {
  const response = await request(app).get('/api/unknown');

  assert.equal(response.status, 404);
  assert.deepEqual(response.body, {
    success: false,
    error: 'Route not found: GET /api/unknown',
  });
});
