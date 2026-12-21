import { useCallback, useEffect, useState } from 'react'
import { api } from './lib/api'
import type { ClusterConfig, ExperimentInput, ExperimentRecord, WorkloadConfig } from './types/api'

type Page = 'workload' | 'stampede' | 'cluster' | 'history' | 'compare'
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Experiment request failed.'
const percent = (value: number) => `${(value * 100).toFixed(1)}%`
const number = (value: unknown, unit = '') => typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(value < 10 ? 2 : 0)}${unit}` : '—'

export function ExperimentPage({ page }: { page: Page }) {
  const [result, setResult] = useState<ExperimentRecord | null>(null)
  const [stampedePair, setStampedePair] = useState<ExperimentRecord[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [history, setHistory] = useState<ExperimentRecord[]>([])
  const [total, setTotal] = useState(0)
  const [pageNumber, setPageNumber] = useState(1)
  const [filterType, setFilterType] = useState('')
  const [filterStatus, setFilterStatus] = useState('')
  const [selected, setSelected] = useState<ExperimentRecord | null>(null)
  const [compareIds, setCompareIds] = useState<string[]>([])

  async function submit(input: ExperimentInput) {
    setBusy(true); setError(''); setResult(null); setStampedePair(null)
    try {
      if (input.type === 'stampede' && input.stampede) {
        const baseName = input.name
        const [baseline, protectedRun] = await Promise.all([
          api.createExperiment({ ...input, name: `${baseName} — without single-flight`, singleFlight: false }),
          api.createExperiment({ ...input, name: `${baseName} — with single-flight`, singleFlight: true }),
        ])
        setStampedePair([baseline.experiment, protectedRun.experiment])
      } else {
        const response = await api.createExperiment(input); setResult(response.experiment)
      }
    }
    catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false) }
  }
  const loadHistory = useCallback(async () => {
    setBusy(true); setError('')
    try { const response = await api.getExperiments({ page: pageNumber, pageSize: 10, type: filterType, status: filterStatus }); setHistory(response.items); setTotal(response.total) }
    catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false) }
  }, [pageNumber, filterType, filterStatus])
  useEffect(() => { if (page === 'history' || page === 'compare') { void Promise.resolve().then(loadHistory) } }, [page, pageNumber, filterType, filterStatus, loadHistory])
  const remove = async (record: ExperimentRecord) => {
    if (!window.confirm(`Delete experiment “${record.name}”? This cannot be undone.`)) return
    setBusy(true); setError('')
    try { await api.deleteExperiment(record.id); if (selected?.id === record.id) setSelected(null); setCompareIds(compareIds.filter(id => id !== record.id)); await loadHistory() }
    catch (cause) { setError(errorMessage(cause)) }
    finally { setBusy(false) }
  }
  const openDetails = async (record: ExperimentRecord) => {
    setBusy(true); setError('')
    try { setSelected((await api.getExperiment(record.id)).experiment) } catch (cause) { setError(errorMessage(cause)) } finally { setBusy(false) }
  }

  return <div className="experiment-layout">
    {page === 'workload' && <WorkloadForm busy={busy} onSubmit={submit} />}
    {page === 'stampede' && <StampedeForm busy={busy} onSubmit={submit} />}
    {page === 'cluster' && <ClusterForm busy={busy} onSubmit={submit} />}
    {(page === 'history' || page === 'compare') && <section className="explorer-panel history-panel">
      <div className="explorer-panel-heading"><div><span className="panel-kicker">PERSISTED RUNS</span><h2>Experiment history</h2></div><button className="secondary-button" onClick={() => void loadHistory()} disabled={busy}>Refresh</button></div>
      <div className="history-filters"><label>Experiment type<select aria-label="Filter by type" value={filterType} onChange={event => { setPageNumber(1); setFilterType(event.target.value) }}><option value="">All types</option><option value="workload">Workload</option><option value="stampede">Stampede</option><option value="cluster-failure">Cluster failure</option></select></label><label>Status<select aria-label="Filter by status" value={filterStatus} onChange={event => { setPageNumber(1); setFilterStatus(event.target.value) }}><option value="">All statuses</option><option value="completed">Completed</option><option value="failed">Failed</option><option value="running">Running</option></select></label></div>
      {busy && <p role="status" className="empty-cache">Loading experiments…</p>}
      {!busy && history.length === 0 && <p className="empty-cache">No experiments match these filters.</p>}
      <div className="entries-table-wrap"><table className="entries-table"><thead><tr><th>NAME</th><th>TYPE</th><th>POLICY</th><th>STATUS</th><th>CREATED</th><th>ACTIONS</th></tr></thead><tbody>{history.map(item => <tr key={item.id}><td>{page === 'compare' && <input aria-label={`Select ${item.name} for comparison`} type="checkbox" checked={compareIds.includes(item.id)} onChange={e => setCompareIds(e.target.checked ? [...compareIds, item.id] : compareIds.filter(id => id !== item.id))} />} {item.name}</td><td>{item.type}</td><td>{item.policy.toUpperCase()}</td><td>{item.status}</td><td>{new Date(item.createdAt).toLocaleString()}</td><td><button className="icon-button" onClick={() => void openDetails(item)}>Details</button> <button className="icon-button" disabled={busy} onClick={() => void remove(item)}>Delete</button></td></tr>)}</tbody></table></div>
      {page === 'compare' && <Comparison records={history.filter(record => compareIds.includes(record.id))} />}
      <div className="pager"><span>{total} experiments</span><button className="icon-button" disabled={pageNumber <= 1 || busy} onClick={() => setPageNumber(pageNumber - 1)}>Previous</button><span>Page {pageNumber} of {Math.max(1, Math.ceil(total / 10))}</span><button className="icon-button" disabled={pageNumber * 10 >= total || busy} onClick={() => setPageNumber(pageNumber + 1)}>Next</button></div>
      {selected && <Result record={selected} onClose={() => setSelected(null)} />}
    </section>}
    {error && <p className="explorer-error" role="alert">{error}</p>}
    {result && <Result record={result} onClose={() => setResult(null)} />}
    {stampedePair && <StampedePair records={stampedePair} onClose={() => setStampedePair(null)} />}
  </div>
}

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) { return <label>{label}{hint && <small className="field-hint">{hint}</small>}{children}</label> }
function WorkloadForm({ busy, onSubmit }: { busy: boolean; onSubmit: (input: ExperimentInput) => void }) {
  const [name, setName] = useState('Workload run'); const [capacity, setCapacity] = useState(256); const [policy, setPolicy] = useState<'lru'|'lfu'>('lru'); const [ttl, setTtl] = useState(0)
  const [config, setConfig] = useState<WorkloadConfig>({ requestCount: 1000, keySpaceSize: 256, concurrency: 8, seed: 42, distribution: 'uniform', hotKeyCount: 8, hotKeyRequestRatio: .8 })
  const field = (key: keyof WorkloadConfig, value: number | string) => setConfig(old => ({ ...old, [key]: value }))
  return <section className="explorer-panel"><div className="explorer-panel-heading"><div><span className="panel-kicker">REPEATABLE CACHE BENCHMARK</span><h2>Configure workload</h2></div></div><form className="experiment-form" onSubmit={e => { e.preventDefault(); onSubmit({ name, type: 'workload', capacity, policy, ...(ttl > 0 ? { ttlMs: ttl } : {}), workload: config }) }}>
    <Field label="Experiment name"><input required maxLength={120} value={name} onChange={e => setName(e.target.value)} /></Field><Field label="Cache capacity"><input required type="number" min="1" max="100000" value={capacity} onChange={e => setCapacity(Number(e.target.value))} /></Field><Field label="Eviction policy"><select value={policy} onChange={e => setPolicy(e.target.value as 'lru'|'lfu')}><option value="lru">LRU</option><option value="lfu">LFU</option></select></Field><Field label="TTL in milliseconds" hint="0 disables TTL"><input type="number" min="0" max="86400000" value={ttl} onChange={e => setTtl(Number(e.target.value))} /></Field>
    <Field label="Request count"><input type="number" min="1" max="100000" value={config.requestCount} onChange={e => field('requestCount', Number(e.target.value))} /></Field><Field label="Concurrency"><input type="number" min="1" max="256" value={config.concurrency} onChange={e => field('concurrency', Number(e.target.value))} /></Field><Field label="Random seed"><input type="number" min="0" max="4294967295" value={config.seed} onChange={e => field('seed', Number(e.target.value))} /></Field><Field label="Key space size"><input type="number" min="1" max="100000" value={config.keySpaceSize} onChange={e => field('keySpaceSize', Number(e.target.value))} /></Field><Field label="Distribution"><select value={config.distribution} onChange={e => field('distribution', e.target.value)}><option value="sequential">Sequential</option><option value="uniform">Uniform random</option><option value="hot-key">Hot key</option></select></Field>
    {config.distribution === 'hot-key' && <><Field label="Hot key count"><input type="number" min="1" max={config.keySpaceSize} value={config.hotKeyCount} onChange={e => field('hotKeyCount', Number(e.target.value))} /></Field><Field label="Requests to hot keys"><input type="number" min="0.01" max="1" step="0.01" value={config.hotKeyRequestRatio} onChange={e => field('hotKeyRequestRatio', Number(e.target.value))} /></Field></>}
    <button className="primary-button explorer-submit" disabled={busy}>Run workload</button></form></section>
}
function StampedeForm({ busy, onSubmit }: { busy: boolean; onSubmit: (input: ExperimentInput) => void }) {
  const [name, setName] = useState('Stampede comparison'); const [scenario, setScenario] = useState<'cold-cache'|'expired-entry'>('cold-cache'); const [requestCount, setCount] = useState(64); const [concurrency, setConcurrency] = useState(64); const [delay, setDelay] = useState(25); const [ttl, setTtl] = useState(30000)
  return <section className="explorer-panel"><div className="explorer-panel-heading"><div><span className="panel-kicker">REQUEST COALESCING</span><h2>Compare single-flight behavior</h2></div></div><form className="experiment-form" onSubmit={e => { e.preventDefault(); onSubmit({ name, type: 'stampede', stampede: { scenario, requestCount, concurrency, databaseDelayMs: delay, cacheTtlMs: ttl } }) }}>
    <Field label="Experiment name"><input required maxLength={120} value={name} onChange={e => setName(e.target.value)} /></Field><Field label="Scenario"><select value={scenario} onChange={e => setScenario(e.target.value as typeof scenario)}><option value="cold-cache">Cold cache</option><option value="expired-entry">Expired entry</option></select></Field><Field label="Requests"><input type="number" min="1" max="1000" value={requestCount} onChange={e => setCount(Number(e.target.value))} /></Field><Field label="Concurrency"><input type="number" min="1" max="256" value={concurrency} onChange={e => setConcurrency(Number(e.target.value))} /></Field><Field label="Database delay (ms)"><input type="number" min="0" max="60000" value={delay} onChange={e => setDelay(Number(e.target.value))} /></Field><Field label="Cache TTL (ms)"><input type="number" min="1" max="86400000" value={ttl} onChange={e => setTtl(Number(e.target.value))} /></Field><p className="metrics-footnote">The backend runs matched scenarios both without and with single-flight and returns actual database-read reduction.</p><button className="primary-button explorer-submit" disabled={busy}>Run comparison</button></form></section>
}
function ClusterForm({ busy, onSubmit }: { busy: boolean; onSubmit: (input: ExperimentInput) => void }) {
  const [name, setName] = useState('Cluster failure test'); const [nodes, setNodes] = useState(3); const [virtualNodes, setVirtual] = useState(64); const [capacity, setCapacity] = useState(128); const [keySpaceSize, setKeySpace] = useState(300); const [concurrency, setConcurrency] = useState(8); const [before, setBefore] = useState(100); const [during, setDuring] = useState(100); const [after, setAfter] = useState(100); const [failCount, setFailCount] = useState(1); const [policy, setPolicy] = useState<'lru'|'lfu'|'none'>('lru'); const [ttl, setTtl] = useState(0)
  const config: ClusterConfig = { nodes: Array.from({ length: nodes }, (_, i) => `node-${i + 1}`), virtualNodes, capacityPerNode: capacity, policy, ...(ttl ? { ttlMs: ttl } : {}), keySpaceSize, concurrency, requestsBeforeFailure: before, requestsDuringFailure: during, requestsAfterRecovery: after, failedNodeIds: Array.from({ length: Math.min(failCount,nodes) }, (_, i) => `node-${i + 1}`), recoveredNodeIds: Array.from({ length: Math.min(failCount,nodes) }, (_, i) => `node-${i + 1}`) }
  return <section className="explorer-panel"><div className="explorer-panel-heading"><div><span className="panel-kicker">CONSISTENT HASHING AND RESILIENCE</span><h2>Configure cluster failure</h2></div></div><form className="experiment-form" onSubmit={e => { e.preventDefault(); onSubmit({ name, type: 'cluster-failure', policy, capacity, cluster: config }) }}>
    <Field label="Experiment name"><input required maxLength={120} value={name} onChange={e => setName(e.target.value)} /></Field><Field label="Logical cache nodes"><input type="number" min="1" max="32" value={nodes} onChange={e => setNodes(Number(e.target.value))} /></Field><Field label="Virtual nodes per ring"><input type="number" min="1" max="10000" value={virtualNodes} onChange={e => setVirtual(Number(e.target.value))} /></Field><Field label="Capacity per node"><input type="number" min="1" max="100000" value={capacity} onChange={e => setCapacity(Number(e.target.value))} /></Field><Field label="Key space"><input type="number" min="1" max="10000" value={keySpaceSize} onChange={e => setKeySpace(Number(e.target.value))} /></Field><Field label="Concurrency"><input type="number" min="1" max="128" value={concurrency} onChange={e => setConcurrency(Number(e.target.value))} /></Field><Field label="Requests before failure"><input type="number" min="0" max="10000" value={before} onChange={e => setBefore(Number(e.target.value))} /></Field><Field label="Requests during failure"><input type="number" min="0" max="10000" value={during} onChange={e => setDuring(Number(e.target.value))} /></Field><Field label="Requests after recovery"><input type="number" min="0" max="10000" value={after} onChange={e => setAfter(Number(e.target.value))} /></Field><Field label="Nodes failed and recovered"><input type="number" min="0" max={nodes} value={failCount} onChange={e => setFailCount(Number(e.target.value))} /></Field><Field label="Node eviction policy"><select value={policy} onChange={e => setPolicy(e.target.value as typeof policy)}><option value="lru">LRU</option><option value="lfu">LFU</option><option value="none">None</option></select></Field><Field label="TTL in milliseconds"><input type="number" min="0" max="86400000" value={ttl} onChange={e => setTtl(Number(e.target.value))} /></Field><button className="primary-button explorer-submit" disabled={busy}>Run cluster test</button></form></section>
}

function Result({ record, onClose }: { record: ExperimentRecord; onClose: () => void }) {
  const metrics = record.metrics as Record<string, unknown> | undefined
  return <section className="explorer-panel result-panel"><div className="explorer-panel-heading"><div><span className="panel-kicker">{record.status.toUpperCase()} · {record.type}</span><h2>{record.name}</h2></div><button className="icon-button" onClick={onClose}>Close</button></div>{record.status === 'failed' && <p role="alert" className="explorer-error">{record.error ?? 'Experiment failed.'}</p>}{metrics && <><div className="metric-grid">{record.type === 'workload' && <><Metric label="Hit ratio" value={percent((metrics.metrics as {hitRatio:number}).hitRatio)} /><Metric label="Miss ratio" value={percent((metrics.metrics as {missRatio:number}).missRatio)} /><Metric label="Database reads" value={number((metrics.metrics as {databaseReads:number}).databaseReads)} /><Metric label="Evictions" value={number((metrics.metrics as {cacheEvictions:number}).cacheEvictions)} /><Metric label="Expirations" value={number((metrics.metrics as {expiredEntries:number}).expiredEntries)} /><Metric label="Throughput" value={`${number(metrics.throughputRequestsPerSecond)} req/s`} /><Metric label="Duration" value={`${number(metrics.durationMs)} ms`} /><Metric label="Average / P95 / P99" value={`${number((metrics.metrics as {latency:{averageMs:number;p95Ms:number;p99Ms:number}}).latency.averageMs)} / ${number((metrics.metrics as {latency:{p95Ms:number}}).latency.p95Ms)} / ${number((metrics.metrics as {latency:{p99Ms:number}}).latency.p99Ms)} ms`} /></>}{record.type === 'stampede' && <><Metric label="Database read attempts" value={number(metrics.databaseReadAttempts)} /><Metric label="Coalesced requests" value={number(metrics.coalescedRequests)} /><Metric label="Read amplification" value={number(metrics.databaseReadAmplification)} /><Metric label="Average latency" value={`${number((metrics.requestLatency as {averageMs:number}).averageMs)} ms`} /><Metric label="P95 / P99 latency" value={`${number((metrics.requestLatency as {p95Ms:number}).p95Ms)} / ${number((metrics.requestLatency as {p99Ms:number}).p99Ms)} ms`} /><Metric label="Execution duration" value={`${number(metrics.executionDurationMs)} ms`} /></>}{record.type === 'cluster-failure' && <><Metric label="Hit ratio" value={percent(Number(metrics.cacheHitRatio))} /><Metric label="Rerouted requests" value={number(metrics.reroutedRequests)} /><Metric label="Database fallbacks" value={number(metrics.databaseFallbacks)} /><Metric label="Remapped keys" value={number(metrics.remappedKeys)} /><Metric label="Recovery duration" value={`${number(metrics.recoveryDurationMs)} ms`} /><Metric label="Failed requests" value={number(metrics.failedRequests)} /><ClusterNodes nodes={Array.isArray(metrics.nodeStats) ? metrics.nodeStats as {id:string;keyCount:number;capacity:number;healthy:boolean;capacityUtilization:number}[] : []} /></>}</div><details><summary>Complete API result</summary><pre className="operation-result">{JSON.stringify(metrics, null, 2)}</pre></details></>}</section>
}
function Metric({ label, value }: { label: string; value: string }) { return <div className="metric-cell"><span>{label}</span><strong>{value}</strong></div> }
function ClusterNodes({ nodes }: { nodes: {id:string;keyCount:number;capacity:number;healthy:boolean;capacityUtilization:number}[] }) { const max = Math.max(1, ...nodes.map(node => node.keyCount)); return <div className="cluster-nodes" aria-label="Cluster node distribution">{nodes.map(node => <div className="cluster-node" key={node.id}><strong>{node.id}</strong><span>{node.healthy ? 'Healthy' : 'Failed'}</span><span>{node.keyCount} / {node.capacity} keys ({percent(node.capacityUtilization)})</span><div role="img" aria-label={`${node.id} holds ${node.keyCount} keys`} className="distribution-bar"><i style={{ width: `${node.keyCount / max * 100}%` }} /></div></div>)}</div> }
function StampedePair({ records, onClose }: { records: ExperimentRecord[]; onClose: () => void }) { const [baseline, protectedRun] = records; const a = baseline?.metrics as Record<string,number>|undefined; const b = protectedRun?.metrics as Record<string,number>|undefined; const reduced = (a?.databaseReadAttempts ?? 0) - (b?.databaseReadAttempts ?? 0); const ratio = a?.databaseReadAttempts ? reduced / a.databaseReadAttempts : 0; return <section className="explorer-panel result-panel"><div className="explorer-panel-heading"><div><span className="panel-kicker">MATCHED STAMPEDE RUNS</span><h2>Single-flight impact</h2></div><button className="icon-button" onClick={onClose}>Close</button></div><p className="metrics-footnote">Both runs use the same scenario and workload configuration. Measurements below came from the two persisted experiment responses.</p><div className="metric-grid"><Metric label="Database reads without single-flight" value={number(a?.databaseReadAttempts)} /><Metric label="Database reads with single-flight" value={number(b?.databaseReadAttempts)} /><Metric label="Reads reduced" value={number(reduced)} /><Metric label="Read reduction" value={percent(ratio)} /><Metric label="Baseline duration" value={`${number(a?.executionDurationMs)} ms`} /><Metric label="Single-flight duration" value={`${number(b?.executionDurationMs)} ms`} /></div></section> }
function Comparison({ records }: { records: ExperimentRecord[] }) {
  const first = records[0]
  const sameType = records.length > 1 && records.every(record => record.type === first?.type)
  const configFor = (record: ExperimentRecord) => record.type === 'workload'
    ? { workload: record.config.workload, capacity: record.capacity, policy: record.policy, ttlMs: record.ttlMs, seed: record.seed }
    : record.type === 'stampede' ? record.config.stampede : record.config.cluster
  const matchKey = (record: ExperimentRecord) => record.type === 'workload'
    ? { workload: record.config.workload, capacity: record.capacity, ttlMs: record.ttlMs, seed: record.seed }
    : configFor(record)
  const matched = sameType && records.every(record => JSON.stringify(matchKey(record)) === JSON.stringify(matchKey(first!)))
  const metricRows = first?.type === 'workload'
    ? ['hit ratio', 'miss ratio', 'database reads', 'evictions', 'expirations', 'throughput (req/s)', 'duration (ms)', 'average latency (ms)', 'P95 latency (ms)', 'P99 latency (ms)']
    : first?.type === 'stampede'
      ? ['cache hits', 'cache misses', 'database read attempts', 'coalesced requests', 'read amplification', 'average latency (ms)', 'P95 latency (ms)', 'P99 latency (ms)', 'execution duration (ms)']
      : first?.type === 'cluster-failure'
        ? ['cache hit ratio', 'cache miss ratio', 'database read attempts', 'rerouted requests', 'database fallbacks', 'remapped keys', 'recovery duration (ms)', 'failed requests'] : []
  const metric = (record: ExperimentRecord, key: string): string => {
    const result = record.metrics as Record<string, unknown> | undefined
    if (!result) return '—'
    const nested = result.metrics as Record<string, unknown> | undefined
    const latency = (nested?.latency ?? result.requestLatency) as Record<string, number> | undefined
    const values: Record<string, unknown> = {
      'hit ratio': nested?.hitRatio, 'miss ratio': nested?.missRatio,
      'database reads': nested?.databaseReads, evictions: nested?.cacheEvictions,
      expirations: nested?.expiredEntries, 'throughput (req/s)': result.throughputRequestsPerSecond,
      'duration (ms)': result.durationMs, 'cache hits': result.cacheHits,
      'cache misses': result.cacheMisses, 'database read attempts': result.databaseReadAttempts,
      'coalesced requests': result.coalescedRequests, 'read amplification': result.databaseReadAmplification,
      'average latency (ms)': latency?.averageMs, 'P95 latency (ms)': latency?.p95Ms,
      'P99 latency (ms)': latency?.p99Ms, 'execution duration (ms)': result.executionDurationMs,
      'cache hit ratio': result.cacheHitRatio, 'cache miss ratio': result.cacheMissRatio,
      'rerouted requests': result.reroutedRequests, 'database fallbacks': result.databaseFallbacks,
      'remapped keys': result.remappedKeys, 'recovery duration (ms)': result.recoveryDurationMs,
      'failed requests': result.failedRequests,
    }
    const value = values[key]
    return /ratio$/i.test(key) && typeof value === 'number' ? percent(value) : number(value)
  }
  return <div className="comparison"><h3>Selected experiment comparison</h3>{records.length < 2 ? <p>Select at least two experiments. Values below always come from persisted API results.</p> : <><p>{matched ? 'Experiment type and workload configuration match. Results are directly comparable.' : 'Types or configurations differ, or workload seeds do not match. Each run is labeled with its configuration. Treat these results as separate observations.'}</p><div className="entries-table-wrap"><table className="entries-table"><thead><tr><th>METRIC / CONFIGURATION</th>{records.map(record => <th key={record.id}>{record.name} ({record.type}, {record.policy.toUpperCase()})</th>)}</tr></thead><tbody><tr><td>Configuration</td>{records.map(record => <td key={record.id}><code>{JSON.stringify(configFor(record))}</code></td>)}</tr><tr><td>Status</td>{records.map(record => <td key={record.id}>{record.status}</td>)}</tr>{metricRows.map(key => <tr key={key}><td>{key}</td>{records.map(record => <td key={record.id}>{metric(record, key)}</td>)}</tr>)}</tbody></table></div><ComparisonVisualization records={records} /></>}</div>
}

function ComparisonVisualization({ records }: { records: ExperimentRecord[] }) {
  const rows = records[0]?.type === 'workload'
    ? ['Hit ratio', 'Database reads', 'Throughput (req/s)', 'P95 latency (ms)']
    : records[0]?.type === 'stampede'
      ? ['Database reads', 'Coalesced requests', 'Execution duration (ms)']
      : ['Hit ratio', 'Rerouted requests', 'Remapped keys', 'Recovery duration (ms)']
  const valueFor = (record: ExperimentRecord, row: string): number | undefined => {
    const result = record.metrics as Record<string, unknown> | undefined
    if (!result) return undefined
    const nested = result.metrics as Record<string, unknown> | undefined
    const latency = (nested?.latency ?? result.requestLatency) as Record<string, number> | undefined
    const key: Record<string, unknown> = {
      'Hit ratio': record.type === 'cluster-failure' ? result.cacheHitRatio : nested?.hitRatio,
      'Database reads': record.type === 'workload' ? nested?.databaseReads : result.databaseReadAttempts,
      'Throughput (req/s)': result.throughputRequestsPerSecond,
      'P95 latency (ms)': latency?.p95Ms,
      'Coalesced requests': result.coalescedRequests,
      'Execution duration (ms)': record.type === 'stampede' ? result.executionDurationMs : result.durationMs,
      'Rerouted requests': result.reroutedRequests,
      'Remapped keys': result.remappedKeys,
      'Recovery duration (ms)': result.recoveryDurationMs,
    }
    const value = key[row]
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined
  }
  return <section className="comparison-chart" aria-label="Visual comparison of measured experiment metrics"><h4>Measured metric comparison</h4><p>Bars are scaled to the largest observed value for each metric in this selection.</p>{rows.map(row => {
    const values = records.map(record => valueFor(record, row))
    const max = Math.max(0, ...values.filter((value): value is number => value !== undefined))
    return <div className="comparison-series" key={row}><strong>{row}</strong>{records.map((record, index) => {
      const value = values[index]
      return <div className="comparison-bar-row" key={record.id}><span>{record.name} · {record.policy.toUpperCase()}</span><div role="img" aria-label={`${record.name}, ${row}, ${value === undefined ? 'no result' : number(value)}`} className="distribution-bar"><i style={{ width: value === undefined || max === 0 ? '0%' : `${value / max * 100}%` }} /></div><code>{value === undefined ? '—' : row === 'Hit ratio' ? percent(value) : number(value)}</code></div>
    })}</div>
  })}</section>
}
