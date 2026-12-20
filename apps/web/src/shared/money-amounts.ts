// Money amounts must not appear in page text: spending limits and budgets are stated without
// numbers, so changing a limit needs no page edit. The one exception is /evals, which shows the
// measured cost of recorded eval runs. Used by content:check (scripts/content-checks.ts) and
// tests/e2e/money-amounts.spec.ts; it lives in src/shared beside contact-patterns.ts.

const NUMBER = String.raw`\d+(?:,\d{3})*(?:\.\d+)?`;

/** "$1.40", "US$ 5", "5$", "USD 10", "10 USD", "5 dollars", "3 cents". Words such as "a few cents" don't match. */
const MONEY_AMOUNT = new RegExp(
  String.raw`(?:US)?\$\s?${NUMBER}|\b${NUMBER}\s?\$|\bUSD\s?${NUMBER}|\b${NUMBER}\s?(?:USD|dollars?|cents?)\b`,
  'gi',
);

/** Every distinct money amount in the text, as written. */
export function findMoneyAmounts(text: string): string[] {
  return [...new Set(text.match(MONEY_AMOUNT) ?? [])];
}
