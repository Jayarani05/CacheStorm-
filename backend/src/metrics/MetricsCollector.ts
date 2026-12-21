import { performance } from 'node:perf_hooks';

export interface CacheStateSnapshot {
  size: number;
  capacity: number;
  capacityUtilization: number;
}

export interface MetricsSnapshot {
  cacheReadRequests: number;
  cacheHits: number;
  cacheMisses: number;
  hitRatio: number;
  missRatio: number;
  cacheEvictions: number;
  expiredEntries: number;
  explicitDeletions: number;
  databaseReads: number;
  databaseWrites: number;
  databaseFailures: number;
  coalescedRequests: number;
  requestCount: number;
  latency: {
    sampleCount: number;
    averageMs: number;
    minimumMs: number;
    maximumMs: number;
    p95Ms: number;
    p99Ms: number;
  };
  cache: CacheStateSnapshot;
}

export interface MetricsCollectorOptions {
  maxLatencySamples?: number;
  now?: () => number;
  cacheState?: () => CacheStateSnapshot;
}

type CounterName =
  | 'cacheReadRequests'
  | 'cacheHits'
  | 'cacheMisses'
  | 'cacheEvictions'
  | 'expiredEntries'
  | 'explicitDeletions'
  | 'databaseReads'
  | 'databaseWrites'
  | 'databaseFailures'
  | 'coalescedRequests'
  | 'requestCount';

const counterNames: readonly CounterName[] = [
  'cacheReadRequests',
  'cacheHits',
  'cacheMisses',
  'cacheEvictions',
  'expiredEntries',
  'explicitDeletions',
  'databaseReads',
  'databaseWrites',
  'databaseFailures',
  'coalescedRequests',
  'requestCount',
];

export class MetricsCollector {
  private readonly counters: Record<CounterName, number> = {
    cacheReadRequests: 0,
    cacheHits: 0,
    cacheMisses: 0,
    cacheEvictions: 0,
    expiredEntries: 0,
    explicitDeletions: 0,
    databaseReads: 0,
    databaseWrites: 0,
    databaseFailures: 0,
    coalescedRequests: 0,
    requestCount: 0,
  };
  private readonly samples: number[];
  private sampleCount = 0;
  private sampleCursor = 0;
  private readonly now: () => number;
  private cacheState: () => CacheStateSnapshot;
  private lastTime = Number.NEGATIVE_INFINITY;

  constructor(options: MetricsCollectorOptions = {}) {
    const maxLatencySamples = options.maxLatencySamples ?? 1024;
    if (!Number.isSafeInteger(maxLatencySamples) || maxLatencySamples <= 0) {
      throw new RangeError('maxLatencySamples must be a positive safe integer');
    }

    this.samples = new Array<number>(maxLatencySamples);
    this.now = options.now ?? (() => performance.now());
    this.cacheState = options.cacheState ?? (() => ({
      size: 0,
      capacity: 0,
      capacityUtilization: 0,
    }));
  }

  setCacheStateProvider(provider: () => CacheStateSnapshot): void {
    this.cacheState = provider;
  }

  increment(name: CounterName, amount = 1): void {
    if (!Number.isFinite(amount) || amount < 0) {
      throw new RangeError('Metric increments must be finite and non-negative');
    }
    this.counters[name] += amount;
  }

  recordCacheRead(hit: boolean): void {
    this.increment('cacheReadRequests');
    this.increment(hit ? 'cacheHits' : 'cacheMisses');
  }

  recordRequestStart(): number {
    const now = this.readClock();
    this.increment('requestCount');
    return now;
  }

  recordRequestEnd(startTime: number): void {
    const elapsed = this.readClock() - startTime;
    if (!Number.isFinite(elapsed) || elapsed < 0) {
      throw new RangeError('Monotonic clock moved backwards');
    }
    this.samples[this.sampleCursor] = elapsed;
    this.sampleCursor = (this.sampleCursor + 1) % this.samples.length;
    this.sampleCount = Math.min(this.sampleCount + 1, this.samples.length);
  }

  snapshot(): MetricsSnapshot {
    const latencySamples = this.samples.slice(0, this.sampleCount).sort((a, b) => a - b);
    const latencyCount = latencySamples.length;
    const sum = latencySamples.reduce((total, sample) => total + sample, 0);
    const cache = this.cacheState();

    return {
      ...this.counters,
      hitRatio: this.counters.cacheReadRequests === 0
        ? 0
        : this.counters.cacheHits / this.counters.cacheReadRequests,
      missRatio: this.counters.cacheReadRequests === 0
        ? 0
        : this.counters.cacheMisses / this.counters.cacheReadRequests,
      latency: {
        sampleCount: latencyCount,
        averageMs: latencyCount === 0 ? 0 : sum / latencyCount,
        minimumMs: latencyCount === 0 ? 0 : latencySamples[0]!,
        maximumMs: latencyCount === 0 ? 0 : latencySamples[latencyCount - 1]!,
        p95Ms: this.percentile(latencySamples, 0.95),
        p99Ms: this.percentile(latencySamples, 0.99),
      },
      cache,
    };
  }

  reset(): void {
    for (const name of counterNames) {
      this.counters[name] = 0;
    }
    this.samples.fill(0);
    this.sampleCount = 0;
    this.sampleCursor = 0;
  }

  private percentile(sortedSamples: number[], percentile: number): number {
    if (sortedSamples.length === 0) return 0;
    const rank = Math.ceil(percentile * sortedSamples.length);
    return sortedSamples[rank - 1]!;
  }

  private readClock(): number {
    const now = this.now();
    if (!Number.isFinite(now) || now < this.lastTime) {
      throw new RangeError('Metrics clock must be finite and monotonic');
    }
    this.lastTime = now;
    return now;
  }
}
