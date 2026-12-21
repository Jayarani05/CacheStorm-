import type { Model } from 'mongoose';
import type { CacheEntryRecord } from '../models/CacheEntry.js';

export type CacheRead<V> =
  | { found: true; value: V }
  | { found: false };

export interface CacheRepository<V> {
  find(key: string): Promise<CacheRead<V>>;
  put(key: string, value: V): Promise<void>;
  delete(key: string): Promise<void>;
}

export class CacheEntryRepository implements CacheRepository<unknown> {
  constructor(private readonly model: Model<CacheEntryRecord>) {}

  async find(key: string): Promise<CacheRead<unknown>> {
    const record = await this.model.findOne({ key }).lean().exec();
    return record ? { found: true, value: record.value } : { found: false };
  }

  async put(key: string, value: unknown): Promise<void> {
    await this.model
      .findOneAndUpdate(
        { key },
        { $set: { value }, $setOnInsert: { key } },
        { upsert: true, returnDocument: 'after', runValidators: true },
      )
      .exec();
  }

  async delete(key: string): Promise<void> {
    await this.model.deleteOne({ key }).exec();
  }
}
