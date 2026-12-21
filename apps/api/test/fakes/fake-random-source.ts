import type { Uuid } from '../../src/shared/domain/ids.js';
import type { RandomSource } from '../../src/shared/application/ports/random-source.js';

/** Predictable randomness: every call returns new, distinct bytes and UUIDs. */
export class FakeRandomSource implements RandomSource {
  private calls = 0;

  bytes(length: number): Uint8Array {
    this.calls += 1;
    return new Uint8Array(length).fill(this.calls % 256);
  }

  uuid(): Uuid {
    this.calls += 1;
    return `00000000-0000-4000-8000-${String(this.calls).padStart(12, '0')}` as Uuid;
  }
}
