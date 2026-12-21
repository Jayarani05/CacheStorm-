import { randomUUID } from 'node:crypto';
import { Cache } from './Cache.js';
import { LfuEvictionPolicy } from './LfuEvictionPolicy.js';
import { LruEvictionPolicy } from './LruEvictionPolicy.js';
import { MetricsCollector, type MetricsSnapshot } from '../metrics/MetricsCollector.js';

export type ExplorerPolicy = 'lru' | 'lfu';
export type ExplorerOperationType = 'get' | 'set' | 'delete' | 'clear';

export interface CreateCacheSessionInput {
  capacity: number;
  policy: ExplorerPolicy;
  ttlMs?: number;
}

export interface CacheExplorerOperationInput {
  type: ExplorerOperationType;
  key?: string;
  value?: unknown;
}

export interface CacheExplorerEntry {
  key: string;
  value: unknown;
  expiresAt?: number;
  expired: boolean;
}

export interface CacheSessionSnapshot {
  id: string;
  capacity: number;
  policy: ExplorerPolicy;
  ttlMs?: number;
  createdAt: string;
  entries: CacheExplorerEntry[];
  metrics: MetricsSnapshot;
}

export interface CacheExplorerOperationResult {
  type: ExplorerOperationType;
  key?: string;
  hit?: boolean;
  value?: unknown;
  deleted?: boolean;
  cleared?: boolean;
}

interface CacheSession {
  id: string;
  capacity: number;
  policy: ExplorerPolicy;
  ttlMs?: number;
  createdAt: number;
  lastAccessedAt: number;
  cache: Cache<string, unknown>;
  metrics: MetricsCollector;
}

export class CacheExplorerError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'CacheExplorerError';
  }
}

export const MAX_CACHE_EXPLORER_SESSIONS = 100;
export const CACHE_EXPLORER_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
export const MAX_EXPLORER_CAPACITY = 500;
export const MAX_CACHE_EXPLORER_TOTAL_CAPACITY = 5_000;
export const MAX_EXPLORER_TTL_MS = 86_400_000;
export const MAX_EXPLORER_KEY_LENGTH = 256;
export const MAX_EXPLORER_VALUE_BYTES = 8 * 1024;

