import { Cache, CacheCapacityError } from '../cache/Cache.js';
import { LfuEvictionPolicy } from '../cache/LfuEvictionPolicy.js';
import { LruEvictionPolicy } from '../cache/LruEvictionPolicy.js';
import type { MetricsSnapshot } from '../metrics/MetricsCollector.js';
import { MetricsCollector } from '../metrics/MetricsCollector.js';
import type { CacheRepository } from '../database/repositories/CacheEntryRepository.js';
import { ConsistentHashRing, type HashFunction } from './ConsistentHashRing.js';
import { performance } from 'node:perf_hooks';

export type ClusterEvictionPolicy = 'lru' | 'lfu' | 'none';

export interface ClusterNodeConfig {
  id: string;
  capacity?: number;
  policy?: ClusterEvictionPolicy;
  ttlMs?: number;
}

export interface CacheClusterOptions {
  virtualNodes?: number;
  hash?: HashFunction;
  defaultCapacity?: number;
  defaultPolicy?: ClusterEvictionPolicy;
  defaultTtlMs?: number;
}

export interface ClusterNodeStats {
  id: string;
  keyCount: number;
  capacity: number;
  capacityUtilization: number;
  policy: ClusterEvictionPolicy;
  healthy: boolean;
  metrics: MetricsSnapshot;
}

export interface ClusterFailureMetrics {
  failureEvents: number;
  recoveryEvents: number;
  reroutedRequests: number;
  databaseFallbacks: number;
  databaseFailures: number;
  cacheMissesWithoutNodes: number;
  remappedKeys: number;
  recoveryDurationMs: number;
}

export interface KeyRemappingResult {
  keysMeasured: number;
  remappedKeys: number;
  remappingRatio: number;
}

interface ClusterNode<V> {
  config: ClusterNodeConfig & { capacity: number; policy: ClusterEvictionPolicy };
  cache: Cache<string, V>;
  metrics: MetricsCollector;
  healthy: boolean;
}

export class CacheCluster<V> {
  private readonly ring: ConsistentHashRing;
  private readonly placementRing: ConsistentHashRing;
  private readonly nodes = new Map<string, ClusterNode<V>>();
  private readonly failureMetrics: ClusterFailureMetrics = {
    failureEvents: 0,
    recoveryEvents: 0,
    reroutedRequests: 0,
    databaseFallbacks: 0,
    databaseFailures: 0,
    cacheMissesWithoutNodes: 0,
    remappedKeys: 0,
    recoveryDurationMs: 0,
  };
  private readonly options: Required<Pick<CacheClusterOptions, 'defaultCapacity' | 'defaultPolicy'>> &
    Pick<CacheClusterOptions, 'defaultTtlMs'>;

  constructor(options: CacheClusterOptions = {}) {
    this.options = {
      defaultCapacity: options.defaultCapacity ?? 1_000,
      defaultPolicy: options.defaultPolicy ?? 'lru',
      defaultTtlMs: options.defaultTtlMs,
    };
    if (!Number.isSafeInteger(this.options.defaultCapacity) || this.options.defaultCapacity < 1) {
      throw new RangeError('defaultCapacity must be a positive safe integer');
    }
    this.ring = new ConsistentHashRing({
      virtualNodes: options.virtualNodes,
      hash: options.hash,
    });
    this.placementRing = new ConsistentHashRing({
      virtualNodes: options.virtualNodes,
      hash: options.hash,
    });
  }

  addNode(config: string | ClusterNodeConfig, sampleKeys: readonly string[] = []): KeyRemappingResult {
    const normalized = typeof config === 'string' ? { id: config } : config;
    if (this.nodes.has(normalized.id)) throw new Error(`Node ${normalized.id} already exists`);
    const before = this.captureOwners(sampleKeys);
    const node: ClusterNode<V> = this.createNode(normalized);
    this.ring.addNode(normalized.id);
    this.placementRing.addNode(normalized.id);
    this.nodes.set(normalized.id, node);
    return this.measureChanges(before, sampleKeys);
  }

  removeNode(nodeId: string, sampleKeys: readonly string[] = []): KeyRemappingResult {
    if (!this.nodes.has(nodeId)) throw new Error(`Node ${nodeId} does not exist`);
    const before = this.captureOwners(sampleKeys);
    this.ring.removeNode(nodeId);
    this.placementRing.removeNode(nodeId);
    this.nodes.delete(nodeId);
    return this.measureChanges(before, sampleKeys);
  }

  failNode(nodeId: string, sampleKeys: readonly string[] = []): KeyRemappingResult {
    const node = this.nodes.get(nodeId);
    if (!node) throw new Error(`Node ${nodeId} does not exist`);
    if (!node.healthy) throw new Error(`Node ${nodeId} is already failed`);
    const before = this.captureOwners(sampleKeys);
    node.healthy = false;
    this.ring.removeNode(nodeId);
    const remapping = this.measureChanges(before, sampleKeys);
    this.failureMetrics.failureEvents += 1;
    this.failureMetrics.remappedKeys += remapping.remappedKeys;
    return remapping;
  }

