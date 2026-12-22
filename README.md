# CacheStorm backend

The backend is an independent Express and TypeScript application. It connects to MongoDB with Mongoose before accepting HTTP requests.

## Application screenshots

The following screenshots show the CacheStorm frontend running locally.

### System Overview

The dashboard displays API and MongoDB service health, along with navigation to the cache performance and distributed systems labs.

![System Overview](docs/screenshots/system-overview.webp)

### Cache Explorer — Session Configuration

Configure cache capacity, eviction policy, and optional default TTL before creating a cache session. The live cache state panel displays whether a session is active.

![Cache Explorer — Session Configuration](docs/screenshots/cache-explorer-setup.webp)

### Cache Explorer — Operations and Session Metrics

Execute cache operations and inspect the returned JSON alongside live session metrics, including hits, misses, hit ratio, evictions, expirations, utilization, average latency, and request count.

![Cache Explorer — Operations and Session Metrics](docs/screenshots/cache-explorer-operations.webp)

## Setup

```sh
npm install
Copy-Item .env.example .env
npm run dev
```

The API listens on port `4000` by default and connects to `mongodb://127.0.0.1:27017/cachestorm` by default. Set `PORT`, `NODE_ENV`, and `MONGODB_URI` in `.env` to override these values.

## Scripts

- `npm run dev` starts the TypeScript server with watch mode.
- `npm run build` compiles source and tests into `dist/`.
- `npm start` starts the compiled server.
- `npm test` builds the project and runs the HTTP tests.

## API

- `GET /api/health` returns process health and a timestamp.
- `GET /api/ready` returns `200` when MongoDB is connected and `503` otherwise.

Unknown routes and unexpected errors return JSON with `success: false` and an `error` message.
On `SIGINT` or `SIGTERM`, the server stops accepting requests and disconnects from MongoDB.

## In-memory cache

The independent `src/cache/Cache.ts` module exports a generic `Cache<K, V>` backed by JavaScript `Map`. Construct it with a positive safe-integer `maxEntries`; when full, insertion of a new key throws `CacheCapacityError` unless an eviction policy is provided. Updates to existing keys remain allowed.

`get`, `set`, `delete`, `has`, and `size` have O(1) average-time complexity through `Map`. `clear` is O(n) because it removes all entries. Each operation uses O(1) additional space, and the cache itself uses O(n) space for its entries. Capacity rejection is O(1) average-time and does not scan or evict entries.

`LruEvictionPolicy<K>` combines a key-to-node map with a doubly linked recency list. Cache hits and writes move the key to the most-recent end; capacity eviction removes the least-recent key. Policy lookup, access updates, insertion and eviction are O(1) average time, with O(n) metadata space.

`LfuEvictionPolicy<K>` combines a key-to-node map with a map of ordered frequency buckets. Each bucket maintains its entries from least- to most-recently used, and the bucket list is ordered from lowest to highest frequency. New keys start at frequency one, and cache hits or updates increment frequency. Access, update, insertion, deletion and eviction take O(1) average time without scanning buckets; policy metadata uses O(n) space.

### TTL expiration

Set `defaultTtlMs` on `Cache` for a positive finite default expiration, and pass an optional TTL as the third `set` argument to override it. Omit the per-entry TTL to use the default; with no default, entries do not expire. Pass `null` to explicitly disable expiration, or a positive finite number of milliseconds to set or reset the deadline. Updating an existing key replaces its value and resets its TTL according to the same rules. Entries expire when the injected clock reaches or passes their deadline.

The optional `now` constructor function injects the clock; it must return a finite timestamp. `get` and `has` lazily remove an expired key and synchronize eviction policy metadata. `purgeExpired()` removes and returns the number of expired entries. `size()` also purges before returning. When insertion encounters a full cache, it purges expired entries before asking the eviction policy to evict a live entry. No per-entry timers are used.

Expiration checks in `get`/`has` are O(1) average time. `purgeExpired()` and `size()` are O(n) time and O(1) extra space because they scan entries; inserting into a full cache can also take O(n) when checking for expired entries. Normal entry storage is O(n) space, in addition to the selected eviction policy's O(n) metadata.

## MongoDB cache-aside persistence

