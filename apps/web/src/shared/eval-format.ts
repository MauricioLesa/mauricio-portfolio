// How the Evals page writes its numbers. Shared with its e2e test, which checks the page against
// the seeded runs.

/** 0.921 -> "92.1%", 1 -> "100%". */
export const formatPercent = (rate: number) => `${(rate * 100).toFixed(1).replace(/\.0$/, '')}%`;
export const formatUsd = (value: number) => `$${value.toFixed(4)}`;
export const formatMs = (value: number) => `${Math.round(value).toLocaleString('en-US')} ms`;
/** The UTC calendar day of an ISO timestamp. */
export const formatDay = (iso: string) => new Date(iso).toISOString().slice(0, 10);
