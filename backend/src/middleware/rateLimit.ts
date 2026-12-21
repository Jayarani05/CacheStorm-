import type { RequestHandler } from 'express';

interface RateLimitOptions {
  limit: number;
  windowMs: number;
  maxClients?: number;
  now?: () => number;
}

interface WindowCounter {
  startedAt: number;
  count: number;
}

export const createRateLimit = ({
  limit,
  windowMs,
  maxClients = 10_000,
  now = Date.now,
}: RateLimitOptions): RequestHandler => {
  if (!Number.isSafeInteger(limit) || limit < 1 ||
      !Number.isSafeInteger(windowMs) || windowMs < 1 ||
      !Number.isSafeInteger(maxClients) || maxClients < 1) {
    throw new RangeError('Rate limit settings must be positive safe integers');
  }

  const clients = new Map<string, WindowCounter>();
  return (req, res, next) => {
    const currentTime = now();
    if (!Number.isFinite(currentTime)) {
      next(new Error('Rate limit clock must return a finite number'));
      return;
    }

    const key = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    let counter = clients.get(key);
    if (!counter || currentTime - counter.startedAt >= windowMs || currentTime < counter.startedAt) {
      if (!counter && clients.size >= maxClients) {
        for (const [client, entry] of clients) {
          if (currentTime - entry.startedAt >= windowMs || currentTime < entry.startedAt) {
            clients.delete(client);
          }
        }
        if (clients.size >= maxClients) {
          res.setHeader('Retry-After', Math.ceil(windowMs / 1000));
          res.status(429).json({ success: false, error: 'Request rate limit exceeded' });
          return;
        }
      }
      counter = { startedAt: currentTime, count: 0 };
      clients.set(key, counter);
    }

    counter.count += 1;
    res.setHeader('RateLimit-Limit', limit);
    res.setHeader('RateLimit-Remaining', Math.max(0, limit - counter.count));
    res.setHeader('RateLimit-Reset', Math.ceil((counter.startedAt + windowMs) / 1000));
    if (counter.count > limit) {
      res.setHeader('Retry-After', Math.max(1, Math.ceil((counter.startedAt + windowMs - currentTime) / 1000)));
      res.status(429).json({ success: false, error: 'Request rate limit exceeded' });
      return;
    }
    next();
  };
};
