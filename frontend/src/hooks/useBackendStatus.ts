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
    Promise.allSettled([api.getHealth(controller.signal), api.getReadiness(controller.signal)])
      .then(([healthResult, readinessResult]) => {
        if (!active) return
        const failures: string[] = []
        if (healthResult.status === 'fulfilled') {
          setHealth(healthResult.value)
        } else {
          setHealth(undefined)
          failures.push(healthResult.reason instanceof Error
            ? healthResult.reason.message
            : 'Health check failed.')
        }
        if (readinessResult.status === 'fulfilled') {
          setReadiness(readinessResult.value)
        } else {
          setReadiness(undefined)
          failures.push(readinessResult.reason instanceof Error
            ? readinessResult.reason.message
            : 'Readiness check failed.')
        }
        setError(failures.length ? failures.join(' ') : undefined)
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
