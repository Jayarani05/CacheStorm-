import type { HealthResponse, ReadinessResponse } from '../types/api'

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? '/api').replace(/\/+$/, '')

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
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
    throw new Error(`CacheStorm API returned HTTP ${response.status} for ${path}.`)
  }

  return response.json() as Promise<T>
}

export const api = {
  getHealth: (signal?: AbortSignal) => getJson<HealthResponse>('/health/', signal),
  getReadiness: (signal?: AbortSignal) => getJson<ReadinessResponse>('/ready/', signal),
}

export { apiBaseUrl }
