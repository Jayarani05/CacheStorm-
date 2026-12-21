import { type Connection, type Model, Schema, type Types } from 'mongoose';
import type { MetricsSnapshot } from '../metrics/MetricsCollector.js';
import type { StampedeConfig, StampedeResult } from '../stampede/StampedeSimulator.js';
import type { WorkloadConfig } from '../workload/WorkloadGenerator.js';
import type { WorkloadResult } from '../workload/WorkloadRunner.js';
import type { ClusterFailureConfig, ClusterFailureResult } from '../cluster/ClusterFailureSimulator.js';

export type ExperimentType = 'workload' | 'stampede' | 'cluster-failure';
export type ExperimentPolicy = 'lru' | 'lfu' | 'none';
export type ExperimentStatus = 'running' | 'completed' | 'failed';

export interface WorkloadExperimentConfig {
  type: 'workload';
  workload: WorkloadConfig;
}

export interface StampedeExperimentConfig {
  type: 'stampede';
  stampede: StampedeConfig;
  singleFlight?: boolean;
}

export interface ClusterFailureExperimentConfig {
  type: 'cluster-failure';
  cluster: ClusterFailureConfig;
}

export type ExperimentConfig =
  | WorkloadExperimentConfig
  | StampedeExperimentConfig
  | ClusterFailureExperimentConfig;
export type ExperimentResult = WorkloadResult | StampedeResult | ClusterFailureResult;

export interface ExperimentRecord {
  name: string;
  type: ExperimentType;
  policy: ExperimentPolicy;
  capacity: number;
  ttlMs?: number;
  seed?: number;
  config: ExperimentConfig;
  status: ExperimentStatus;
  metrics?: MetricsSnapshot | ExperimentResult;
  error?: string;
  createdAt: Date;
  updatedAt: Date;
}

export type ExperimentDocument = ExperimentRecord & { _id: Types.ObjectId };

const experimentSchema = new Schema<ExperimentRecord>({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  type: { type: String, required: true, enum: ['workload', 'stampede', 'cluster-failure'] },
  policy: { type: String, required: true, enum: ['lru', 'lfu', 'none'] },
  capacity: { type: Number, required: true, min: 1 },
  ttlMs: { type: Number, min: 1 },
  seed: { type: Number, min: 0 },
  config: { type: Schema.Types.Mixed, required: true },
  status: { type: String, required: true, enum: ['running', 'completed', 'failed'] },
  metrics: { type: Schema.Types.Mixed },
  error: { type: String },
}, { timestamps: true });

experimentSchema.index({ createdAt: -1 });
experimentSchema.index({ type: 1, status: 1, createdAt: -1 });

export const getExperimentModel = (connection: Connection): Model<ExperimentRecord> =>
  connection.models.Experiment ??
  connection.model<ExperimentRecord>('Experiment', experimentSchema);
