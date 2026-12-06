import { useTranslation } from 'react-i18next';
import { formatMoney, type Money, type OfferTotal } from '@mirhalgo/shared';

/*
 * Numbers in the company portal follow the spec's money format (B5): Western digits in both
 * languages ("1,000"), so KPIs, counts and totals read the same way. Amounts are integer minor
 * units formatted by the shared money utility (MW_006 §12.1).
 */

const plain = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

/** "1,234" / "12.5": a count or a measure, Western digits (null → "—"). */
export const formatNumber = (value: number | null) => (value === null ? '—' : plain.format(value));

/** One amount in minor units: "1,250.50 دولار" (Western digits, the currency's name). */
export function useCompanyMoney() {
  const { t } = useTranslation();
  return (money: Money) =>
    formatMoney(money, 'en', { style: 'code', currencyLabel: t(`money.${money.currency}`) });
}

/** "1,000 دولار + 38,000 جنيه" / "5,200 جنيه" (spec B5). */
export function useOfferTotal() {
  const money = useCompanyMoney();
  return (total: OfferTotal) =>
    [
      total.foreign && money(total.foreign),
      total.egpMinor !== undefined && money({ amountMinor: total.egpMinor, currency: 'EGP' }),
    ]
      .filter(Boolean)
      .join(' + ');
}
