import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from './api'

afterEach(() => vi.restoreAllMocks())

describe('health API client', () => {
  it('requests health and readiness from the configured API base', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, status: 'ok', timestamp: 'now' })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, status: 'ready', database: 'connected' })))

    await api.getHealth()
    await api.getReadiness()

    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/health/')
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/ready/')
  })

  it('surfaces HTTP and network errors clearly', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 503 }))
    await expect(api.getCacheSession('missing')).rejects.toThrow('HTTP 503')

    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'))
    await expect(api.getHealth()).rejects.toThrow('Unable to reach the CacheStorm API')
  })

  it('treats a not-ready response as valid readiness state', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      success: false,
      status: 'not_ready',
      database: 'disconnected',
    }), { status: 503 }))
    await expect(api.getReadiness()).resolves.toEqual({
      success: false,
      status: 'not_ready',
      database: 'disconnected',
    })
  })
})
