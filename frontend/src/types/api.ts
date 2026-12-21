export interface HealthResponse {
  success: true
  status: 'ok'
  timestamp: string
}

export interface ReadinessResponse {
  success: boolean
  status: 'ready' | 'not_ready'
  database: 'connected' | 'disconnected'
}

export type CachePolicy = 'lru' | 'lfu'
export type CacheOperationType = 'get' | 'set' | 'delete' | 'clear'

export type ExperimentType = 'workload' | 'stampede' | 'cluster-failure'
export type ExperimentPolicy = 'lru' | 'lfu' | 'none'
export interface WorkloadConfig { requestCount: number; keySpaceSize: number; concurrency: number; seed: number; distribution: 'sequential' | 'uniform' | 'hot-key'; hotKeyCount?: number; hotKeyRequestRatio?: number }
export interface StampedeConfig { scenario: 'cold-cache' | 'expired-entry'; requestCount: number; concurrency: number; databaseDelayMs: number; cacheTtlMs: number }
export interface ClusterConfig { nodes: string[]; virtualNodes: number; capacityPerNode: number; policy: ExperimentPolicy; ttlMs?: number; keySpaceSize: number; concurrency: number; requestsBeforeFailure: number; requestsDuringFailure: number; requestsAfterRecovery: number; failedNodeIds: string[]; recoveredNodeIds: string[] }
export interface ExperimentInput { name: string; type: ExperimentType; policy?: ExperimentPolicy; capacity?: number; ttlMs?: number; workload?: WorkloadConfig; stampede?: StampedeConfig; singleFlight?: boolean; cluster?: ClusterConfig }
export interface WorkloadResult { durationMs: number; successfulRequests: number; failedRequests: number; throughputRequestsPerSecond: number; metrics: CacheMetrics }
export interface StampedeResult { totalRequests: number; cacheHits: number; cacheMisses: number; databaseReadAttempts: number; coalescedRequests: number; databaseReadAmplification: number; requestLatency: CacheMetrics['latency']; executionDurationMs: number }
export interface ClusterNodeResult { id: string; status: string; keyCount: number; metrics: { cacheHits: number; cacheMisses: number; [key: string]: number } }
export interface ClusterResult { totalRequests: number; failureEvents: number; recoveryEvents: number; reroutedRequests: number; databaseFallbacks: number; databaseFailures: number; remappedKeys: number; recoveryDurationMs: number; cacheHits: number; cacheMisses: number; cacheHitRatio: number; cacheMissRatio: number; databaseReadAttempts: number; failedRequests: number; requestLatencyMs: number; nodeStats: ClusterNodeResult[] }
export interface ExperimentRecord { id: string; name: string; type: ExperimentType; policy: ExperimentPolicy; capacity: number; ttlMs?: number; seed?: number; config: { type: ExperimentType; workload?: WorkloadConfig; stampede?: StampedeConfig; cluster?: ClusterConfig; singleFlight?: boolean }; status: 'running' | 'completed' | 'failed'; metrics?: WorkloadResult | StampedeResult | ClusterResult; error?: string; createdAt: string; updatedAt: string }
export interface ExperimentHistory { success: true; items: ExperimentRecord[]; total: number; page: number; pageSize: number }

export interface CacheMetrics {
  cacheReadRequests: number
  cacheHits: number
  cacheMisses: number
  databaseReads?: number
  hitRatio: number
  missRatio: number
  cacheEvictions: number
  expiredEntries: number
  explicitDeletions: number
  requestCount: number
  latency: {
    sampleCount: number
    averageMs: number
    minimumMs: number
    maximumMs: number
    p95Ms: number
    p99Ms: number
  }
  cache: {
    size: number
    capacity: number
    capacityUtilization: number
  }
}

export interface CacheEntry {
  key: string
  value: unknown
  expiresAt?: number
  expired: boolean
}

export interface CacheSession {
  id: string
  capacity: number
  policy: CachePolicy
  ttlMs?: number
  createdAt: string
  entries: CacheEntry[]
  metrics: CacheMetrics
}

export interface CacheOperationResult {
  type: CacheOperationType
  key?: string
  hit?: boolean
  value?: unknown
  deleted?: boolean
  cleared?: boolean
}