The cache remains independent of MongoDB. `CacheAsideService` composes it with the `CacheEntryRepository`: reads return a live cached value without a database read, then query and populate the cache on misses. Missing database records return `undefined` and are not cached. If the cache is full and cannot evict, the successful database result is still returned without caching it. Database errors propagate; failed reads are never cached.

Writes and deletes are database-first. The corresponding cache key is invalidated only after the repository operation succeeds. This is process-local cache-aside consistency, not a distributed transaction: concurrent writers or other application instances can observe stale values. The persistence model has a unique key index and Mongoose timestamps.

Run the real persistence integration test with `MONGODB_TEST_URI` pointing to a dedicated database whose name ends in `_cache_aside_test`, for example `mongodb://127.0.0.1:27017/cachestorm_cache_aside_test`. The test uses an independent Mongoose connection, verifies the unique key index and persistence/update/delete operations, and cleans up only a uniquely generated test key; it does not drop collections or touch the application database.

## Performance metrics

`MetricsCollector` is an optional in-memory collector that can be shared by the cache and `CacheAsideService`. Cache `get` operations count exactly one read request and one hit or miss; service-side cache population uses `set` and does not create an additional read. Successful policy removals, TTL expirations, and explicit successful `delete` calls have separate counters. Cache-aside `get`, `set`, and `delete` count one service request each; MongoDB reads and writes count repository attempts (including failures), with failures tracked separately.

Latency timing uses Node's monotonic `performance.now()` clock by default, or an injected monotonic clock for tests. Average/minimum/maximum and percentiles are computed over the most recent bounded latency sample window, while counters remain cumulative since reset. P95/P99 use the nearest-rank method (`ceil(p * n)`) on a sorted copy of retained samples. Empty latency statistics and zero-request hit/miss ratios are zero. Cache size and utilization are sampled on snapshot; the size read purges expired entries first.

The default latency buffer holds at most 1,024 numeric samples (O(1) bounded memory); configure `maxLatencySamples` for another positive safe-integer limit. Snapshot percentile calculation sorts a temporary copy of at most that many samples (O(m log m) time and O(m) temporary memory, where m is the retained sample count). Reset clears cumulative counters and samples but does not mutate cache contents.

## Single-flight cache-aside reads

`CacheAsideService` accepts `{ singleFlight: true }` as its fourth constructor argument to coalesce concurrent misses by key. The first caller performs the repository read and populates the cache; overlapping callers await the same result, including a missing-record result or rejection. Different keys proceed independently. In-flight promises are removed after fulfillment or rejection, so later calls retry normally. The `coalescedRequests` metric counts joined calls; `databaseReads` counts actual repository attempts, while each caller still contributes a cache miss and latency sample.

The `StampedeSimulator.compare(config)` method runs isolated baseline and single-flight simulations with the same configuration, then reports database read reduction and its ratio. `run(config)` retains the non-coalesced baseline; pass `{ singleFlight: true }` to exercise the protected mode. Single-flight state is a process-local Map: it does not coordinate across server processes, and shared results only last while a read is in flight. Its memory is O(k) for k distinct in-flight keys, and cleanup happens on both success and failure.

## Deterministic workload experiments

`src/workload` provides sequential, seeded uniform-random, and hot-key request patterns, plus a bounded worker-pool runner that calls the existing cache-aside service. Configuration requires 1–100,000 requests, a key space of 1–100,000, concurrency of 1–256, and an unsigned 32-bit seed. Hot-key workloads default to one percent of the key space receiving 80 percent of requests; `hotKeyCount` and `hotKeyRequestRatio` can be set explicitly. Reusing the same seed and configuration yields the same key sequence.

Create an experiment with `createWorkloadExperiment({ repository, cacheCapacity, evictionPolicy })`, then call `experiment.runner.run(config)`. Each experiment owns a new cache, eviction policy instance, and metrics collector, so in-memory state and counters never leak between experiments; the repository may intentionally be shared. Results include monotonic request-execution time (excluding key generation), resolved/rejected request counts, requests per second, and the final metrics snapshot. A request is successful when the cache-aside call resolves, including a valid missing-record response; rejected calls count as failures and do not stop other workers.

