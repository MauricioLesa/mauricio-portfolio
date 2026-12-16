/** Injection token for the Clock port. */
export const CLOCK = Symbol('Clock');

/** The current time, so rules that depend on it can be tested with a fixed clock. */
export interface Clock {
  now(): Date;
}
