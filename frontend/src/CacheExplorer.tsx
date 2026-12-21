import { useState, type FormEvent } from 'react'
import { api } from './lib/api'
import type { CacheOperationType, CachePolicy, CacheSession } from './types/api'

export function CacheExplorer() {
  const [capacity, setCapacity] = useState('32')
  const [policy, setPolicy] = useState<CachePolicy>('lru')
  const [ttlMs, setTtlMs] = useState('')
  const [session, setSession] = useState<CacheSession>()
  const [operationType, setOperationType] = useState<CacheOperationType>('get')
  const [key, setKey] = useState('')
  const [value, setValue] = useState('{"message":"hello"}')
  const [lastResult, setLastResult] = useState<string>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  const createSession = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      const response = await api.createCacheSession({
        capacity: Number(capacity),
        policy,
        ...(ttlMs.trim() ? { ttlMs: Number(ttlMs) } : {}),
      })
      setSession(response.session)
      if (session) await api.deleteCacheSession(session.id)
      setLastResult(undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create cache session.')
    } finally {
      setBusy(false)
    }
  }

  const performOperation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!session) return
    let parsedValue: unknown
    if (operationType === 'set') {
      try {
        parsedValue = JSON.parse(value) as unknown
      } catch {
        setError('Value must be valid JSON.')
        return
      }
    }
    setBusy(true)
    setError(undefined)
    try {
      const response = await api.operateCacheSession(session.id, {
        type: operationType,
        ...(operationType !== 'clear' ? { key } : {}),
        ...(operationType === 'set' ? { value: parsedValue } : {}),
      })
      setSession(response.session)
      setLastResult(JSON.stringify(response.operation, null, 2))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Cache operation failed.')
    } finally {
      setBusy(false)
    }
  }

  const refreshSession = async () => {
    if (!session) return
    setBusy(true)
    setError(undefined)
    try {
      setSession((await api.getCacheSession(session.id)).session)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to inspect cache session.')
    } finally {
      setBusy(false)
    }
  }

  const closeSession = async () => {
    if (!session) return
    setBusy(true)
    setError(undefined)
    try {
      await api.deleteCacheSession(session.id)
      setSession(undefined)
      setLastResult(undefined)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to close cache session.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="explorer-layout">
      <section className="explorer-panel configuration-panel">
        <div className="explorer-panel-heading">
          <div><span className="panel-kicker">SESSION CONFIGURATION</span><h2>Cache setup</h2></div>
          {session && <span className="session-state"><span /> SESSION ACTIVE</span>}
        </div>
        <form className="explorer-form" onSubmit={createSession}>
          <label>Capacity <span className="field-hint">1–500 entries</span>
            <input max="500" min="1" onChange={(event) => setCapacity(event.target.value)} required type="number" value={capacity} />
          </label>
          <label>Eviction policy
            <select onChange={(event) => setPolicy(event.target.value as CachePolicy)} value={policy}>
              <option value="lru">Least Recently Used (LRU)</option>
              <option value="lfu">Least Frequently Used (LFU)</option>
            </select>
          </label>
          <label>Default TTL <span className="field-hint">Optional · max 24 hours</span>
            <input max="86400000" min="1" onChange={(event) => setTtlMs(event.target.value)} placeholder="No expiration" type="number" value={ttlMs} />
          </label>
          <button className="primary-button explorer-submit" disabled={busy || Boolean(session)} type="submit">{busy ? 'Working…' : session ? 'Close session to reconfigure' : 'Create cache session'} <span aria-hidden="true">→</span></button>
        </form>
        {session && <div className="session-id">SESSION <code>{session.id}</code></div>}
      </section>

      <section className="explorer-panel cache-state-panel">
        <div className="explorer-panel-heading">
          <div><span className="panel-kicker">LIVE CACHE STATE</span><h2>Entries <span className="count-badge">{session?.metrics.cache.size ?? 0}/{session?.capacity ?? '—'}</span></h2></div>
          <button className="icon-button" disabled={!session || busy} onClick={refreshSession} type="button">↻ <span>Inspect</span></button>
        </div>
        {session ? (
          session.entries.length ? (
            <div className="entries-table-wrap">
              <table className="entries-table">
                <thead><tr><th>KEY</th><th>VALUE</th><th>EXPIRES</th></tr></thead>
                <tbody>{session.entries.map((entry) => (
                  <tr className={entry.expired ? 'expired-entry' : ''} key={entry.key}>
                    <td><code>{entry.key}</code>{entry.expired && <span className="expired-label">EXPIRED</span>}</td>
                    <td><code>{JSON.stringify(entry.value)}</code></td>
                    <td>{entry.expiresAt ? new Date(entry.expiresAt).toLocaleTimeString() : <span className="never-expires">Never</span>}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <div className="empty-cache"><span aria-hidden="true">⌕</span><strong>Cache is empty</strong><p>Set a key-value pair to begin exploring.</p></div>
        ) : <div className="empty-cache"><span aria-hidden="true">◌</span><strong>No active session</strong><p>Configure a cache and create a session to get started.</p></div>}
      </section>

      <section className="explorer-panel operation-panel">
        <div className="explorer-panel-heading"><div><span className="panel-kicker">INTERACTIVE OPERATIONS</span><h2>Run a cache operation</h2></div></div>
        <form className="operation-form" onSubmit={performOperation}>
          <label>Operation
            <select onChange={(event) => setOperationType(event.target.value as CacheOperationType)} value={operationType}>
              <option value="get">GET · Read a key</option>
              <option value="set">SET · Write a value</option>
              <option value="delete">DELETE · Remove a key</option>
              <option value="clear">CLEAR · Empty the cache</option>
            </select>
          </label>
          {operationType !== 'clear' && <label>Key
            <input maxLength={256} onChange={(event) => setKey(event.target.value)} placeholder="e.g. user:42" required value={key} />
          </label>}
          {operationType === 'set' && <label>Value <span className="field-hint">JSON · max 8 KiB</span>
            <textarea onChange={(event) => setValue(event.target.value)} required rows={3} value={value} />
          </label>}
          <div className="operation-actions">
            <button className="primary-button" disabled={!session || busy} type="submit">{busy ? 'Running…' : `Run ${operationType.toUpperCase()}`} <span aria-hidden="true">→</span></button>
            {session && <button className="secondary-button close-session" disabled={busy} onClick={closeSession} type="button">Close session</button>}
          </div>
        </form>
        {lastResult && <pre className="operation-result" aria-live="polite">{lastResult}</pre>}
        {error && <div className="explorer-error" role="alert">{error}</div>}
      </section>

      <section aria-label="Cache metrics" className="explorer-panel metrics-panel">
        <div className="explorer-panel-heading"><div><span className="panel-kicker">SESSION METRICS</span><h2>Observed performance</h2></div></div>
        <div className="metric-grid">
          <Metric label="HITS" value={session?.metrics.cacheHits ?? '—'} />
          <Metric label="MISSES" value={session?.metrics.cacheMisses ?? '—'} />
          <Metric label="HIT RATIO" value={session ? `${(session.metrics.hitRatio * 100).toFixed(1)}%` : '—'} />
          <Metric label="EVICTIONS" value={session?.metrics.cacheEvictions ?? '—'} />
          <Metric label="EXPIRED" value={session?.metrics.expiredEntries ?? '—'} />
          <Metric label="UTILIZATION" value={session ? `${(session.metrics.cache.capacityUtilization * 100).toFixed(0)}%` : '—'} />
          <Metric label="AVG LATENCY" value={session ? `${session.metrics.latency.averageMs.toFixed(3)} ms` : '—'} />
          <Metric label="REQUESTS" value={session?.metrics.requestCount ?? '—'} />
        </div>
        <p className="metrics-footnote">Inspection does not count as a read or affect eviction order. Metrics reflect explicit cache operations only.</p>
      </section>
    </div>
  )
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return <div className="metric-cell"><span>{label}</span><strong>{value}</strong></div>
}
