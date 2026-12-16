import type { Uuid } from '../../domain/ids.js';

/** Injection token for the RandomSource port. */
export const RANDOM_SOURCE = Symbol('RandomSource');

/** Cryptographically secure randomness: raw bytes and UUIDs. */
export interface RandomSource {
  bytes(length: number): Uint8Array;
  uuid(): Uuid;
}
