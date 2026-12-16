import { Global, Module } from '@nestjs/common';
import { CLOCK } from './application/ports/clock.js';
import { RANDOM_SOURCE } from './application/ports/random-source.js';
import { CryptoRandomSource } from './adapters/crypto-random-source.js';
import { SystemClock } from './adapters/system-clock.js';

/** Binds the shared ports to their adapters for every module. */
@Global()
@Module({
  providers: [
    { provide: CLOCK, useClass: SystemClock },
    { provide: RANDOM_SOURCE, useClass: CryptoRandomSource },
  ],
  exports: [CLOCK, RANDOM_SOURCE],
})
export class SharedModule {}