  recoverNode(nodeId: string, sampleKeys: readonly string[] = []): {
    remapping: KeyRemappingResult;
    recoveryDurationMs: number;
  } {
    const node = this.nodes.get(nodeId);
    if (!node) throw new Error(`Node ${nodeId} does not exist`);
    if (node.healthy) throw new Error(`Node ${nodeId} is already healthy`);
    const start = performance.now();
    const before = this.captureOwners(sampleKeys);
    node.cache = this.createCache(node.config, node.metrics);
    this.ring.addNode(nodeId);
    node.healthy = true;
    const remapping = this.measureChanges(before, sampleKeys);
    const recoveryDurationMs = performance.now() - start;
    this.failureMetrics.recoveryEvents += 1;
    this.failureMetrics.remappedKeys += remapping.remappedKeys;
    this.failureMetrics.recoveryDurationMs += recoveryDurationMs;
    return { remapping, recoveryDurationMs };
  }

  getNodeForKey(key: string): string | undefined {
    return this.ring.locate(key);
  }

  get(key: string): V | undefined {
    const nodeId = this.ring.locate(key);
    if (!nodeId) return undefined;
    return this.nodes.get(nodeId)!.cache.get(key);
  }

  async getWithRepository(key: string, repository: CacheRepository<V>): Promise<V | undefined> {
    const preferredNode = this.placementRing.locate(key);
    const activeNode = this.ring.locate(key);
    if (activeNode && activeNode !== preferredNode) {
      this.failureMetrics.reroutedRequests += 1;
    }

    if (activeNode) {
      const node = this.nodes.get(activeNode)!;
      const cached = node.cache.lookup(key);
      if (cached.hit) return cached.value;
    } else {
      this.failureMetrics.cacheMissesWithoutNodes += 1;
    }

    this.failureMetrics.databaseFallbacks += 1;
    let result;
    try {
      result = await repository.find(key);
    } catch (error) {
      this.failureMetrics.databaseFailures += 1;
      throw error;
    }
    if (!result.found) return undefined;
    if (activeNode) {
      try {
        this.nodes.get(activeNode)!.cache.set(key, result.value);
      } catch (error) {
        if (!(error instanceof CacheCapacityError)) throw error;
      }
    }
    return result.value;
  }

  set(key: string, value: V): void {
    const nodeId = this.ring.locate(key);
    if (!nodeId) throw new Error('Cannot set a cache value when the cluster has no nodes');
    this.nodes.get(nodeId)!.cache.set(key, value);
  }

  getNodeStats(): ClusterNodeStats[] {
    return [...this.nodes.values()].map(({ config, cache, metrics }) => {
      const keyCount = cache.size();
      return {
        id: config.id,
        keyCount,
        capacity: config.capacity,
        capacityUtilization: keyCount / config.capacity,
        policy: config.policy,
        healthy: this.nodes.get(config.id)!.healthy,
        metrics: metrics.snapshot(),
      };
    }).sort((left, right) => left.id.localeCompare(right.id));
  }

  get nodeCount(): number {
    return this.nodes.size;
  }

  get failureSnapshot(): ClusterFailureMetrics {
    return { ...this.failureMetrics };
  }

  private createNode(config: ClusterNodeConfig): ClusterNode<V> {
    const capacity = config.capacity ?? this.options.defaultCapacity;
    const policy = config.policy ?? this.options.defaultPolicy;
    const ttlMs = config.ttlMs ?? this.options.defaultTtlMs;
    const metrics = new MetricsCollector();
    const cache = this.createCache({ id: config.id, capacity, policy, ttlMs }, metrics);
    return {
      config: { id: config.id, capacity, policy, ttlMs },
      cache,
      metrics,
      healthy: true,
    };
  }

  private createCache(
    config: ClusterNodeConfig & { capacity: number; policy: ClusterEvictionPolicy },
    metrics: MetricsCollector,
  ): Cache<string, V> {
    const evictionPolicy = config.policy === 'lru'
      ? new LruEvictionPolicy<string>()
      : config.policy === 'lfu'
        ? new LfuEvictionPolicy<string>()
        : undefined;
    return new Cache({
      maxEntries: config.capacity,
      evictionPolicy,
      defaultTtlMs: config.ttlMs,
      metrics,
    });
  }

  private captureOwners(keys: readonly string[]): Map<string, string | undefined> {
    return new Map(keys.map((key) => [key, this.ring.locate(key)]));
  }

  private measureChanges(
    before: Map<string, string | undefined>,
    keys: readonly string[],
  ): KeyRemappingResult {
    let remappedKeys = 0;
    for (const key of keys) {
      if (before.get(key) !== this.ring.locate(key)) remappedKeys += 1;
    }
    return {
      keysMeasured: keys.length,
      remappedKeys,
      remappingRatio: keys.length === 0 ? 0 : remappedKeys / keys.length,
    };
  }
}
