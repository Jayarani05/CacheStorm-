import type {
  CacheOperationResult,
  CachePolicy,
  CacheSession,
  HealthResponse,
  ReadinessResponse,
  ExperimentInput,
  ExperimentRecord,
  ExperimentHistory,
} from '../types/api'

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? '/api').replace(/\/+$/, '')

async function getJson<T>(path: string, signal?: AbortSignal, allowUnavailable = false): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${apiBaseUrl}${path}`, { signal })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new Error(
      'Unable to reach the CacheStorm API. Check the backend connection and try again.',
      { cause: error },
    )
  }

  if (!response.ok) {
    if (allowUnavailable && response.status === 503) {
      const payload = await response.json() as { success?: boolean }
      if (payload.success === false) return payload as T
    }
    throw new Error(`CacheStorm API returned HTTP ${response.status} for ${path}.`)
  }

  return response.json() as Promise<T>
}

async function sendJson<T>(path: string, method: 'POST' | 'DELETE', body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch (error) {
    throw new Error('Unable to reach the CacheStorm API. Check the backend connection and try again.', { cause: error })
  }

  if (!response.ok) {
    let message = `CacheStorm API returned HTTP ${response.status}.`
    try {
      const payload = await response.json() as { error?: string }
      if (payload.error) message = payload.error
    } catch (error) {
      if (error instanceof SyntaxError) {
        // Keep the HTTP status message when the server does not return JSON.
      } else {
        throw error
      }
    }
    throw new Error(message)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export const api = {
  getHealth: (signal?: AbortSignal) => getJson<HealthResponse>('/health/', signal),
  getReadiness: (signal?: AbortSignal) => getJson<ReadinessResponse>('/ready/', signal, true),
  createCacheSession: (input: { capacity: number; policy: CachePolicy; ttlMs?: number }) =>
    sendJson<{ success: true; session: CacheSession }>('/cache-sessions', 'POST', input),
  getCacheSession: (id: string) =>
    getJson<{ success: true; session: CacheSession }>(`/cache-sessions/${encodeURIComponent(id)}`),
  operateCacheSession: (id: string, operation: CacheOperationResult) =>
    sendJson<{
      success: true
      operation: CacheOperationResult
      session: CacheSession
    }>(`/cache-sessions/${encodeURIComponent(id)}/operations`, 'POST', operation),
  deleteCacheSession: (id: string) =>
    sendJson<void>(`/cache-sessions/${encodeURIComponent(id)}`, 'DELETE'),
  createExperiment: (input: ExperimentInput) =>
    sendJson<{ success: true; experiment: ExperimentRecord }>('/experiments', 'POST', input),
  getExperiments: (params: { page: number; pageSize: number; type?: string; status?: string; policy?: string }) => {
    const query = new URLSearchParams()
    Object.entries(params).forEach(([key, value]) => { if (value) query.set(key, String(value)) })
    return getJson<ExperimentHistory>(`/experiments?${query.toString()}`)
  },
  getExperiment: (id: string) => getJson<{ success: true; experiment: ExperimentRecord }>(`/experiments/${encodeURIComponent(id)}`),
  deleteExperiment: (id: string) => sendJson<void>(`/experiments/${encodeURIComponent(id)}`, 'DELETE'),
}

export { apiBaseUrl }
