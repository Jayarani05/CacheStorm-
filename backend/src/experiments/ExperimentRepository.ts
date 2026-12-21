import type { Model, QueryFilter, Types } from 'mongoose';
import type { ExperimentRecord, ExperimentStatus, ExperimentType } from './Experiment.js';
import type { ExperimentPolicy } from './Experiment.js';

export interface ExperimentFilter {
  type?: ExperimentType;
  status?: ExperimentStatus;
  policy?: ExperimentPolicy;
}

export interface ExperimentStore {
  create(record: Omit<ExperimentRecord, 'createdAt' | 'updatedAt'>): Promise<ExperimentRecord & { id: string }>;
  update(id: string, changes: Partial<Pick<ExperimentRecord, 'status' | 'metrics' | 'error'>>): Promise<(ExperimentRecord & { id: string }) | undefined>;
  find(id: string): Promise<(ExperimentRecord & { id: string }) | undefined>;
  list(filter: ExperimentFilter, skip: number, limit: number): Promise<{ items: Array<ExperimentRecord & { id: string }>; total: number }>;
  delete(id: string): Promise<boolean>;
}

type ExperimentModel = Model<ExperimentRecord>;

const toRecord = (record: ExperimentRecord & { _id: Types.ObjectId }): ExperimentRecord & { id: string } => {
  const { _id, ...fields } = record;
  return { ...fields, id: _id.toString() };
};

export class ExperimentRepository implements ExperimentStore {
  constructor(private readonly model: ExperimentModel) {}

  async create(record: Omit<ExperimentRecord, 'createdAt' | 'updatedAt'>) {
    const created = await this.model.create(record);
    return toRecord(created.toObject() as ExperimentRecord & { _id: Types.ObjectId });
  }

  async update(id: string, changes: Partial<Pick<ExperimentRecord, 'status' | 'metrics' | 'error'>>) {
    const updated = await this.model.findByIdAndUpdate(
      id,
      { $set: changes },
      { returnDocument: 'after', runValidators: true },
    ).lean().exec();
    return updated ? toRecord(updated as ExperimentRecord & { _id: Types.ObjectId }) : undefined;
  }

  async find(id: string) {
    const record = await this.model.findById(id).lean().exec();
    return record ? toRecord(record as ExperimentRecord & { _id: Types.ObjectId }) : undefined;
  }

  async list(filter: ExperimentFilter, skip: number, limit: number) {
    const query: QueryFilter<ExperimentRecord> = {};
    if (filter.type) query.type = filter.type;
    if (filter.status) query.status = filter.status;
    if (filter.policy) query.policy = filter.policy;
    const [records, total] = await Promise.all([
      this.model.find(query).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean().exec(),
      this.model.countDocuments(query).exec(),
    ]);
    return {
      items: records.map((record) => toRecord(record as ExperimentRecord & { _id: Types.ObjectId })),
      total,
    };
  }

  async delete(id: string): Promise<boolean> {
    const result = await this.model.deleteOne({ _id: id }).exec();
    return result.deletedCount === 1;
  }
}
