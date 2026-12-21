import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveEnvironment } from '../src/config/env.js';

test('development can use the documented local MongoDB default', () => {
  assert.equal(resolveEnvironment().mongoUri, 'mongodb://127.0.0.1:27017/cachestorm');
});

test('production requires an explicitly configured MongoDB URI', () => {
  assert.throws(() => resolveEnvironment({ nodeEnv: 'production' }), /MONGODB_URI must be configured/);
  assert.throws(() => resolveEnvironment({ nodeEnv: 'production', mongoUri: 'http://localhost/db' }), /MONGODB_URI must be configured/);
  assert.equal(resolveEnvironment({ nodeEnv: 'production', mongoUri: 'mongodb://db.example/cache' }).mongoUri, 'mongodb://db.example/cache');
  assert.equal(resolveEnvironment({ nodeEnv: 'production', mongoUri: 'mongodb+srv://db.example/cache' }).mongoUri, 'mongodb+srv://db.example/cache');
});

test('invalid ports are rejected', () => {
  assert.throws(() => resolveEnvironment({ port: '65536' }), /PORT must be an integer/);
});
