import 'server-only';
import type { Counters } from './counters';
import { epochSeconds, HOUR_S, utcHour } from './time';

// T021: a fixed one-hour UTC window per visitor and kind. One atomic ADD per request, so
// concurrent Lambda instances can't both let the last allowed request through twice.

/**
 * One kind today. It stays in the key (RATE#<kind>#…) so the stored row format is unchanged and
 * another limit can be added without a migration.
 */
export type RateKind = 'chat';

export type RateCheck = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/** Counts this request, then says whether it is within `limitPerHour` for the current window. */
export async function checkAndCountRate(
  counters: Counters,
  kind: RateKind,
  visitorHash: string,
  { limitPerHour, now }: { limitPerHour: number; now: Date },
): Promise<RateCheck> {
  const windowStart = Math.floor(epochSeconds(now) / HOUR_S) * HOUR_S;
  // Kept one hour past the window's end, then DynamoDB's TTL removes it.
  const expiresAtEpochSec = windowStart + 2 * HOUR_S;

  const count = await counters.add(`RATE#${kind}#${visitorHash}`, `W#${utcHour(now)}`, 1, expiresAtEpochSec);
  if (count <= limitPerHour) return { allowed: true };
  return { allowed: false, retryAfterSeconds: Math.ceil(windowStart + HOUR_S - now.getTime() / 1000) };
}
