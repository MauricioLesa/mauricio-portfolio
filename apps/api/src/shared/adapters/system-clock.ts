import type { Clock } from '../application/ports/clock.js';

/** Clock backed by the system time. */
export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}