export class CacheExplorerService {
  private readonly sessions = new Map<string, CacheSession>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly createId: () => string = randomUUID,
  ) {}

  create(input: CreateCacheSessionInput): CacheSessionSnapshot {
    this.pruneExpiredSessions();
    if (!input || !Number.isSafeInteger(input.capacity) ||
        input.capacity < 1 || input.capacity > MAX_EXPLORER_CAPACITY) {
      throw new CacheExplorerError(`capacity must be an integer between 1 and ${MAX_EXPLORER_CAPACITY}`, 400);
    }
    if (input.policy !== 'lru' && input.policy !== 'lfu') {
      throw new CacheExplorerError('policy must be lru or lfu', 400);
    }
    if (input.ttlMs !== undefined &&
        (!Number.isSafeInteger(input.ttlMs) || input.ttlMs < 1 || input.ttlMs > MAX_EXPLORER_TTL_MS)) {
      throw new CacheExplorerError(`ttlMs must be between 1 and ${MAX_EXPLORER_TTL_MS}`, 400);
    }
    if (this.sessions.size >= MAX_CACHE_EXPLORER_SESSIONS) {
      throw new CacheExplorerError('Maximum active cache sessions reached', 429);
    }
    const allocatedCapacity = Array.from(this.sessions.values())
      .reduce((total, session) => total + session.capacity, 0);
    if (allocatedCapacity + input.capacity > MAX_CACHE_EXPLORER_TOTAL_CAPACITY) {
      throw new CacheExplorerError('Maximum total cache session capacity reached', 429);
    }
    const now = this.readTime();
    let cache: Cache<string, unknown>;
    const metrics = new MetricsCollector();
    const evictionPolicy = input.policy === 'lru'
      ? new LruEvictionPolicy<string>()
      : new LfuEvictionPolicy<string>();
    cache = new Cache<string, unknown>({
      maxEntries: input.capacity,
      evictionPolicy,
      defaultTtlMs: input.ttlMs,
      metrics,
      now: this.now,
    });
    const id = this.createId();
    if (this.sessions.has(id)) throw new CacheExplorerError('Cache session id collision', 500);
    const session: CacheSession = {
      id,
      capacity: input.capacity,
      policy: input.policy,
      ttlMs: input.ttlMs,
      createdAt: now,
      lastAccessedAt: now,
      cache,
      metrics,
    };
    this.sessions.set(session.id, session);
    return this.snapshot(session);
  }

  inspect(id: string): CacheSessionSnapshot {
    const session = this.getSession(id);
    return this.snapshot(session);
  }

  operate(id: string, input: CacheExplorerOperationInput): {
    operation: CacheExplorerOperationResult;
    session: CacheSessionSnapshot;
  } {
    const session = this.getSession(id);
    this.validateOperation(input);
    const requestStart = session.metrics.recordRequestStart();
    let operation: CacheExplorerOperationResult;
    try {
      switch (input.type) {
        case 'get': {
          const result = session.cache.lookup(input.key!);
          operation = { type: 'get', key: input.key, hit: result.hit };
          if (result.hit) operation.value = result.value;
          break;
        }
        case 'set':
          session.cache.set(input.key!, input.value);
          operation = { type: 'set', key: input.key };
          break;
        case 'delete':
          operation = { type: 'delete', key: input.key, deleted: session.cache.delete(input.key!) };
          break;
        case 'clear':
          session.cache.clear();
          operation = { type: 'clear', cleared: true };
          break;
      }
    } finally {
      session.metrics.recordRequestEnd(requestStart);
    }
    return { operation, session: this.snapshot(session) };
  }

  delete(id: string): void {
    if (!this.sessions.delete(id)) throw new CacheExplorerError('Cache session was not found', 404);
  }

  private validateOperation(input: CacheExplorerOperationInput): void {
    if (!input || !['get', 'set', 'delete', 'clear'].includes(input.type)) {
      throw new CacheExplorerError('type must be get, set, delete, or clear', 400);
    }
    if (input.type === 'clear') return;
    if (typeof input.key !== 'string' || input.key.length < 1 ||
        input.key.length > MAX_EXPLORER_KEY_LENGTH) {
      throw new CacheExplorerError(`key must contain 1 to ${MAX_EXPLORER_KEY_LENGTH} characters`, 400);
    }
    if (input.type !== 'set') return;
    let serialized: string | undefined;
    try {
      serialized = JSON.stringify(input.value);
    } catch (error) {
      throw new CacheExplorerError(
        `value must be JSON serializable: ${error instanceof Error ? error.message : 'serialization failed'}`,
        400,
      );
    }
    if (serialized === undefined) {
      throw new CacheExplorerError('value must be JSON serializable', 400);
    }
    if (new TextEncoder().encode(serialized).byteLength > MAX_EXPLORER_VALUE_BYTES) {
      throw new CacheExplorerError(`value must serialize to at most ${MAX_EXPLORER_VALUE_BYTES} bytes`, 400);
    }
  }

  private getSession(id: string): CacheSession {
    this.pruneExpiredSessions();
    const session = this.sessions.get(id);
    if (!session) throw new CacheExplorerError('Cache session was not found', 404);
    session.lastAccessedAt = this.readTime();
    return session;
  }

  private snapshot(session: CacheSession): CacheSessionSnapshot {
    return {
      id: session.id,
      capacity: session.capacity,
      policy: session.policy,
      ttlMs: session.ttlMs,
      createdAt: new Date(session.createdAt).toISOString(),
      entries: session.cache.inspect().map((entry) => ({
        key: entry.key,
        value: entry.value,
        expiresAt: entry.expiresAt,
        expired: entry.expired,
      })),
      metrics: session.metrics.snapshot(),
    };
  }

  private pruneExpiredSessions(): void {
    const now = this.readTime();
    for (const [id, session] of this.sessions) {
      if (now - session.lastAccessedAt >= CACHE_EXPLORER_IDLE_TIMEOUT_MS) {
        this.sessions.delete(id);
      }
    }
  }

  private readTime(): number {
    const now = this.now();
    if (!Number.isFinite(now)) throw new RangeError('Clock must return a finite number');
    return now;
  }
}
