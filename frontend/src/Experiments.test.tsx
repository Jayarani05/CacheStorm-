// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ExperimentPage } from './Experiments'
import { api } from './lib/api'

afterEach(() => { cleanup(); vi.restoreAllMocks() })
const completed = (type: 'workload'|'stampede'|'cluster-failure' = 'workload') => ({ id: 'abc', name: 'Run one', type, policy: 'lru' as const, capacity: 10, seed: 42, config: { type, workload: { requestCount: 12, keySpaceSize: 8, concurrency: 2, seed: 42, distribution: 'uniform' as const } }, status: 'completed' as const, createdAt: '2026-12-21T00:00:00.000Z', updatedAt: '2026-12-21T00:00:00.000Z', metrics: { durationMs: 2, successfulRequests: 12, failedRequests: 0, throughputRequestsPerSecond: 6000, metrics: { cacheReadRequests: 12, cacheHits: 9, cacheMisses: 3, databaseReads: 3, hitRatio: .75, missRatio: .25, cacheEvictions: 1, expiredEntries: 0, explicitDeletions: 0, requestCount: 12, latency: { sampleCount: 12, averageMs: .2, minimumMs: .1, maximumMs: 2, p95Ms: .8, p99Ms: 1 }, cache: { size: 8, capacity: 10, capacityUtilization: .8 } } } })

describe('experiment workflows', () => {
  it('submits configured workload and displays the measured API response', async () => {
    const create = vi.spyOn(api, 'createExperiment').mockResolvedValue({ success: true, experiment: completed() })
    const user = userEvent.setup(); render(<ExperimentPage page="workload" />)
    await user.click(screen.getByRole('button', { name: 'Run workload' }))
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ type: 'workload', capacity: 256, workload: expect.objectContaining({ seed: 42, distribution: 'uniform' }) }))
    expect(await screen.findByText('75.0%')).toBeTruthy()
    expect(screen.getByText('Database reads').parentElement?.textContent).toContain('3')
  })

  it('surfaces submission failures', async () => {
    vi.spyOn(api, 'createExperiment').mockRejectedValue(new Error('Unable to reach the CacheStorm API.'))
    const user = userEvent.setup(); render(<ExperimentPage page="stampede" />)
    await user.click(screen.getByRole('button', { name: 'Run comparison' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Unable to reach')
  })

  it('runs matched stampede baseline and single-flight API experiments', async () => {
    const stampede = (enabled: boolean) => ({ ...completed('stampede'), config: { type: 'stampede' as const, singleFlight: enabled }, metrics: { totalRequests: 8, cacheHits: 7, cacheMisses: 8, databaseReadAttempts: enabled ? 1 : 8, coalescedRequests: enabled ? 7 : 0, databaseReadAmplification: enabled ? .125 : 1, requestLatency: { sampleCount: 8, averageMs: 1, minimumMs: 1, maximumMs: 2, p95Ms: 2, p99Ms: 2 }, executionDurationMs: 2 } })
    const create = vi.spyOn(api, 'createExperiment').mockImplementation(async input => ({ success: true, experiment: stampede(input.singleFlight === true) }))
    const user = userEvent.setup(); render(<ExperimentPage page="stampede" />)
    await user.click(screen.getByRole('button', { name: 'Run comparison' }))
    expect(create).toHaveBeenCalledTimes(2)
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ singleFlight: false }))
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ singleFlight: true }))
    expect(await screen.findByText('Reads reduced')).toBeTruthy()
    expect(screen.getByText('7.00')).toBeTruthy()
  })

  it('loads filtered history and retrieves details from the detail endpoint', async () => {
    vi.spyOn(api, 'getExperiments').mockResolvedValue({ success: true, items: [completed()], total: 1, page: 1, pageSize: 10 })
    const get = vi.spyOn(api, 'getExperiment').mockResolvedValue({ success: true, experiment: completed() })
    const user = userEvent.setup(); render(<ExperimentPage page="history" />)
    await user.click(await screen.findByRole('button', { name: 'Details' }))
    expect(get).toHaveBeenCalledWith('abc')
    expect(await screen.findAllByRole('heading', { name: 'Run one' })).toHaveLength(1)
  })

  it('compares measured workload runs and marks mismatched seeds', async () => {
    const second = { ...completed(), id: 'def', name: 'Run two', seed: 99, config: { ...completed().config, workload: { ...completed().config.workload!, seed: 99 } } }
    vi.spyOn(api, 'getExperiments').mockResolvedValue({ success: true, items: [completed(), second], total: 2, page: 1, pageSize: 10 })
    const user = userEvent.setup(); render(<ExperimentPage page="compare" />)
    await user.click(await screen.findByRole('checkbox', { name: 'Select Run one for comparison' }))
    await user.click(screen.getByRole('checkbox', { name: 'Select Run two for comparison' }))
    expect(screen.getByText(/configurations differ/i)).toBeTruthy()
    expect(screen.getByText('hit ratio')).toBeTruthy()
    expect(screen.getAllByText(/P95 latency \(ms\)/i).length).toBeGreaterThan(1)
    expect(screen.getByRole('img', { name: /Run one, Hit ratio/ })).toBeTruthy()
  })

  it('requires confirmation before deleting a history item', async () => {
    vi.spyOn(api, 'getExperiments').mockResolvedValue({ success: true, items: [completed()], total: 1, page: 1, pageSize: 10 })
    const remove = vi.spyOn(api, 'deleteExperiment').mockResolvedValue(undefined)
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    const user = userEvent.setup(); render(<ExperimentPage page="history" />)
    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    expect(window.confirm).toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })
})
