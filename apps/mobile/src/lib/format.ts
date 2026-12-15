import type { Money } from '@businessplus/shared-types';

/** Same format as the website, e.g. "AED 150.00". */
export function formatMoney(money: Money): string {
  const major = money.amountMinor / 100;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: money.currency,
      currencyDisplay: 'code',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(major);
  } catch {
    return `${money.currency} ${major.toFixed(2)}`;
  }
}
