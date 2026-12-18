# CacheStorm backend

The backend is an independent Express and TypeScript application. It does not connect to MongoDB yet.

## Setup

```sh
npm install
Copy-Item .env.example .env
npm run dev
```

The API listens on port `4000` by default. Set `PORT` and `NODE_ENV` in `.env` to override the defaults.

## Scripts

- `npm run dev` starts the TypeScript server with watch mode.
- `npm run build` compiles source and tests into `dist/`.
- `npm start` starts the compiled server.
- `npm test` builds the project and runs the HTTP tests.

## API

- `GET /api/health` returns the API status and current timestamp.

Unknown routes and unexpected errors return JSON with `success: false` and an `error` message.
