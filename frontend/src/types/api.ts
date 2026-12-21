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

export interface CacheMetrics {
  cacheReadRequests: number
  cacheHits: number
  cacheMisses: number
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
