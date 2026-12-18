import { Router } from 'express';

export const createReadinessRouter = (isDatabaseConnected: () => boolean) => {
  const readinessRouter = Router();

  readinessRouter.get('/', (_req, res) => {
    const connected = isDatabaseConnected();

    res.status(connected ? 200 : 503).json({
      success: connected,
      status: connected ? 'ready' : 'not_ready',
      database: connected ? 'connected' : 'disconnected',
    });
  });

  return readinessRouter;
};
