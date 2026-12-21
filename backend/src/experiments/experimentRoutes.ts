import { Router, type Response } from 'express';
import { isValidObjectId } from 'mongoose';
import {
  ExperimentCapacityError,
  ExperimentNotFoundError,
  ExperimentService,
  ExperimentValidationError,
} from './ExperimentService.js';
import type { CreateExperimentInput } from './ExperimentService.js';

const respondWithError = (error: unknown, res: Response): void => {
  if (error instanceof ExperimentValidationError) {
    res.status(400).json({ success: false, error: error.message });
  } else if (error instanceof ExperimentNotFoundError) {
    res.status(404).json({ success: false, error: error.message });
  } else if (error instanceof ExperimentCapacityError) {
    res.status(429).json({ success: false, error: error.message });
  } else {
    res.status(500).json({ success: false, error: 'Experiment operation failed' });
  }
};

export const createExperimentRouter = (service: ExperimentService): Router => {
  const router = Router();

  router.post('/', async (req, res) => {
    try {
      const experiment = await service.run(req.body as CreateExperimentInput);
      res.status(201).json({ success: true, experiment });
    } catch (error) {
      respondWithError(error, res);
    }
  });

  router.get('/', async (req, res) => {
    try {
      const parseInteger = (value: unknown, fallback: number): number => {
        if (value === undefined) return fallback;
        if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
          throw new ExperimentValidationError('pagination values must be positive integers');
        }
        return Number(value);
      };
      const history = await service.history({
        type: typeof req.query.type === 'string' ? req.query.type : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        policy: typeof req.query.policy === 'string' ? req.query.policy : undefined,
      }, parseInteger(req.query.page, 1), parseInteger(req.query.pageSize, 20));
      res.json({ success: true, ...history });
    } catch (error) {
      respondWithError(error, res);
    }
  });

  router.get('/:id', async (req, res) => {
    if (!isValidObjectId(req.params.id)) {
      res.status(404).json({ success: false, error: 'Experiment was not found' });
      return;
    }
    try {
      res.json({ success: true, experiment: await service.get(req.params.id) });
    } catch (error) {
      respondWithError(error, res);
    }
  });

  router.delete('/:id', async (req, res) => {
    if (!isValidObjectId(req.params.id)) {
      res.status(404).json({ success: false, error: 'Experiment was not found' });
      return;
    }
    try {
      await service.delete(req.params.id);
      res.status(204).end();
    } catch (error) {
      respondWithError(error, res);
    }
  });

  return router;
};
