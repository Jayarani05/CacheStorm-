import { CacheEntryRepository } from '../database/repositories/CacheEntryRepository.js';
import type { Model } from 'mongoose';
import type { CacheEntryRecord } from '../database/models/CacheEntry.js';
import { createWorkloadExperiment } from '../workload/createWorkloadExperiment.js';
import { validateWorkloadConfig } from '../workload/WorkloadGenerator.js';
import { StampedeSimulator, validateStampedeConfig } from '../stampede/StampedeSimulator.js';
import { ClusterFailureSimulator, validateClusterFailureConfig } from '../cluster/ClusterFailureSimulator.js';
import type {
  ExperimentConfig,
  ExperimentPolicy,
  ExperimentRecord,
  ExperimentResult,
  ExperimentStatus,
} from './Experiment.js';
import type { ExperimentStore } from './ExperimentRepository.js';

export interface CreateExperimentInput {
  name: string;
  type: 'workload' | 'stampede' | 'cluster-failure';
  policy?: ExperimentPolicy;
  capacity?: number;
  ttlMs?: number;
  workload?: Extract<ExperimentConfig, { type: 'workload' }>['workload'];
  stampede?: Extract<ExperimentConfig, { type: 'stampede' }>['stampede'];
  singleFlight?: boolean;
  cluster?: Extract<ExperimentConfig, { type: 'cluster-failure' }>['cluster'];
}

export class ExperimentValidationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ExperimentValidationError';
  }
}

export class ExperimentNotFoundError extends Error {
  constructor(id: string) {
    super(`Experiment ${id} was not found`);
    this.name = 'ExperimentNotFoundError';
  }
}

export class ExperimentCapacityError extends Error {
  constructor() {
    super('Experiment execution capacity has been reached');
    this.name = 'ExperimentCapacityError';
  }
}

export interface ExperimentServiceOptions {
  maxConcurrent?: number;
  value?: unknown;
}

const MAX_CAPACITY = 100_000;
const MAX_TTL_MS = 86_400_000;

export class ExperimentService {
  private activeExperiments = 0;
  private readonly maxConcurrent: number;

  constructor(
    private readonly store: ExperimentStore,
    private readonly cacheModel: Model<CacheEntryRecord>,
    private readonly options: ExperimentServiceOptions = {},
  ) {
    this.maxConcurrent = options.maxConcurrent ?? 2;
  }

  async run(input: CreateExperimentInput): Promise<ExperimentRecord & { id: string }> {
    const config = this.validate(input);
    if (this.activeExperiments >= this.maxConcurrent) throw new ExperimentCapacityError();
    this.activeExperiments += 1;

    let record: ExperimentRecord & { id: string };
    try {
      record = await this.store.create({
        name: input.name.trim(),
        type: input.type,
        policy: input.policy ?? 'lru',
        capacity: input.capacity ?? 100,
        ttlMs: input.ttlMs,
        seed: config.type === 'workload' ? config.workload.seed : undefined,
        config,
        status: 'running',
      });
    } catch (error) {
      this.activeExperiments -= 1;
      throw error;
    }

    try {
      const result = await this.execute(input, config);
      const updated = await this.store.update(record.id, {
        status: 'completed',
        metrics: result,
      });
      if (!updated) throw new Error('Experiment record disappeared during execution');
      return updated;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Experiment execution failed';
      try {
        await this.store.update(record.id, { status: 'failed', error: message });
      } catch (persistenceError) {
        throw new AggregateError([error, persistenceError], 'Experiment and failure status persistence both failed', { cause: persistenceError });
      }
      throw error;
    } finally {
      this.activeExperiments -= 1;
    }
  }

  async get(id: string): Promise<ExperimentRecord & { id: string }> {
    const result = await this.store.find(id);
    if (!result) throw new ExperimentNotFoundError(id);
    return result;
  }

