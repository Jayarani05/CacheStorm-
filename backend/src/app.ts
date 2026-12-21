import express from 'express';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import { database } from './database/connection.js';
import healthRouter from './routes/health.js';
import { createReadinessRouter } from './routes/readiness.js';
import mongoose from 'mongoose';
import { getCacheEntryModel } from './database/models/CacheEntry.js';
import { getExperimentModel } from './experiments/Experiment.js';
import { ExperimentRepository } from './experiments/ExperimentRepository.js';
import { ExperimentService } from './experiments/ExperimentService.js';
import { createExperimentRouter } from './experiments/experimentRoutes.js';
import { CacheExplorerService } from './cache/CacheExplorerService.js';
import { createCacheExplorerRouter } from './cache/cacheExplorerRoutes.js';
import { createRateLimit } from './middleware/rateLimit.js';

export const createApp = (
  isDatabaseConnected: () => boolean = database.isConnected,
  experimentRouter = createExperimentRouter(new ExperimentService(
    new ExperimentRepository(getExperimentModel(mongoose.connection)),
    getCacheEntryModel(mongoose.connection),
  )),
  cacheExplorerRouter = createCacheExplorerRouter(new CacheExplorerService()),
) => {
  const app = express();

  app.use(requestLogger);
  app.use('/api', createRateLimit({ limit: 240, windowMs: 60_000 }));
  app.use(express.json({ limit: '32kb', strict: true }));
  app.use('/api/health', healthRouter);
  app.use('/api/ready', createReadinessRouter(isDatabaseConnected));
  app.use('/api/experiments', experimentRouter);
  app.use('/api/cache-sessions', cacheExplorerRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
};

const app = createApp();

export default app;
