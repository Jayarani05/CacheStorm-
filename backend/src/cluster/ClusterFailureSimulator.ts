import { performance } from 'node:perf_hooks';
import type { CacheRead, CacheRepository } from '../database/repositories/CacheEntryRepository.js';
import type { ClusterEvictionPolicy } from './CacheCluster.js';
import { CacheCluster } from './CacheCluster.js';

export interface ClusterFailureConfig {
  nodes: string[];
  virtualNodes: number;
  capacityPerNode: number;
  policy: ClusterEvictionPolicy;
  ttlMs?: number;
  keySpaceSize: number;
  concurrency: number;
  requestsBeforeFailure: number;
  requestsDuringFailure: number;
  requestsAfterRecovery: number;
  failedNodeIds: string[];
  recoveredNodeIds: string[];
}

export interface ClusterFailureResult {
  totalRequests: number;
  failureEvents: number;
  recoveryEvents: number;
  reroutedRequests: number;
  databaseFallbacks: number;
  databaseFailures: number;
  remappedKeys: number;
  recoveryDurationMs: number;
  cacheHits: number;
  cacheMisses: number;
  cacheHitRatio: number;
  cacheMissRatio: number;
  databaseReadAttempts: number;
  failedRequests: number;
  requestLatencyMs: number;
  nodeStats: ReturnType<CacheCluster<string>['getNodeStats']>;
}

export interface ClusterFailureSimulatorOptions<V> {
  repository?: CacheRepository<V>;
  valueForKey?: (key: string) => V;
  now?: () => number;
}

export const MAX_CLUSTER_NODES = 32;
export const MAX_CLUSTER_FAILURE_REQUESTS = 10_000;

export const validateClusterFailureConfig = (config: ClusterFailureConfig): void => {
  if (!Array.isArray(config.nodes) || config.nodes.length < 1 ||
      config.nodes.length > MAX_CLUSTER_NODES || new Set(config.nodes).size !== config.nodes.length ||
      config.nodes.some((node) => typeof node !== 'string' || node.trim() === '')) {
    throw new RangeError(`nodes must contain 1 to ${MAX_CLUSTER_NODES} unique non-empty ids`);
  }
  if (!Number.isSafeInteger(config.virtualNodes) || config.virtualNodes < 1 || config.virtualNodes > 10_000) {
    throw new RangeError('virtualNodes must be between 1 and 10000');
  }
  if (!Number.isSafeInteger(config.capacityPerNode) || config.capacityPerNode < 1 || config.capacityPerNode > 100_000) {
    throw new RangeError('capacityPerNode must be between 1 and 100000');
  }
  if (!['lru', 'lfu', 'none'].includes(config.policy)) {
    throw new RangeError('policy must be lru, lfu, or none');
  }
  if (config.ttlMs !== undefined && (!Number.isFinite(config.ttlMs) || config.ttlMs <= 0 || config.ttlMs > 86_400_000)) {
    throw new RangeError('ttlMs must be greater than 0 and at most 86400000');
  }
  if (!Number.isSafeInteger(config.keySpaceSize) || config.keySpaceSize < 1 || config.keySpaceSize > 10_000) {
    throw new RangeError('keySpaceSize must be between 1 and 10000');
  }
  if (!Number.isSafeInteger(config.concurrency) || config.concurrency < 1 || config.concurrency > 128) {
    throw new RangeError('concurrency must be between 1 and 128');
  }
  const phases = [
    config.requestsBeforeFailure,
    config.requestsDuringFailure,
    config.requestsAfterRecovery,
  ];
  if (phases.some((count) => !Number.isSafeInteger(count) || count < 0) ||
      phases.reduce((total, count) => total + count, 0) < 1 ||
      phases.reduce((total, count) => total + count, 0) > MAX_CLUSTER_FAILURE_REQUESTS) {
    throw new RangeError(`phase request counts must total between 1 and ${MAX_CLUSTER_FAILURE_REQUESTS}`);
  }
  if (!Array.isArray(config.failedNodeIds) ||
      config.failedNodeIds.some((id) => !config.nodes.includes(id)) ||
      new Set(config.failedNodeIds).size !== config.failedNodeIds.length) {
    throw new RangeError('failedNodeIds must be unique configured node ids');
  }
  if (!Array.isArray(config.recoveredNodeIds) ||
      config.recoveredNodeIds.some((id) => !config.failedNodeIds.includes(id)) ||
      new Set(config.recoveredNodeIds).size !== config.recoveredNodeIds.length) {
    throw new RangeError('recoveredNodeIds must be unique ids from failedNodeIds');
  }
};