  async history(filter: { type?: string; status?: string; policy?: string }, page: number, pageSize: number) {
    if (!Number.isSafeInteger(page) || page < 1 ||
        !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      throw new ExperimentValidationError('page must be positive and pageSize must be between 1 and 100');
    }
    if (filter.type && !['workload', 'stampede', 'cluster-failure'].includes(filter.type)) {
      throw new ExperimentValidationError('type filter is invalid');
    }
    if (filter.status && !['running', 'completed', 'failed'].includes(filter.status)) {
      throw new ExperimentValidationError('status filter is invalid');
    }
    if (filter.policy && !['lru', 'lfu', 'none'].includes(filter.policy)) {
      throw new ExperimentValidationError('policy filter is invalid');
    }
    const { items, total } = await this.store.list(
      filter as { type?: 'workload' | 'stampede' | 'cluster-failure'; status?: ExperimentStatus; policy?: ExperimentPolicy },
      (page - 1) * pageSize,
      pageSize,
    );
    return { items, total, page, pageSize };
  }

  async delete(id: string): Promise<void> {
    if (!await this.store.delete(id)) throw new ExperimentNotFoundError(id);
  }

  private validate(input: CreateExperimentInput): ExperimentConfig {
    if (!input || typeof input.name !== 'string' || input.name.trim().length === 0 || input.name.trim().length > 120) {
      throw new ExperimentValidationError('name must contain 1 to 120 characters');
    }
    const policy = input.policy ?? 'lru';
    if (!['lru', 'lfu', 'none'].includes(policy)) {
      throw new ExperimentValidationError('policy must be lru, lfu, or none');
    }
    const capacity = input.capacity ?? 100;
    if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > MAX_CAPACITY) {
      throw new ExperimentValidationError(`capacity must be between 1 and ${MAX_CAPACITY}`);
    }
    if (input.ttlMs !== undefined &&
        (!Number.isFinite(input.ttlMs) || input.ttlMs <= 0 || input.ttlMs > MAX_TTL_MS)) {
      throw new ExperimentValidationError(`ttlMs must be greater than 0 and at most ${MAX_TTL_MS}`);
    }
    if (input.type === 'workload' && input.workload) {
      try {
        validateWorkloadConfig(input.workload);
      } catch (error) {
        throw new ExperimentValidationError(error instanceof Error ? error.message : 'Invalid workload configuration', { cause: error });
      }
      return { type: 'workload', workload: input.workload };
    }
    if (input.type === 'stampede' && input.stampede) {
      try {
        validateStampedeConfig(input.stampede);
      } catch (error) {
        throw new ExperimentValidationError(error instanceof Error ? error.message : 'Invalid stampede configuration', { cause: error });
      }
      return { type: 'stampede', stampede: input.stampede, singleFlight: input.singleFlight };
    }
    if (input.type === 'cluster-failure' && input.cluster) {
      try {
        validateClusterFailureConfig(input.cluster);
      } catch (error) {
        throw new ExperimentValidationError(error instanceof Error ? error.message : 'Invalid cluster failure configuration', { cause: error });
      }
      return { type: 'cluster-failure', cluster: input.cluster };
    }
    throw new ExperimentValidationError('type must have a matching workload or stampede configuration');
  }

  private async execute(input: CreateExperimentInput, config: ExperimentConfig): Promise<ExperimentResult> {
    if (config.type === 'stampede') {
      const simulator = new StampedeSimulator({
        value: this.options.value ?? { simulated: true },
      });
      return simulator.run(config.stampede, { singleFlight: config.singleFlight });
    }
    if (config.type === 'cluster-failure') {
      return new ClusterFailureSimulator().run(config.cluster);
    }

    const repository = new CacheEntryRepository(this.cacheModel);
    const experiment = createWorkloadExperiment({
      repository,
      cacheCapacity: input.capacity ?? 100,
      evictionPolicy: input.policy ?? 'lru',
      defaultTtlMs: input.ttlMs,
    });
    return experiment.runner.run(config.workload);
  }
}
