import {
  type Connection,
  type Model,
  Schema,
  type Types,
} from 'mongoose';

export interface CacheEntryRecord {
  key: string;
  value: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export type CacheEntryDocument = CacheEntryRecord & {
  _id: Types.ObjectId;
};

const cacheEntrySchema = new Schema<CacheEntryRecord>(
  {
    key: { type: String, required: true },
    value: {
      type: Schema.Types.Mixed,
      validate: {
        validator: (value: unknown) => value !== undefined,
        message: 'Cache value must be provided',
      },
    },
  },
  { timestamps: true },
);

cacheEntrySchema.index({ key: 1 }, { unique: true });

export const getCacheEntryModel = (
  connection: Connection,
): Model<CacheEntryRecord> =>
  connection.models.CacheEntry ??
  connection.model<CacheEntryRecord>('CacheEntry', cacheEntrySchema);
