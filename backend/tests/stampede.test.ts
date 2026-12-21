import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  StampedeSimulator,
  type StampedeConfig,
  type StampedeScenario,
} from '../src/stampede/StampedeSimulator.js';

const makeConfig = (scenario: StampedeScenario): StampedeConfig => ({
  scenario,
  requestCount: 6,
  concurrency: 6,
  databaseDelayMs: 25,
  cacheTtlMs: 100,
});

const createControlledDelay = (expectedCalls: number) => {
  let calls = 0;
  let release!: () => void;
  let markStarted!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const allStarted = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  return {
    allStarted,
    release,
    delay: async (_delayMs: number): Promise<void> => {
      calls += 1;
      if (calls === expectedCalls) markStarted();
      await gate;
    },
    get calls() {
      return calls;
    },
  };
};

for (const scenario of ['cold-cache', 'expired-entry'] as const) {
  test(`${scenario} concurrent requests stampede the repository before cache population`, async () => {
    const controlled = createControlledDelay(6);
    const simulator = new StampedeSimulator({
      value: 'database-value',
      delay: controlled.delay,
    });
    const resultPromise = simulator.run(makeConfig(scenario));

    await controlled.allStarted;
    assert.equal(controlled.calls, 6);
    controlled.release();

    const result = await resultPromise;
    assert.deepEqual({
      totalRequests: result.totalRequests,
      cacheHits: result.cacheHits,
      cacheMisses: result.cacheMisses,
      databaseReadAttempts: result.databaseReadAttempts,
      databaseReadAmplification: result.databaseReadAmplification,
    }, {
      totalRequests: 6,
      cacheHits: 0,
      cacheMisses: 6,
      databaseReadAttempts: 6,
      databaseReadAmplification: 1,
    });
    assert.equal(result.requestLatency.sampleCount, 6);
    assert.ok(result.requestLatency.averageMs >= 0);
    assert.ok(result.executionDurationMs >= 0);
  });
}

test('bounded concurrency limits simultaneous database reads and later callers hit cache', async () => {
  const controlled = createControlledDelay(2);
  const simulator = new StampedeSimulator({
    value: 'value',
    delay: controlled.delay,
  });
  const resultPromise = simulator.run({
    ...makeConfig('cold-cache'),
    requestCount: 5,
    concurrency: 2,
  });

  await controlled.allStarted;
  assert.equal(controlled.calls, 2);
  controlled.release();
  const result = await resultPromise;

  assert.equal(result.totalRequests, 5);
  assert.equal(result.cacheMisses, 2);
  assert.equal(result.cacheHits, 3);
  assert.equal(result.databaseReadAttempts, 2);
  assert.equal(result.databaseReadAmplification, 0.4);
});

test('simulator runs use isolated cache and metrics state', async () => {
  const simulator = new StampedeSimulator({
    value: 'value',
    delay: async () => undefined,
  });
  const config = { ...makeConfig('cold-cache'), requestCount: 2, concurrency: 2 };

  const first = await simulator.run(config);
  const second = await simulator.run(config);

  assert.equal(first.databaseReadAttempts, 2);
  assert.equal(second.databaseReadAttempts, 2);
  assert.equal(first.cacheMisses, 2);
  assert.equal(second.cacheMisses, 2);
});

test('comparison reports database read reduction with single-flight enabled', async () => {
  const simulator = new StampedeSimulator({
    value: 'value',
    delay: async () => undefined,
  });
  const comparison = await simulator.compare(makeConfig('cold-cache'));

  assert.equal(comparison.withoutSingleFlight.databaseReadAttempts, 6);
  assert.equal(comparison.withSingleFlight.databaseReadAttempts, 1);
  assert.equal(comparison.withSingleFlight.coalescedRequests, 5);
  assert.equal(comparison.databaseReadsReduced, 5);
  assert.equal(comparison.databaseReadReductionRatio, 5 / 6);
});

test('invalid simulator limits are rejected', async () => {
  const simulator = new StampedeSimulator({ value: 'value' });
  for (const invalid of [
    { ...makeConfig('cold-cache'), requestCount: 0 },
    { ...makeConfig('cold-cache'), concurrency: 257 },
    { ...makeConfig('cold-cache'), databaseDelayMs: -1 },
    { ...makeConfig('cold-cache'), databaseDelayMs: 60_001 },
    { ...makeConfig('cold-cache'), cacheTtlMs: 0 },
    { ...makeConfig('cold-cache'), cacheTtlMs: 86_400_001 },
  ]) {
    await assert.rejects(simulator.run(invalid), RangeError);
  }
});
