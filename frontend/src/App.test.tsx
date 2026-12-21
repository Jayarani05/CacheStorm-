// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from './lib/api'
import App from './App'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('CacheStorm dashboard', () => {
  it('shows backend health and database readiness returned by the API', async () => {
    vi.spyOn(api, 'getHealth').mockResolvedValue({
      success: true,
      status: 'ok',
      timestamp: '2026-12-21T00:00:00.000Z',
    })
    vi.spyOn(api, 'getReadiness').mockResolvedValue({
      success: true,
      status: 'ready',
      database: 'connected',
    })

    render(<App />)

    expect(await screen.findAllByText('Operational')).toHaveLength(4)
    expect(screen.getByText('Database connection established')).toBeTruthy()
    expect(screen.getByText('2026-12-21T00:00:00.000Z')).toBeTruthy()
  })

  it('shows navigation destinations without fabricated performance metrics', async () => {
    vi.spyOn(api, 'getHealth').mockResolvedValue({ success: true, status: 'ok', timestamp: 'now' })
    vi.spyOn(api, 'getReadiness').mockResolvedValue({
      success: false,
      status: 'not_ready',
      database: 'disconnected',
    })
    const user = userEvent.setup()

    render(<App />)
    await user.click(screen.getByRole('button', { name: /Workload Lab/ }))

    expect(screen.getByText(/No simulated or placeholder performance data is shown/)).toBeTruthy()
    expect(screen.getByText('Database connection unavailable')).toBeTruthy()
    expect(screen.queryByText(/hit ratio/i)).toBeNull()
  })

  it('reports backend errors and lets a user retry the health check', async () => {
    const health = vi.spyOn(api, 'getHealth')
      .mockRejectedValueOnce(new Error('Backend is unreachable'))
      .mockResolvedValue({ success: true, status: 'ok', timestamp: 'now' })
    vi.spyOn(api, 'getReadiness').mockResolvedValue({
      success: true,
      status: 'ready',
      database: 'connected',
    })
    const user = userEvent.setup()

    render(<App />)
    expect(await screen.findByRole('alert')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Retry' }))

    await waitFor(() => expect(health).toHaveBeenCalledTimes(2))
    expect(await screen.findAllByText('Operational')).toHaveLength(4)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('creates an isolated cache session and displays real SET and GET results and metrics', async () => {
    const emptySession = {
      id: 'session-one',
      capacity: 2,
      policy: 'lru' as const,
      ttlMs: 30000,
      createdAt: '2026-12-21T00:00:00.000Z',
      entries: [],
      metrics: {
        cacheReadRequests: 0,
        cacheHits: 0,
        cacheMisses: 0,
        hitRatio: 0,
        missRatio: 0,
        cacheEvictions: 0,
        expiredEntries: 0,
        explicitDeletions: 0,
        requestCount: 0,
        latency: { sampleCount: 0, averageMs: 0, minimumMs: 0, maximumMs: 0, p95Ms: 0, p99Ms: 0 },
        cache: { size: 0, capacity: 2, capacityUtilization: 0 },
      },
    }
    vi.spyOn(api, 'getHealth').mockResolvedValue({ success: true, status: 'ok', timestamp: 'now' })
    vi.spyOn(api, 'getReadiness').mockResolvedValue({ success: true, status: 'ready', database: 'connected' })
    const createSession = vi.spyOn(api, 'createCacheSession').mockResolvedValue({
      success: true,
      session: emptySession,
    })
    const operate = vi.spyOn(api, 'operateCacheSession')
      .mockResolvedValueOnce({
        success: true,
        operation: { type: 'set', key: 'user:1' },
        session: {
          ...emptySession,
          entries: [{ key: 'user:1', value: { name: 'Ada' }, expiresAt: 1766275230000, expired: false }],
          metrics: {
            ...emptySession.metrics,
            requestCount: 1,
            cache: { size: 1, capacity: 2, capacityUtilization: 0.5 },
          },
        },
      })
      .mockResolvedValueOnce({
        success: true,
        operation: { type: 'get', key: 'user:1', hit: true, value: { name: 'Ada' } },
        session: {
          ...emptySession,
          entries: [{ key: 'user:1', value: { name: 'Ada' }, expiresAt: 1766275230000, expired: false }],
          metrics: {
            ...emptySession.metrics,
            cacheReadRequests: 1,
            cacheHits: 1,
            hitRatio: 1,
            requestCount: 2,
            cache: { size: 1, capacity: 2, capacityUtilization: 0.5 },
          },
        },
      })
    const user = userEvent.setup()

    render(<App />)
    await user.click(screen.getAllByRole('button', { name: /Cache Explorer/ })[0]!)
    await user.click(screen.getByRole('button', { name: /Create cache session/ }))
    expect(createSession).toHaveBeenCalledWith({ capacity: 32, policy: 'lru' })

    await user.selectOptions(screen.getByLabelText('Operation'), 'set')
    await user.clear(screen.getByLabelText('Key'))
    await user.type(screen.getByLabelText('Key'), 'user:1')
    await user.clear(screen.getByLabelText(/Value/))
    fireEvent.change(screen.getByLabelText(/Value/), { target: { value: '{"name":"Ada"}' } })
    await user.click(screen.getByRole('button', { name: /Run SET/ }))
    expect(await screen.findByText('user:1')).toBeTruthy()
    expect(await screen.findByText(/"type": "set"/)).toBeTruthy()

    await user.selectOptions(screen.getByLabelText('Operation'), 'get')
    await user.click(screen.getByRole('button', { name: /Run GET/ }))
    expect(await screen.findByText(/"hit": true/)).toBeTruthy()
    expect(operate).toHaveBeenLastCalledWith('session-one', { type: 'get', key: 'user:1' })
    expect(screen.getByText('100.0%')).toBeTruthy()
  })

  it('validates JSON values before sending cache operations', async () => {
    vi.spyOn(api, 'getHealth').mockResolvedValue({ success: true, status: 'ok', timestamp: 'now' })
    vi.spyOn(api, 'getReadiness').mockResolvedValue({ success: true, status: 'ready', database: 'connected' })
    vi.spyOn(api, 'createCacheSession').mockResolvedValue({
      success: true,
      session: {
        id: 'validation-session',
        capacity: 32,
        policy: 'lru',
        createdAt: '2026-12-21T00:00:00.000Z',
        entries: [],
        metrics: {
          cacheReadRequests: 0,
          cacheHits: 0,
          cacheMisses: 0,
          hitRatio: 0,
          missRatio: 0,
          cacheEvictions: 0,
          expiredEntries: 0,
          explicitDeletions: 0,
          requestCount: 0,
          latency: { sampleCount: 0, averageMs: 0, minimumMs: 0, maximumMs: 0, p95Ms: 0, p99Ms: 0 },
          cache: { size: 0, capacity: 32, capacityUtilization: 0 },
        },
      },
    })
    const operate = vi.spyOn(api, 'operateCacheSession')
      .mockRejectedValue(new Error('Cache session was not found'))
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getAllByRole('button', { name: /Cache Explorer/ })[0]!)
    await user.click(screen.getByRole('button', { name: /Create cache session/ }))
    await user.selectOptions(screen.getByLabelText('Operation'), 'set')
    await user.type(screen.getByLabelText('Key'), 'item')
    fireEvent.change(screen.getByLabelText(/Value/), { target: { value: 'not-json' } })
    await user.click(screen.getByRole('button', { name: /Run SET/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('Value must be valid JSON.')

    fireEvent.change(screen.getByLabelText(/Value/), { target: { value: 'null' } })
    await user.click(screen.getByRole('button', { name: /Run SET/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('Cache session was not found')
    expect(operate).toHaveBeenCalledWith('validation-session', {
      type: 'set',
      key: 'item',
      value: null,
    })
  })
})
