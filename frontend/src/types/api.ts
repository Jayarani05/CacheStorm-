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
