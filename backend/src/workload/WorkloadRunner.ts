import { performance } from 'node:perf_hooks';
import type { CacheAsideService } from '../cache/CacheAsideService.js';
import type { MetricsCollector, MetricsSnapshot } from '../metrics/MetricsCollector.js';
import {
  generateWorkloadKeys,
  type WorkloadConfig,
  validateWorkloadConfig,
} from './WorkloadGenerator.js';

export interface WorkloadResult {
  durationMs: number;
  successfulRequests: number;
  failedRequests: number;
  throughputRequestsPerSecond: number;
  metrics: MetricsSnapshot;
}

export interface WorkloadRunnerOptions {
  now?: () => number;
}

export class WorkloadRunner<V> {
  constructor(
    private readonly service: Pick<CacheAsideService<V>, 'get'>,
    private readonly metrics: MetricsCollector,
    private readonly options: WorkloadRunnerOptions = {},
  ) {}

  async run(config: WorkloadConfig): Promise<WorkloadResult> {
    validateWorkloadConfig(config);
    const keys = generateWorkloadKeys(config);
    const now = this.options.now ?? (() => performance.now());
    const start = now();
    if (!Number.isFinite(start)) throw new RangeError('Workload clock must be finite');

    let nextRequestIndex = 0;
    let successfulRequests = 0;
    let failedRequests = 0;
    const worker = async (): Promise<void> => {
      while (true) {
        const requestIndex = nextRequestIndex;
        nextRequestIndex += 1;
        if (requestIndex >= keys.length) return;

        try {
          await this.service.get(keys[requestIndex]!);
          successfulRequests += 1;
        } catch {
          failedRequests += 1;
        }
      }
    };

    const workerCount = Math.min(config.concurrency, config.requestCount);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    const end = now();
    if (!Number.isFinite(end) || end < start) {
      throw new RangeError('Workload clock must be finite and monotonic');
    }
    const durationMs = end - start;
    return {
      durationMs,
      successfulRequests,
      failedRequests,
      throughputRequestsPerSecond:
        durationMs === 0 ? 0 : (config.requestCount / durationMs) * 1000,
      metrics: this.metrics.snapshot(),
    };
  }
}
