import { Router, type Response } from 'express';
import {
  CacheExplorerError,
  CacheExplorerService,
  type CacheExplorerOperationInput,
  type CreateCacheSessionInput,
} from './CacheExplorerService.js';

const respondWithError = (error: unknown, res: Response): void => {
  if (error instanceof CacheExplorerError) {
    res.status(error.status).json({ success: false, error: error.message });
  } else {
    res.status(500).json({ success: false, error: 'Cache session operation failed' });
  }
};

export const createCacheExplorerRouter = (service: CacheExplorerService): Router => {
  const router = Router();

  router.post('/', (req, res) => {
    try {
      const session = service.create(req.body as CreateCacheSessionInput);
      res.status(201).json({ success: true, session });
    } catch (error) {
      respondWithError(error, res);
    }
  });

  router.get('/:id', (req, res) => {
    try {
      res.json({ success: true, session: service.inspect(req.params.id) });
    } catch (error) {
      respondWithError(error, res);
    }
  });

  router.post('/:id/operations', (req, res) => {
    try {
      const result = service.operate(req.params.id, req.body as CacheExplorerOperationInput);
      res.json({ success: true, ...result });
    } catch (error) {
      respondWithError(error, res);
    }
  });

  router.delete('/:id', (req, res) => {
    try {
      service.delete(req.params.id);
      res.status(204).end();
    } catch (error) {
      respondWithError(error, res);
    }
  });

  return router;
};
