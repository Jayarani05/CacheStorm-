import { useState } from 'react'
import { useBackendStatus } from './hooks/useBackendStatus'
import { CacheExplorer } from './CacheExplorer'
import { ExperimentPage } from './Experiments'
import './App.css'

const navigation = [
  { id: 'overview', label: 'Overview', symbol: '◫' },
  { id: 'explorer', label: 'Cache Explorer', symbol: '⌕' },
  { id: 'workload', label: 'Workload Lab', symbol: '↗' },
  { id: 'stampede', label: 'Stampede Lab', symbol: '⚡' },
  { id: 'cluster', label: 'Cluster Lab', symbol: '▦' },
  { id: 'history', label: 'Experiment History', symbol: '◷' },
  { id: 'compare', label: 'Performance Compare', symbol: '≍' },
] as const

type PageId = (typeof navigation)[number]['id']

function App() {
  const [activePage, setActivePage] = useState<PageId>('overview')
  const backend = useBackendStatus()
  const activeNavigation = navigation.find(({ id }) => id === activePage)!

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Main navigation">
        <button className="brand" onClick={() => setActivePage('overview')} type="button">
          <span className="brand-mark" aria-hidden="true">C</span>
          <span>
            <strong>CacheStorm</strong>
            <small>PERFORMANCE LAB</small>
          </span>
        </button>
        <div className="nav-caption">WORKSPACE</div>
        <nav className="nav-list">
          {navigation.map((item) => (
            <button
              aria-current={activePage === item.id ? 'page' : undefined}
              className={`nav-item${activePage === item.id ? ' active' : ''}`}
              key={item.id}
              onClick={() => setActivePage(item.id)}
              type="button"
            >
              <span className="nav-symbol" aria-hidden="true">{item.symbol}</span>
              <span>{item.label}</span>
              {item.id === 'explorer' && <span className="nav-tag">NEW</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer">
          <span className="avatar" aria-hidden="true">CS</span>
          <span><strong>Local workspace</strong><small>Development environment</small></span>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs"><span>Workspace</span><span aria-hidden="true">/</span><strong>{activeNavigation.label}</strong></div>
          <div className="topbar-meta">
            <span className="environment"><span className="environment-dot" /> LOCAL ENVIRONMENT</span>
            <span className="topbar-divider" />
            <span className="monogram" aria-label="CacheStorm">CS</span>
          </div>
        </header>

        <div className="content">
          <section className="page-heading">
            <div>
              <div className="eyebrow">CACHE PERFORMANCE &amp; DISTRIBUTED SYSTEMS</div>
              <h1>{activePage === 'overview' ? 'System overview' : activeNavigation.label}</h1>
              <p>{activePage === 'overview'
                ? 'Your cache infrastructure, at a glance.'
                : activePage === 'explorer'
                  ? 'Create an isolated cache session and inspect real operations.'
                  : `${activeNavigation.label} tools will be available here.`}</p>
            </div>
            <div className="live-indicator"><span className="pulse-dot" /> LIVE STATUS</div>
          </section>

          <section aria-label="Backend service status" className="status-grid">
            <StatusCard
              detail={backend.error ?? backend.health?.timestamp ?? 'Waiting for backend response'}
              label="API service"
              state={backend.loading ? 'checking' : backend.health ? 'online' : 'offline'}
            />
            <StatusCard
              detail={backend.error ?? (backend.readiness?.database === 'connected'
                ? 'Database connection established'
                : backend.readiness?.database === 'disconnected'
                  ? 'Database connection unavailable'
                  : 'Waiting for readiness response')}
              label="Database"
              state={backend.loading ? 'checking' : backend.readiness?.success ? 'online' : backend.readiness ? 'offline' : 'unknown'}
            />
          </section>

          {backend.error && (
            <div className="error-banner" role="alert">
              <span className="error-icon" aria-hidden="true">!</span>
              <div><strong>Backend connection issue</strong><p>{backend.error}</p></div>
              <button className="retry-button" onClick={backend.refresh} type="button">Retry</button>
            </div>
          )}

          {activePage === 'overview' ? (
            <section className="welcome-panel">
              <div className="welcome-copy">
                <span className="panel-kicker">READY TO EXPERIMENT</span>
                <h2>Understand your cache.<br />Improve what matters.</h2>
                <p>Explore cache behavior, run repeatable workloads, and study distributed systems — all in one place.</p>
                <button className="primary-button" onClick={() => setActivePage('explorer')} type="button">
                  Open Cache Explorer <span aria-hidden="true">→</span>
                </button>
              </div>
              <div aria-hidden="true" className="welcome-art">
                <div className="art-ring art-ring-one" />
                <div className="art-ring art-ring-two" />
                <div className="art-core"><span>CS</span></div>
                <span className="art-node node-one" />
                <span className="art-node node-two" />
                <span className="art-node node-three" />
              </div>
            </section>
          ) : activePage === 'explorer' ? (
            <CacheExplorer />
          ) : activePage === 'workload' || activePage === 'stampede' || activePage === 'cluster' || activePage === 'history' || activePage === 'compare' ? (
            <ExperimentPage page={activePage} />
          ) : (
            <section className="placeholder-panel">
              <span className="placeholder-symbol" aria-hidden="true">{activeNavigation.symbol}</span>
              <h2>{activeNavigation.label}</h2>
              <p>This workspace is prepared for the next CacheStorm module. No simulated or placeholder performance data is shown.</p>
              <button className="secondary-button" onClick={() => setActivePage('overview')} type="button">Back to overview</button>
            </section>
          )}

          <footer className="content-footer">
            <span>CacheStorm <span aria-hidden="true">·</span> Cache performance lab</span>
            <span>Service status refreshes every 15 seconds</span>
          </footer>
        </div>
      </main>
    </div>
  )
}

interface StatusCardProps {
  label: string
  state: 'checking' | 'online' | 'offline' | 'unknown'
  detail: string
}

function StatusCard({ label, state, detail }: StatusCardProps) {
  const stateLabel = {
    checking: 'Checking',
    online: 'Operational',
    offline: 'Unavailable',
    unknown: 'Unknown',
  }[state]

  return (
    <article className="status-card">
      <div className="status-card-top">
        <span className="status-card-label">{label}</span>
        <span className={`status-chip ${state}`}><span />{stateLabel}</span>
      </div>
      <p className="status-card-value">{state === 'checking' ? 'Connecting…' : stateLabel}</p>
      <p className="status-card-detail">{detail}</p>
    </article>
  )
}

export default App
