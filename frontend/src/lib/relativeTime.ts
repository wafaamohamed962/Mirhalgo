import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

/*
 * "منذ 5 دقائق" / "5 minutes ago" (MW_005 spec §4.5). Intl.RelativeTimeFormat handles the
 * Arabic grammar (one, two, 3–10, 11+); Western digits like the rest of the company portal.
 */

const STEPS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['second', 60],
  ['minute', 60],
  ['hour', 24],
  ['day', 30],
  ['month', 12],
  ['year', Infinity],
];

export function relativeTime(iso: string, locale: string, now = Date.now()): string {
  const format = new Intl.RelativeTimeFormat(locale === 'ar' ? 'ar-u-nu-latn' : 'en', {
    numeric: 'auto',
  });
  let value = (new Date(iso).getTime() - now) / 1000;
  for (const [unit, size] of STEPS) {
    if (Math.abs(value) < size) {
      // under a minute reads "now"
      return unit === 'second'
        ? format.format(0, 'second')
        : format.format(Math.round(value), unit);
    }
    value /= size;
  }
  return format.format(Math.round(value), 'year');
}

/** The current time, refreshed every `intervalMs`, so relative times stay true on screen. */
export function useNow(intervalMs = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function useRelativeTime() {
  const { i18n } = useTranslation();
  const now = useNow();
  return (iso: string) => relativeTime(iso, i18n.language, now);
}
