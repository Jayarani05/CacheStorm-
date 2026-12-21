import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import type { HealthResponse, ReadinessResponse } from '../types/api'

const POLL_INTERVAL_MS = 15_000

export interface BackendStatus {
  health?: HealthResponse
  readiness?: ReadinessResponse
  loading: boolean
  error?: string
  refresh: () => void
}

export function useBackendStatus(): BackendStatus {
  const [health, setHealth] = useState<HealthResponse>()
  const [readiness, setReadiness] = useState<ReadinessResponse>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>()
  const [requestNumber, setRequestNumber] = useState(0)

  const refresh = useCallback(() => {
    setLoading(true)
    setError(undefined)
    setRequestNumber((previous) => previous + 1)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    Promise.all([api.getHealth(controller.signal), api.getReadiness(controller.signal)])
      .then(([healthResponse, readinessResponse]) => {
        if (!active) return
        setHealth(healthResponse)
        setReadiness(readinessResponse)
      })
      .catch((cause: unknown) => {
        if (!active || (cause instanceof DOMException && cause.name === 'AbortError')) return
        setHealth(undefined)
        setReadiness(undefined)
        setError(cause instanceof Error ? cause.message : 'Unable to load backend status.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    const interval = window.setInterval(refresh, POLL_INTERVAL_MS)
    return () => {
      active = false
      controller.abort()
      window.clearInterval(interval)
    }
  }, [requestNumber, refresh])

  return { health, readiness, loading, error, refresh }
}
