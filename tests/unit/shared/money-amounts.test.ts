import { describe, expect, it } from 'vitest';
import { findMoneyAmounts } from '@/shared/money-amounts';

describe('findMoneyAmounts', () => {
  it.each([
    ['about $1.40 a day', '$1.40'],
    ['passes $5', '$5'],
    ['unos 5$ al día', '5$'],
    ['a US$ 10 budget', 'US$ 10'],
    ['capped at USD 40', 'USD 40'],
    ['about 2 dollars', '2 dollars'],
    ['a 1,000 USD month', '1,000 USD'],
    ['3 cents an answer', '3 cents'],
  ])('finds the amount in "%s"', (text, amount) => {
    expect(findMoneyAmounts(text)).toContain(amount);
  });

  it('lists each amount once, in order', () => {
    expect(findMoneyAmounts('alerts at $5 and $8, then $5 again')).toEqual(['$5', '$8']);
  });

  it.each([
    'daily and monthly spending limits',
    'a few cents over the daily limit',
    'a fraction of a cent',
    '40 eval cases, 1,024 output tokens and a 15-second timeout',
    'a $ sign alone',
  ])('finds nothing in "%s"', (text) => {
    expect(findMoneyAmounts(text)).toEqual([]);
  });
});
