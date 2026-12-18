import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { CacheEntryRepository } from '../src/database/repositories/CacheEntryRepository.js';
import { getCacheEntryModel } from '../src/database/models/CacheEntry.js';

const testUri = process.env.MONGODB_TEST_URI;

test(
  'MongoDB persists cache-aside values with a unique key index',
  { skip: !testUri },
  async () => {
    if (!testUri) return;
    const parsedUri = new URL(testUri);
    const databaseName = parsedUri.pathname.replace(/^\/+/, '');
    if (!databaseName.endsWith('_cache_aside_test')) {
      throw new Error('MONGODB_TEST_URI must target a dedicated *_cache_aside_test database');
    }

    const connection = mongoose.createConnection(testUri);
    const fixtureKey = `integration-${randomUUID()}`;
    const model = getCacheEntryModel(connection);
    try {
      await connection.asPromise();
      await model.init();

      const indexes = await model.collection.indexes();
      assert.ok(
        indexes.some(
          (index) =>
            index.unique === true &&
            index.key.key === 1 &&
            Object.keys(index.key).length === 1,
        ),
        'expected a unique index on key',
      );

      const repository = new CacheEntryRepository(model);
      assert.deepEqual(await repository.find(fixtureKey), { found: false });
      await repository.put(fixtureKey, null);
      assert.deepEqual(await repository.find(fixtureKey), { found: true, value: null });
      const persisted = await model.findOne({ key: fixtureKey }).lean().exec();
      assert.ok(persisted?.createdAt instanceof Date);
      assert.ok(persisted?.updatedAt instanceof Date);
      await repository.put(fixtureKey, { payload: 'updated' });
      assert.deepEqual(await repository.find(fixtureKey), {
        found: true,
        value: { payload: 'updated' },
      });
      await repository.delete(fixtureKey);
      assert.deepEqual(await repository.find(fixtureKey), { found: false });
    } finally {
      try {
        if (connection.readyState === 1) {
          await model.deleteOne({ key: fixtureKey }).exec();
        }
      } finally {
        await connection.close();
      }
    }
  },
);