At most `min(concurrency, requestCount)` workers run, each claiming one next index at a time; the runner does not create one promise per request. The key sequence is materialized once, so generation uses O(requestCount) memory up to the configured cap; execution uses O(concurrency) worker state. Each request is O(1) scheduling overhead, excluding cache and repository work. The seeded generator takes O(requestCount) time. Throughput is total scheduled requests divided by elapsed time, including failed requests; it is zero when measured duration is zero. Experiments isolate cache/metrics only—not database contents, network load, or other processes—and do not implement request coalescing.

## Cache stampede simulation

`src/stampede/StampedeSimulator.ts` runs concurrent cache-aside reads for one key using a simulator-only delayed repository. Select `cold-cache` to start empty or `expired-entry` to seed and expire the key at the configured TTL boundary. Each run creates a fresh one-entry cache, metrics collector, and repository; no MongoDB state is read or changed. Configure 1–1,000 requests, concurrency 1–256, database delay 0–60,000 ms, and TTL greater than 0 through 86,400,000 ms. The delay can be injected for tests; production simulation uses an asynchronous timer.

The result reports request count, cache hits/misses, repository read attempts, coalesced callers, read amplification (database reads divided by requests), the metrics collector's bounded latency summary, and total execution duration. The comparison reports read attempts saved and the relative database-read reduction. The worker pool keeps active reads at or below configured concurrency; O(concurrency) workers are used and cache/repository storage is O(1). Read amplification is at most 1 for this one-key read-only simulation: it approaches 1 when all callers overlap the delayed initial miss, and falls when later callers can use a populated cache. This is a controlled demonstration, not a production benchmark. Single-flight is process-local; there is no cross-process prevention.

## Experiment management API

The experiment service stores configurations and results in MongoDB and runs each workload with a fresh cache and metrics collector. At most two experiments execute concurrently per server process; extra attempts receive `429`. Workload requests are capped by the workload module (100,000) and workload worker concurrency at 256; capacity is capped at 100,000. Experiment execution is synchronous for the API request: the `running` record is persisted before execution and then updated to `completed` or `failed`. Mongo persistence is not an execution queue or distributed lock.

### Run an experiment

`POST /api/experiments` accepts a workload:

```json
{
  "name": "hot-key LRU",
  "type": "workload",
  "policy": "lru",
  "capacity": 100,
  "ttlMs": 30000,
  "workload": {
    "requestCount": 1000,
    "keySpaceSize": 100,
    "concurrency": 8,
    "seed": 42,
    "distribution": "hot-key",
    "hotKeyCount": 5,
    "hotKeyRequestRatio": 0.8
  }
}
```

For a stampede comparison, set `type` to `stampede` and provide `stampede` with `scenario` (`cold-cache` or `expired-entry`), `requestCount`, `concurrency`, `databaseDelayMs`, and `cacheTtlMs`; set `singleFlight: true` to run the coalesced variant. The response is `201` with `{ "success": true, "experiment": { ... } }`. Inputs are validated; malformed configuration returns `400`, execution-capacity exhaustion returns `429`, and database/internal failures return `500`.

### Browse and retrieve experiments

- `GET /api/experiments?page=1&pageSize=20&type=workload&status=completed&policy=lru` returns `{ success, items, total, page, pageSize }`. Filters are optional; page size is limited to 100 and results sort newest first.
- `GET /api/experiments/:id` retrieves one configuration and result, or returns `404`.
- `DELETE /api/experiments/:id` deletes one record and returns `204`, or `404` if absent.

Experiment documents include name, type, policy, capacity, optional TTL and seed, complete workload/stampede configuration, lifecycle status, result metrics, optional execution error and MongoDB `createdAt`/`updatedAt` timestamps. Workload experiments use the cache-entry Mongo repository as their backing store; stampede experiments use only an isolated delayed in-memory repository. Results and cache-aside behavior are process-local during execution; this API does not provide cancellation, background jobs, distributed concurrency control, or transactional rollback.

The MongoDB persistence test uses an independent connection to a dedicated database ending in `_cache_aside_test`, inserts a uniquely named fixture and deletes only its exact document. Run it alongside the cache persistence test with `MONGODB_TEST_URI` set to that isolated database.

## Consistent hashing cache cluster