class FixtureRepository<V> implements CacheRepository<V> {
  reads = 0;
  constructor(private readonly valueForKey: (key: string) => V) {}
  async find(key: string): Promise<CacheRead<V>> {
    this.reads += 1;
    return { found: true, value: this.valueForKey(key) };
  }
  async put(): Promise<void> {}
  async delete(): Promise<void> {}
}

export class ClusterFailureSimulator<V = string> {
  constructor(private readonly options: ClusterFailureSimulatorOptions<V> = {}) {}

  async run(config: ClusterFailureConfig): Promise<ClusterFailureResult> {
    validateClusterFailureConfig(config);
    const repository = this.options.repository ??
      new FixtureRepository(this.options.valueForKey ?? ((key) => `value:${key}` as V));
    const cluster = new CacheCluster<V>({
      virtualNodes: config.virtualNodes,
      defaultCapacity: config.capacityPerNode,
      defaultPolicy: config.policy,
      defaultTtlMs: config.ttlMs,
    });
    const keys = Array.from({ length: config.keySpaceSize }, (_, index) => `cluster-key:${index}`);
    for (const id of config.nodes) cluster.addNode(id, keys);

    const now = this.options.now ?? (() => performance.now());
    const started = now();
    if (!Number.isFinite(started)) throw new RangeError('Simulator clock must be finite');
    let requestIndex = 0;
    let requestLatencyMs = 0;
    let failedRequests = 0;

    const executeRequests = async (count: number): Promise<void> => {
      let next = 0;
      const worker = async (): Promise<void> => {
        while (true) {
          const index = next++;
          if (index >= count) return;
          const key = keys[requestIndex++ % keys.length]!;
          const requestStart = now();
          try {
            await cluster.getWithRepository(key, repository);
          } catch {
            failedRequests += 1;
          } finally {
            requestLatencyMs += now() - requestStart;
          }
        }
      };
      await Promise.all(Array.from(
        { length: Math.min(count, config.concurrency) },
        () => worker(),
      ));
    };

    await executeRequests(config.requestsBeforeFailure);
    const remappingKeys = keys;
    for (const id of config.failedNodeIds) cluster.failNode(id, remappingKeys);
    await executeRequests(config.requestsDuringFailure);
    let recoveryDurationMs = 0;
    for (const id of config.recoveredNodeIds) {
      const recovery = cluster.recoverNode(id, remappingKeys);
      recoveryDurationMs += recovery.recoveryDurationMs;
    }
    await executeRequests(config.requestsAfterRecovery);

    const ended = now();
    if (!Number.isFinite(ended) || ended < started) {
      throw new RangeError('Simulator clock must be finite and monotonic');
    }
    const nodeStats = cluster.getNodeStats();
    const cacheHits = nodeStats.reduce((total, node) => total + node.metrics.cacheHits, 0);
    const failureMetrics = cluster.failureSnapshot;
    const cacheMisses = nodeStats.reduce((total, node) => total + node.metrics.cacheMisses, 0) +
      failureMetrics.cacheMissesWithoutNodes;
    const reads = cacheHits + cacheMisses;
    return {
      totalRequests: config.requestsBeforeFailure +
        config.requestsDuringFailure + config.requestsAfterRecovery,
      failureEvents: failureMetrics.failureEvents,
      recoveryEvents: failureMetrics.recoveryEvents,
      reroutedRequests: failureMetrics.reroutedRequests,
      databaseFallbacks: failureMetrics.databaseFallbacks,
      databaseFailures: failureMetrics.databaseFailures,
      remappedKeys: failureMetrics.remappedKeys,
      recoveryDurationMs,
      cacheHits,
      cacheMisses,
      cacheHitRatio: reads === 0 ? 0 : cacheHits / reads,
      cacheMissRatio: reads === 0 ? 0 : cacheMisses / reads,
      databaseReadAttempts: failureMetrics.databaseFallbacks,
      failedRequests,
      requestLatencyMs,
      nodeStats,
    };
  }
}
