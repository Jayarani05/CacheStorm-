export type WorkloadDistribution = 'sequential' | 'uniform' | 'hot-key';

export interface WorkloadConfig {
  requestCount: number;
  keySpaceSize: number;
  concurrency: number;
  seed: number;
  distribution: WorkloadDistribution;
  hotKeyCount?: number;
  hotKeyRequestRatio?: number;
}

export const MAX_WORKLOAD_REQUESTS = 100_000;
export const MAX_KEY_SPACE_SIZE = 100_000;
export const MAX_WORKLOAD_CONCURRENCY = 256;

const validateConfig = (config: WorkloadConfig): void => {
  if (!Number.isSafeInteger(config.requestCount) || config.requestCount < 1 ||
      config.requestCount > MAX_WORKLOAD_REQUESTS) {
    throw new RangeError(`requestCount must be between 1 and ${MAX_WORKLOAD_REQUESTS}`);
  }
  if (!Number.isSafeInteger(config.keySpaceSize) || config.keySpaceSize < 1 ||
      config.keySpaceSize > MAX_KEY_SPACE_SIZE) {
    throw new RangeError(`keySpaceSize must be between 1 and ${MAX_KEY_SPACE_SIZE}`);
  }
  if (!Number.isSafeInteger(config.concurrency) || config.concurrency < 1 ||
      config.concurrency > MAX_WORKLOAD_CONCURRENCY) {
    throw new RangeError(`concurrency must be between 1 and ${MAX_WORKLOAD_CONCURRENCY}`);
  }
  if (!Number.isInteger(config.seed) || config.seed < 0 || config.seed > 0xffff_ffff) {
    throw new RangeError('seed must be an unsigned 32-bit integer');
  }
  if (!['sequential', 'uniform', 'hot-key'].includes(config.distribution)) {
    throw new RangeError('distribution must be sequential, uniform, or hot-key');
  }
  if (config.distribution === 'hot-key') {
    const hotKeyCount = config.hotKeyCount ?? Math.max(1, Math.floor(config.keySpaceSize * 0.01));
    const hotKeyRequestRatio = config.hotKeyRequestRatio ?? 0.8;
    if (!Number.isSafeInteger(hotKeyCount) || hotKeyCount < 1 ||
        hotKeyCount > config.keySpaceSize) {
      throw new RangeError('hotKeyCount must be between 1 and keySpaceSize');
    }
    if (!Number.isFinite(hotKeyRequestRatio) || hotKeyRequestRatio <= 0 ||
        hotKeyRequestRatio > 1) {
      throw new RangeError('hotKeyRequestRatio must be greater than 0 and at most 1');
    }
  }
};

const createRandom = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 0x1_0000_0000;
  };
};

export const generateWorkloadKeys = (config: WorkloadConfig): string[] => {
  validateConfig(config);
  const keys = new Array<string>(config.requestCount);
  const random = createRandom(config.seed);
  const hotKeyCount = config.hotKeyCount ?? Math.max(1, Math.floor(config.keySpaceSize * 0.01));
  const hotKeyRequestRatio = config.hotKeyRequestRatio ?? 0.8;

  for (let index = 0; index < config.requestCount; index += 1) {
    let keyIndex: number;
    switch (config.distribution) {
      case 'sequential':
        keyIndex = index % config.keySpaceSize;
        break;
      case 'uniform':
        keyIndex = Math.floor(random() * config.keySpaceSize);
        break;
      case 'hot-key':
        keyIndex = hotKeyCount === config.keySpaceSize || random() < hotKeyRequestRatio
          ? Math.floor(random() * hotKeyCount)
          : hotKeyCount + Math.floor(random() * (config.keySpaceSize - hotKeyCount));
        break;
    }
    keys[index] = `key:${keyIndex}`;
  }

  return keys;
};

export const validateWorkloadConfig = (config: WorkloadConfig): void => {
  validateConfig(config);
};
