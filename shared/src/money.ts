import { toAsciiDigits } from './schemas/fields.js';

/*
 * MW_006 §12.1: the ONE money utility of the frontend and the backend. Amounts are integer
 * minor units (piasters, cents, halalas, fils) + an ISO 4217 code, never floats and never
 * currency names. Parsing, minor-unit conversion, formatting and totals all live here; no
 * other file does money arithmetic.
 */

/** Every currency an amount may be stored in (offers, orders, invoices, payments). */
export const CURRENCY_CODES = ['EGP', 'USD', 'EUR', 'SAR', 'AED'] as const;
export type CurrencyCode = (typeof CURRENCY_CODES)[number];

export const isCurrencyCode = (value: unknown): value is CurrencyCode =>
  CURRENCY_CODES.includes(value as CurrencyCode);

/** Digits after the decimal point per currency (all five use 2 today). */
export const MINOR_DIGITS: Record<CurrencyCode, number> = {
  EGP: 2,
  USD: 2,
  EUR: 2,
  SAR: 2,
  AED: 2,
};

export type Money = { amountMinor: number; currency: CurrencyCode };

/** The largest amount accepted anywhere (1 billion in major units). */
export const MONEY_MAX_MAJOR = 1_000_000_000;

const scale = (currency: CurrencyCode) => 10 ** MINOR_DIGITS[currency];

/**
 * Text typed by a person ("1,250.5", "١٢٥٠٫٥", " 300 ") → minor units, or null when it is not
 * a positive amount with at most the currency's decimals. String arithmetic only: no float
 * rounding ever reaches a stored value.
 */
export function parseMoneyInput(raw: unknown, currency: CurrencyCode): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? majorToMinor(raw, currency) : null;
  if (typeof raw !== 'string') return null;
  const text = toAsciiDigits(raw.trim())
    .replace(/[٫]/g, '.')
    .replace(/[,٬\s]/g, '');
  const digits = MINOR_DIGITS[currency];
  const match = new RegExp(`^(\\d{1,10})(?:\\.(\\d{0,${digits}}))?$`).exec(text);
  if (!match) return null;
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? '').padEnd(digits, '0') || '0');
  const minor = whole * scale(currency) + fraction;
  return minor > 0 && whole <= MONEY_MAX_MAJOR ? minor : null;
}

/** A major-unit number from JSON or a form (rounded to the currency's decimals) → minor units. */
export function majorToMinor(major: number, currency: CurrencyCode): number | null {
  if (!Number.isFinite(major) || major <= 0 || major > MONEY_MAX_MAJOR) return null;
  return Number.parseInt(major.toFixed(MINOR_DIGITS[currency]).replace('.', ''), 10);
}

/** Minor units → the major-unit number, for display and charts only (never stored). */
export const minorToMajor = (amountMinor: number, currency: CurrencyCode) =>
  amountMinor / scale(currency);

/** Minor units → the text a form input shows when an amount is edited ("1250.5"). */
export function minorToInput(amountMinor: number, currency: CurrencyCode): string {
  const digits = MINOR_DIGITS[currency];
  const whole = Math.trunc(amountMinor / scale(currency));
  const fraction = String(amountMinor % scale(currency))
    .padStart(digits, '0')
    .replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}

export const isMinorAmount = (value: unknown): value is number =>
  Number.isSafeInteger(value) &&
  (value as number) > 0 &&
  (value as number) <= MONEY_MAX_MAJOR * 100;

export type MoneyFormatOptions = {
  /** `code`: "1,250.50 USD" (company portal, Western digits); `locale`: Intl currency style. */
  style?: 'code' | 'locale';
  /** Name of the currency instead of the code (e.g. "دولار"), already translated. */
  currencyLabel?: string;
};

/**
 * Formats an amount. Fractions are shown only when there are any ("1,250" / "1,250.50").
 * `code` always uses Western digits (MW_004 spec B5); `locale` follows the language.
 */
export function formatMoney(
  { amountMinor, currency }: Money,
  locale: string,
  { style = 'locale', currencyLabel }: MoneyFormatOptions = {},
): string {
  const major = minorToMajor(amountMinor, currency);
  const fractionDigits = amountMinor % scale(currency) === 0 ? 0 : MINOR_DIGITS[currency];
  const digits = { minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits };
  if (style === 'code') {
    const number = new Intl.NumberFormat('en-US', digits).format(major);
    return `${number} ${currencyLabel ?? currency}`;
  }
  return new Intl.NumberFormat(locale, { style: 'currency', currency, ...digits }).format(major);
}

/** Totals per currency, in CURRENCY_CODES order. Different currencies are never added up. */
export function sumByCurrency(amounts: readonly Money[]): Money[] {
  const totals = new Map<CurrencyCode, number>();
  for (const { amountMinor, currency } of amounts) {
    totals.set(currency, (totals.get(currency) ?? 0) + amountMinor);
  }
  return CURRENCY_CODES.flatMap((currency) =>
    totals.has(currency) ? [{ amountMinor: totals.get(currency)!, currency }] : [],
  );
}

/** A plain number for CSV cells ("1250.50"), never localized. */
export const minorToDecimalString = (amountMinor: number, currency: CurrencyCode) =>
  (amountMinor / scale(currency)).toFixed(MINOR_DIGITS[currency]);
