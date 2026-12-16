import { randomBytes, randomUUID } from 'node:crypto';
import type { Uuid } from '../domain/ids.js';
import type { RandomSource } from '../application/ports/random-source.js';

/** RandomSource backed by node:crypto. */
export class CryptoRandomSource implements RandomSource {
  bytes(length: number): Uint8Array {
    return new Uint8Array(randomBytes(length));
  }

  uuid(): Uuid {
    return randomUUID() as Uuid;
  }
}
