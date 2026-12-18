import express from 'express';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import { database } from './database/connection.js';
import healthRouter from './routes/health.js';
import { createReadinessRouter } from './routes/readiness.js';

export const createApp = (isDatabaseConnected: () => boolean = database.isConnected) => {
  const app = express();

  app.use(requestLogger);
  app.use(express.json());
  app.use('/api/health', healthRouter);
  app.use('/api/ready', createReadinessRouter(isDatabaseConnected));
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
};

const app = createApp();

export default app;
