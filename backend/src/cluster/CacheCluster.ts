import { Cache } from '../cache/Cache.js';
import { LfuEvictionPolicy } from '../cache/LfuEvictionPolicy.js';
import { LruEvictionPolicy } from '../cache/LruEvictionPolicy.js';
import type { MetricsSnapshot } from '../metrics/MetricsCollector.js';
import { MetricsCollector } from '../metrics/MetricsCollector.js';
import { ConsistentHashRing, type HashFunction } from './ConsistentHashRing.js';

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
  metrics: MetricsSnapshot;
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
}

export class CacheCluster<V> {
  private readonly ring: ConsistentHashRing;
  private readonly nodes = new Map<string, ClusterNode<V>>();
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
  }

  addNode(config: string | ClusterNodeConfig, sampleKeys: readonly string[] = []): KeyRemappingResult {
    const normalized = typeof config === 'string' ? { id: config } : config;
    if (this.nodes.has(normalized.id)) throw new Error(`Node ${normalized.id} already exists`);
    const before = this.captureOwners(sampleKeys);
    const node: ClusterNode<V> = this.createNode(normalized);
    this.ring.addNode(normalized.id);
    this.nodes.set(normalized.id, node);
    return this.measureChanges(before, sampleKeys);
  }

  removeNode(nodeId: string, sampleKeys: readonly string[] = []): KeyRemappingResult {
    const before = this.captureOwners(sampleKeys);
    if (!this.nodes.has(nodeId)) throw new Error(`Node ${nodeId} does not exist`);
    this.ring.removeNode(nodeId);
    this.nodes.delete(nodeId);
    return this.measureChanges(before, sampleKeys);
  }

  getNodeForKey(key: string): string | undefined {
    return this.ring.locate(key);
  }

  get(key: string): V | undefined {
    const nodeId = this.ring.locate(key);
    if (!nodeId) return undefined;
    return this.nodes.get(nodeId)!.cache.get(key);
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
        metrics: metrics.snapshot(),
      };
    }).sort((left, right) => left.id.localeCompare(right.id));
  }

  get nodeCount(): number {
    return this.nodes.size;
  }

  private createNode(config: ClusterNodeConfig): ClusterNode<V> {
    const capacity = config.capacity ?? this.options.defaultCapacity;
    const policy = config.policy ?? this.options.defaultPolicy;
    const ttlMs = config.ttlMs ?? this.options.defaultTtlMs;
    const metrics = new MetricsCollector();
    const evictionPolicy = policy === 'lru'
      ? new LruEvictionPolicy<string>()
      : policy === 'lfu'
        ? new LfuEvictionPolicy<string>()
        : undefined;
    return {
      config: { id: config.id, capacity, policy, ttlMs },
      cache: new Cache({
        maxEntries: capacity,
        evictionPolicy,
        defaultTtlMs: ttlMs,
        metrics,
      }),
      metrics,
    };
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