`src/cluster/ConsistentHashRing.ts` hashes UTF-16 code units with 32-bit FNV-1a. A node contributes a configurable number of virtual tokens (default 100, maximum 10,000). Token collisions have stable order by unsigned position, node identifier and virtual-node index. Lookup uses binary search for the first token at or clockwise after the key hash and wraps to the first token when needed: O(log(N × V)) lookup, O(N × V log(N × V)) node insertion due to sorting, and O(N × V) token storage for N nodes and V virtual nodes.

`CacheCluster` creates a separate cache, eviction policy instance, TTL and `MetricsCollector` for each node. Reads and writes route to the ring owner; stats report per-node live keys, configured capacity, utilization, policy and metrics. Add/remove operations optionally accept a sample key list and return how many sampled owners changed. Remapping calculation is O(K log(N × V)) time and O(K) temporary owner storage for K sampled keys. It measures the supplied sample only, not every possible key.

## Cache node failure simulation

`CacheCluster.failNode(id, sampleKeys)` removes a node from the active routing ring while preserving the original placement ring for identifying reroutes. Requests for a failed owner are sent to the next healthy node clockwise; if the active ring is empty, `getWithRepository(key, repository)` falls back directly to the repository. Repository errors propagate to the caller and increment database-failure totals. Recovery installs a new empty cache for that node, retains the node's metrics history, and re-adds its virtual tokens. Failure and recovery return sampled remapping counts; recovery also reports elapsed in-process time. Cluster snapshots include per-node health and aggregate failure, reroute, database fallback/failure, remapped-key and recovery counters.

### Persisted cluster failure experiments

The existing experiment endpoint accepts `type: "cluster-failure"` and a `cluster` configuration:

```json
{
  "name": "three-node failover",
  "type": "cluster-failure",
  "cluster": {
    "nodes": ["node-a", "node-b", "node-c"],
    "virtualNodes": 100,
    "capacityPerNode": 1000,
    "policy": "lru",
    "ttlMs": 30000,
    "keySpaceSize": 100,
    "concurrency": 8,
    "requestsBeforeFailure": 100,
    "requestsDuringFailure": 100,
    "requestsAfterRecovery": 50,
    "failedNodeIds": ["node-a", "node-b"],
    "recoveredNodeIds": ["node-a"]
  }
}
```

Runs are bounded to 32 nodes, 10,000 virtual nodes per node, 100,000 cache entries per node, 10,000 keys and requests, and concurrency 128. Phase request counts must total at least one; failed ids must exist in the configured nodes and recovered ids must be a subset of failed ids. The persisted result includes phase totals, node failure/recovery events, rerouted requests, repository attempts/failures, cache hit/miss ratios, sampled key remapping, recovery time and per-node health/utilization/metrics.

This is an in-process logical simulation. Routing, failure state and caches are not shared across server processes. There is no replication, data migration, distributed consensus, network transport, or durable cache recovery; the backing repository remains the source of truth when no cache node is healthy.

## Interactive cache explorer sessions

The cache explorer API reuses the same `Cache` engine as simulations and keeps separate cache/metrics state for each process-local session. Create a session with `POST /api/cache-sessions`:

```json
{ "capacity": 64, "policy": "lru", "ttlMs": 30000 }
```

`capacity` is required (1–500), `policy` is `lru` or `lfu`, and `ttlMs` is optional (1–86,400,000 ms). The response contains the session id, configuration, current entries and metrics. Use `GET /api/cache-sessions/:id` to inspect without recording a cache read or changing eviction order. Use `POST /api/cache-sessions/:id/operations` with `{"type":"get","key":"user:42"}`, `{"type":"set","key":"user:42","value":{"name":"Ada"}}`, `{"type":"delete","key":"user:42"}`, or `{"type":"clear"}`. Operation responses include the actual result and refreshed session snapshot; values must be JSON serializable and no larger than 8 KiB, and keys are limited to 256 characters. `DELETE /api/cache-sessions/:id` closes a session.

At most 100 active sessions and 5,000 aggregate configured cache entries are retained per process. Sessions expire lazily after 30 minutes without use, and all session state is lost on process restart. This is a local interactive simulator, not durable storage or shared multi-process state.
