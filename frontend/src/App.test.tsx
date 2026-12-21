// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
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
})
