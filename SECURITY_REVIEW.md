# Module 19 security and integration review

Review date: 2026-12-21

## Confirmed findings and changes

- The root repository had no ignore file. The new root `.gitignore` excludes local environment files, credential-like files, generated output and `.code0/`. A repository index check found only the two checked-in `.env.example` files among environment files.
- Express previously accepted JSON bodies up to its default 100 KB. The API now accepts at most 32 KB and returns sanitized 400 and 413 responses for malformed and oversized JSON.
- API routes had no request-rate limit. They now have a bounded, per-process, per-IP fixed-window limit of 240 requests per minute with `Retry-After` guidance.
- Production startup previously fell back to a local MongoDB URI. Production now requires `MONGODB_URI` with a MongoDB scheme.
- A cache-aside read could finish after a successful write and restore the old value to cache. Per-key activity generations now prevent in-flight reads from repopulating cache after a successful write or delete. State is removed when operations finish, so keys do not accumulate in the tracking map.
- The Compose database used the floating `mongo:8` image and published port 27017 on all host interfaces without authentication. New Compose deployments use MongoDB `8.0.41` and bind the port to loopback.

## MongoDB findings and upgrade path

The installed backend dependency was Mongoose 8.24.15 with MongoDB Node driver 6.20.0. Mongoose 8.24.15 includes the fixes for the reviewed critical `countDocuments()` sanitizer issue and the later Mongoose 8 projection and prototype handling advisories. The manifest previously allowed earlier 8.x versions, so the reviewed security floor was raised as part of moving to Mongoose 9.

MongoDB driver 6.20.0 is affected by CVE-2026-126837 when using `mongodb+srv://` because SRV targets can be validated differently from the host used for the connection. The driver fix is in 7.8.0. The backend now uses Mongoose 9.13.6 and MongoDB driver 7.9.1. The application runtime is Node 22.19.0, above Mongoose 9's documented Node 20.19.0 minimum.

The Mongoose 9 migration required replacing the removed `FilterQuery` type with `QueryFilter`. The application does not use callback-based middleware, UUID schema values, update pipelines or nullable query filters, so the other documented Mongoose 9 breaking changes did not require application changes. All backend unit/regression and Mongo persistence tests are run against the new dependency.

The running MongoDB server was queried and reported **8.2.2**. That rapid release line is unsupported after July 31, 2026 and 8.2.2 is affected by CVE-2025-14847, fixed in the 8.2 line at 8.2.3. MongoDB 8.0.41 is the supported patch release selected for new Compose deployments and includes subsequent 8.0 security fixes. The existing server and data volume were not changed during this review. Before using the existing volume with MongoDB 8.0, make a verified backup and follow MongoDB's supported migration procedure. Do not point the current 8.2 data directory directly at an older 8.0 binary.

## Remaining risks and deployment blockers

- The REST API has no user authentication or authorization. Cache session IDs act as bearer secrets, and experiment history is shared and deletable by any caller who can reach the API. Put the API behind an authenticated gateway or implement application authentication and ownership before exposing it to users or the public internet.
- The process-local rate limiter is an abuse guard, not a distributed quota. It resets on restart and sees a reverse proxy as the client unless deployment configures trusted proxy handling. Enforce limits at the edge as well.
- Compose MongoDB uses no database authentication. Loopback binding protects a local development instance from remote network access. Production must use authenticated MongoDB, TLS, network restrictions and managed secret injection.
- The already-running MongoDB 8.2.2 service remains vulnerable until an operator backs up its data and moves it to a supported patched server. The review did not restart or modify that service.
- Application-level error responses hide stack traces, but deployment still needs centralized log access controls, TLS at the ingress and monitoring for database and API failures.
- Browser automation was unavailable in this environment. The API workflows were exercised directly and frontend behavior was covered by component tests. The manual checklist below covers the browser steps.

## Manual browser verification checklist

1. Open the manually running frontend and confirm health and database readiness are operational after restarting the backend.
2. In Cache Explorer, create an LRU session, SET and GET a value, verify a hit, delete the key, clear the cache, and confirm a different session cannot inspect the first session's random ID.
3. Submit sequential, uniform and hot-key workloads with fixed seeds. Confirm returned request count, cache metrics and latency are shown. Submit invalid limits and confirm the backend error appears.
4. Run the stampede lab. Confirm it saves and compares baseline and single-flight results, including database read reduction.
5. Run cluster failure and recovery. Confirm each returned node's key count, health, rerouting, database fallback and recovery metrics.
6. In history, filter by experiment type and status, page through runs, open details and verify deletion requires confirmation.
7. In Performance Compare, choose matching workload runs with the same seed and compare LRU and LFU. Then choose runs with different configurations and confirm the UI labels them as incomparable observations.
8. Restart the frontend and backend, reload history and confirm persisted experiment records remain available.

## Verification record

Completed checks on 2026-12-21:

- Frontend build, lint and tests: passed, 15 tests.
- Backend build and lint: passed.
- Backend build and tests on Mongoose 9 / MongoDB driver 7.9.1: passed, 93 tests.
- MongoDB persistence integration tests: passed, 2 tests.
- `npm audit` for backend and frontend lockfiles: zero known vulnerabilities in both dependency trees.
- Live workflows against the manually running API: cache create/SET/GET/delete, workload, baseline and single-flight stampede runs, cluster failure and recovery, history, detail lookup and cleanup all passed.
- Interactive browser automation was unavailable. Follow the checklist above for browser verification.

The running MongoDB server remains at 8.2.2 and needs an operator-managed backup and migration to the patched 8.0 line. The unauthenticated API and database remain deployment blockers.
