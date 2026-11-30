import 'server-only';
import { getConfig, requireConfig, type Config } from '../config';
import type { Counters } from './counters';
import { checkAndCountRate } from './rateLimit';
import { DAY_S, epochSeconds, utcDay, utcMonth } from './time';

// T071 (spend cap) and the chat rate limit (counted by T021's checkAndCountRate). Amounts are
// stored in micro-USD so the counters stay whole numbers.

export interface Limits {
  dailyUsd: number;
  monthlyUsd: number;
  chatPerHour: number;
}

/**
 * Caps for the fake provider when none are set. The fake model costs nothing, so these only have
 * to be small and obviously not a real budget.
 */
export const FAKE_CAPS_USD = { daily: 0.01, monthly: 0.1 } as const;

/**
 * With a real provider the caps come only from the environment (set at deploy time, not in the
 * repo), and a missing cap is an error, so the assistant never runs without a limit. The fake
 * provider (dev, CI) falls back to FAKE_CAPS_USD. Invalid values are rejected by config.ts.
 */
export function limitsFromConfig(config: Config = getConfig()): Limits {
  const cap = (key: 'SPEND_CAP_DAILY_USD' | 'SPEND_CAP_MONTHLY_USD', fakeDefault: number) =>
    config.CHAT_PROVIDER === 'fake' ? (config[key] ?? fakeDefault) : requireConfig(config, key);
  return {
    dailyUsd: cap('SPEND_CAP_DAILY_USD', FAKE_CAPS_USD.daily),
    monthlyUsd: cap('SPEND_CAP_MONTHLY_USD', FAKE_CAPS_USD.monthly),
    chatPerHour: config.RATE_LIMIT_CHAT_PER_HOUR,
  };
}

const secondsToNextDay = (d: Date) => DAY_S - (epochSeconds(d) % DAY_S);
/** How long the spend counters are kept, for their TTL. */
const SPEND_DAY_KEEP_S = 40 * DAY_S;
const SPEND_MONTH_KEEP_S = 400 * DAY_S;

export type LimitCheck = { ok: true } | { ok: false; reason: 'rate_limited' | 'daily_cap' | 'monthly_cap'; retryAfterSeconds: number };

/** Counts this request against the visitor's hourly limit, then checks the spend caps. */
export async function checkLimits(counters: Counters, limits: Limits, visitorHash: string, now: Date): Promise<LimitCheck> {
  const rate = await checkAndCountRate(counters, 'chat', visitorHash, { limitPerHour: limits.chatPerHour, now });
  if (!rate.allowed) return { ok: false, reason: 'rate_limited', retryAfterSeconds: rate.retryAfterSeconds };

  const [spentDay, spentMonth] = await Promise.all([
    counters.get('SPEND#DAY', utcDay(now)),
    counters.get('SPEND#MONTH', utcMonth(now)),
  ]);
  if (spentMonth >= limits.monthlyUsd * 1e6) return { ok: false, reason: 'monthly_cap', retryAfterSeconds: secondsToNextDay(now) };
  if (spentDay >= limits.dailyUsd * 1e6) return { ok: false, reason: 'daily_cap', retryAfterSeconds: secondsToNextDay(now) };
  return { ok: true };
}

export async function recordSpend(counters: Counters, costUsd: number, now: Date): Promise<void> {
  const micro = Math.ceil(costUsd * 1e6);
  await Promise.all([
    counters.add('SPEND#DAY', utcDay(now), micro, epochSeconds(now) + SPEND_DAY_KEEP_S),
    counters.add('SPEND#MONTH', utcMonth(now), micro, epochSeconds(now) + SPEND_MONTH_KEEP_S),
  ]);
}
