import { useState } from 'react';
import { useTranslation } from 'react-i18next';

/*
 * One-series bar chart (MW_006 §7). Rules: a single hue (blue-600, ≥ 3:1 on white), thin bars
 * with 4 px rounded ends on a baseline, a 2 px gap between bars, a recessive grid, a value label
 * only on the largest bar, a hover / focus tooltip per bar, and a table view under every chart
 * (identity never relies on colour). Several series = several small charts, never one palette.
 */

export type BarDatum = { label: string; value: number; display?: string };

export function BarChart({
  data,
  title,
  orientation = 'vertical',
  valueLabel,
  format = (n) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(n),
}: {
  data: BarDatum[];
  title: string;
  orientation?: 'vertical' | 'horizontal';
  valueLabel: string;
  format?: (n: number) => string;
}) {
  const { t } = useTranslation();
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(0, ...data.map((d) => d.value));
  const peak = data.findIndex((d) => d.value === max && max > 0);
  const shown = (d: BarDatum) => d.display ?? format(d.value);

  if (data.length === 0 || max === 0) {
    return (
      <p className="py-6 text-center text-small text-muted">{t('companyPortal.reports.noData')}</p>
    );
  }

  return (
    <figure className="flex flex-col gap-3">
      {orientation === 'horizontal' ? (
        <ul className="flex flex-col gap-2" aria-hidden="true">
          {data.map((d, i) => (
            <li
              key={d.label}
              className="grid grid-cols-[minmax(6rem,10rem)_1fr_auto] items-center gap-3 text-small"
            >
              <span className="truncate text-body">{d.label}</span>
              <span className="h-3 overflow-hidden rounded-full bg-slate-50">
                <span
                  className="block h-full rounded-e-sm bg-blue-600"
                  style={{ width: `${(d.value / max) * 100}%` }}
                />
              </span>
              <span className={i === peak ? 'font-semibold text-heading' : 'text-muted'}>
                {shown(d)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div className="relative" aria-hidden="true">
          <svg
            viewBox={`0 0 ${data.length * 40} 160`}
            className="h-48 w-full"
            preserveAspectRatio="none"
          >
            {[0.25, 0.5, 0.75, 1].map((f) => (
              <line
                key={f}
                x1={0}
                x2={data.length * 40}
                y1={150 - f * 140}
                y2={150 - f * 140}
                className="stroke-slate-200"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {data.map((d, i) => {
              const h = (d.value / max) * 140;
              return (
                <g
                  key={d.label}
                  onMouseEnter={() => setActive(i)}
                  onMouseLeave={() => setActive(null)}
                >
                  {/* hit target larger than the bar */}
                  <rect x={i * 40} y={0} width={40} height={160} fill="transparent" />
                  <rect
                    x={i * 40 + 10}
                    y={150 - h}
                    width={20}
                    height={Math.max(h, 0)}
                    rx={4}
                    className={active === i ? 'fill-blue-800' : 'fill-blue-600'}
                  />
                </g>
              );
            })}
            <line
              x1={0}
              x2={data.length * 40}
              y1={150}
              y2={150}
              className="stroke-slate-200"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          {active !== null && (
            <div
              className="pointer-events-none absolute top-0 rounded-sm bg-navy-900 px-2 py-1 text-caption text-white shadow-md"
              style={{
                insetInlineStart: `${((active + 0.5) / data.length) * 100}%`,
                transform: 'translateX(-50%)',
              }}
            >
              {data[active]!.label}: {shown(data[active]!)}
            </div>
          )}
          <div
            className="mt-1 grid text-center text-caption text-muted"
            style={{ gridTemplateColumns: `repeat(${data.length}, minmax(0, 1fr))` }}
          >
            {data.map((d, i) => (
              <span key={d.label} className="truncate" dir="ltr">
                {d.label}
                {i === peak && <span className="block font-semibold text-heading">{shown(d)}</span>}
              </span>
            ))}
          </div>
        </div>
      )}
      <details className="text-small">
        <summary className="cursor-pointer font-semibold text-link">
          {t('companyPortal.reports.showTable')}
        </summary>
        <table className="mt-2 w-full">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr className="text-muted">
              <th scope="col" className="p-1 text-start font-semibold">
                {t('companyPortal.reports.label')}
              </th>
              <th scope="col" className="p-1 text-end font-semibold">
                {valueLabel}
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.label} className="border-t border-slate-200">
                <th scope="row" className="p-1 text-start font-normal" dir="auto">
                  {d.label}
                </th>
                <td className="p-1 text-end">{shown(d)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
