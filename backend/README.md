# CacheStorm backend

The backend is an independent Express and TypeScript application. It connects to MongoDB with Mongoose before accepting HTTP requests.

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
