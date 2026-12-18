import express from 'express';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import healthRouter from './routes/health.js';

const app = express();

app.use(requestLogger);
app.use(express.json());
app.use('/api/health', healthRouter);
app.use(notFoundHandler);
app.use(errorHandler);

export default app;
