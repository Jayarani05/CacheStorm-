import app from './app.js';
import { env } from './config/env.js';
import { database } from './database/connection.js';

const startServer = async (): Promise<void> => {
  await database.connect(env.mongoUri);

  const server = app.listen(env.port, () => {
    console.log(`CacheStorm API listening on port ${env.port}`);
  });

  let isShuttingDown = false;
  const shutdown = (signal: NodeJS.Signals): void => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`${signal} received; shutting down`);

    server.close((error) => {
      if (error) {
        console.error('HTTP server shutdown failed', error);
        process.exitCode = 1;
      }

      void database.disconnect().catch(() => {
        process.exitCode = 1;
      });
    });
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
};

void startServer().catch((error: unknown) => {
  console.error('CacheStorm API startup failed', error);
  process.exitCode = 1;
});
