// UTC calendar keys and durations shared by the limits: rate windows, spend counters and the
// daily visitor-hash rotation all bucket time the same way.

export const HOUR_S = 3600;
export const DAY_S = 24 * HOUR_S;

/** `yyyy-mm-dd` in UTC. */
export const utcDay = (d: Date) => d.toISOString().slice(0, 10);
/** `yyyy-mm` in UTC. */
export const utcMonth = (d: Date) => d.toISOString().slice(0, 7);
/** `yyyy-mm-ddThh` in UTC. */
export const utcHour = (d: Date) => d.toISOString().slice(0, 13);

/** Whole epoch seconds. */
export const epochSeconds = (d: Date) => Math.floor(d.getTime() / 1000);
