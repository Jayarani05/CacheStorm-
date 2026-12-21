# CacheStorm frontend

The React/Vite dashboard reports live API health (`/api/health/`) and database readiness (`/api/ready/`). It intentionally does not display placeholder cache or performance measurements. Navigation destinations are prepared for Cache Explorer, Workload Lab, Stampede Lab, Cluster Lab, and Experiment History.

Copy `.env.example` to `.env.local` for local overrides. `VITE_API_BASE_URL` defaults to `/api`; in development, Vite proxies `/api` requests to `VITE_API_PROXY_TARGET`, which defaults to `http://127.0.0.1:4000`. Production deployments should configure the API base URL to a same-origin path served by a reverse proxy or an explicitly configured API origin.

Run the app with `npm run dev`. Check it with `npm run build`, `npm run lint`, and `npm test`.

The Cache Explorer creates a process-local backend session, then sends GET, SET, DELETE, and CLEAR operations to `/api/cache-sessions`. It displays the returned cache entries and metrics; inspecting a session does not count as a read or affect eviction order. Sessions are bounded (100 sessions and 5,000 aggregate configured entries per process), expire after inactivity, and are lost if the backend process restarts.
