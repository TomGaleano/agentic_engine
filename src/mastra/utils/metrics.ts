/**
 * Provides lightweight latency tracking helpers for the minimal agentic core workflow.
 */
export type TimerToken = bigint;

/**
 * Capture a high-resolution start timestamp.
 */
export const startTimer = (): TimerToken => process.hrtime.bigint();

/**
 * Convert the elapsed time between the supplied token and now into milliseconds.
 */
export const stopTimer = (token: TimerToken): number => {
  const diff = process.hrtime.bigint() - token;
  return Number(diff) / 1_000_000;
};
