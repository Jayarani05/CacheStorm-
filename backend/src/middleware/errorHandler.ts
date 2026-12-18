import type { ErrorRequestHandler, RequestHandler } from 'express';

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  const error = new Error(`Route not found: ${req.method} ${req.originalUrl}`);
  Object.assign(error, { status: 404 });
  next(error);
};

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  const status =
    typeof error.status === 'number' && error.status >= 400 && error.status < 600
      ? error.status
      : 500;

  if (status === 500) {
    console.error(error);
  }

  res.status(status).json({
    success: false,
    error: status === 500 ? 'Internal server error' : error.message,
  });
};
