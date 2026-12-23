import { useMemo, useState } from 'react';
import { getCountryFlag } from '../lib/geo';
import type { CountrySummary } from '../types';

const PALETTE = [
  '#38bdf8', // sky
  '#34d399', // emerald
  '#a78bfa', // violet
  '#fbbf24', // amber
  '#f472b6', // pink
  '#2dd4bf', // teal
  '#fb923c', // orange
  '#60a5fa', // blue
  '#a3e635', // lime
  '#e879f9', // fuchsia
];

const OTHER_COLOR = '#475569';
const MAX_SLICES = 10;

interface Slice {
  key: string;
  label: string;
  flag: string;
  days: number;
  pct: number;
  color: string;
  startAngle: number;
  endAngle: number;
}

function polar(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function arcPath(
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number,
  startDeg: number,
  endDeg: number,
): string {
  const sweep = endDeg - startDeg;
  if (sweep >= 359.99) {
    // Full circle donut using two 180-degree arcs
    const p1 = polar(cx, cy, rOuter, 0);
    const p2 = polar(cx, cy, rOuter, 180);
    const i1 = polar(cx, cy, rInner, 0);
    const i2 = polar(cx, cy, rInner, 180);
    return [
      `M ${p1.x} ${p1.y}`,
      `A ${rOuter} ${rOuter} 0 1 1 ${p2.x} ${p2.y}`,
      `A ${rOuter} ${rOuter} 0 1 1 ${p1.x} ${p1.y}`,
      `M ${i1.x} ${i1.y}`,
      `A ${rInner} ${rInner} 0 1 0 ${i2.x} ${i2.y}`,
      `A ${rInner} ${rInner} 0 1 0 ${i1.x} ${i1.y}`,
      'Z',
    ].join(' ');
  }
  const large = sweep > 180 ? 1 : 0;
  const oStart = polar(cx, cy, rOuter, startDeg);
  const oEnd = polar(cx, cy, rOuter, endDeg);
  const iEnd = polar(cx, cy, rInner, endDeg);
  const iStart = polar(cx, cy, rInner, startDeg);
  return [
    `M ${oStart.x} ${oStart.y}`,
    `A ${rOuter} ${rOuter} 0 ${large} 1 ${oEnd.x} ${oEnd.y}`,
    `L ${iEnd.x} ${iEnd.y}`,
    `A ${rInner} ${rInner} 0 ${large} 0 ${iStart.x} ${iStart.y}`,
    'Z',
  ].join(' ');
}

export function CountriesView({ countries }: { countries: CountrySummary[] }) {
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const ranked = useMemo(
    () => [...countries].sort((a, b) => b.totalDays - a.totalDays || b.visitCount - a.visitCount),
    [countries],
  );

  const totalDays = useMemo(
    () => ranked.reduce((sum, c) => sum + c.totalDays, 0),
    [ranked],
  );

  const slices: Slice[] = useMemo(() => {
    if (totalDays <= 0) return [];
    const top = ranked.slice(0, MAX_SLICES);
    const rest = ranked.slice(MAX_SLICES);
    const restDays = rest.reduce((s, c) => s + c.totalDays, 0);

    const raw = top.map((c, idx) => ({
      key: c.countryCode || c.countryName,
      label: c.countryName,
      flag: getCountryFlag(c.countryCode),
      days: c.totalDays,
      color: PALETTE[idx % PALETTE.length],
    }));

    if (restDays > 0) {
      raw.push({
        key: '__other__',
        label: `Other (${rest.length})`,
        flag: '🌍',
        days: restDays,
        color: OTHER_COLOR,
      });
    }

    let cursor = 0;
    return raw.map((item) => {
      const pct = (item.days / totalDays) * 100;
      const deg = (item.days / totalDays) * 360;
      const startAngle = cursor;
      const endAngle = cursor + deg;
      cursor = endAngle;
      return { ...item, pct, startAngle, endAngle };
    });
  }, [ranked, totalDays]);

  const colorByKey = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of slices) m.set(s.key, s.color);
    return m;
  }, [slices]);

  const activeSlice = slices.find((s) => s.key === activeKey) ?? null;

  if (ranked.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center text-xs text-slate-400">
        No countries in the selected date range.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Pie chart + Ranking by days */}
      <div className="grid gap-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 lg:grid-cols-[260px_minmax(0,1fr)] lg:items-center">
        <div className="flex flex-col items-center justify-center">
          <div className="relative h-56 w-56">
            <svg viewBox="0 0 220 220" className="h-full w-full">
              {slices.map((s) => {
                const isActive = activeKey === s.key;
                const dimmed = activeKey !== null && !isActive;
                return (
                  <path
                    key={s.key}
                    d={arcPath(110, 110, isActive ? 102 : 96, 58, s.startAngle, s.endAngle)}
                    fill={s.color}
                    opacity={dimmed ? 0.35 : 1}
                    stroke="#020617"
                    strokeWidth={1.5}
                    className="transition-all duration-150 cursor-pointer"
                    onMouseEnter={() => setActiveKey(s.key)}
                    onMouseLeave={() => setActiveKey(null)}
                    onClick={() => setActiveKey((prev) => (prev === s.key ? null : s.key))}
                  />
                );
              })}
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-6">
              {activeSlice ? (
                <>
                  <div className="text-lg leading-none">{activeSlice.flag}</div>
                  <div className="mt-1 truncate max-w-[110px] text-xs font-semibold text-white">
                    {activeSlice.label}
                  </div>
                  <div className="text-sm font-bold text-sky-400">
                    {activeSlice.days} {activeSlice.days === 1 ? 'day' : 'days'}
                  </div>
                  <div className="text-[11px] text-slate-400">{activeSlice.pct.toFixed(1)}%</div>
                </>
              ) : (
                <>
                  <div className="text-2xl font-bold text-white">{totalDays}</div>
                  <div className="text-[11px] text-slate-400">
                    days across {ranked.length} {ranked.length === 1 ? 'country' : 'countries'}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Ranked list ordered by days */}
        <div className="min-w-0 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-200">Country ranking by days</span>
            <span className="text-slate-400">{totalDays} total days</span>
          </div>
          <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
            {ranked.map((c, idx) => {
              const key = c.countryCode || c.countryName;
              const sliceKey = colorByKey.has(key) ? key : '__other__';
              const color = colorByKey.get(key) ?? OTHER_COLOR;
              const pct = totalDays > 0 ? (c.totalDays / totalDays) * 100 : 0;
              const isActive = activeKey === sliceKey;
              return (
                <div
                  key={key}
                  onMouseEnter={() => setActiveKey(sliceKey)}
                  onMouseLeave={() => setActiveKey(null)}
                  onClick={() => setActiveKey((prev) => (prev === sliceKey ? null : sliceKey))}
                  className={`rounded-lg px-2.5 py-1.5 transition cursor-pointer ${
                    isActive ? 'bg-slate-800/90' : 'hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="w-5 text-right font-mono text-[11px] text-slate-500">
                        #{idx + 1}
                      </span>
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: color }}
                      />
                      <span className="shrink-0">{getCountryFlag(c.countryCode)}</span>
                      <span className="truncate font-medium text-white">{c.countryName}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-semibold text-sky-300">
                        {c.totalDays} {c.totalDays === 1 ? 'day' : 'days'}
                      </span>
                      <span className="w-10 text-right text-[11px] text-slate-400">
                        {pct.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                  <div className="mt-1 ml-7 h-1.5 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full transition-all duration-200"
                      style={{ width: `${Math.max(2, pct)}%`, backgroundColor: color }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Country detail cards ordered by days */}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {ranked.map((country, idx) => (
          <div
            key={country.countryCode || country.countryName}
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="truncate text-sm font-semibold text-white">
                <span className="mr-1.5 text-xs font-mono text-slate-500">#{idx + 1}</span>
                {getCountryFlag(country.countryCode)} {country.countryName}
              </div>
              <span className="shrink-0 rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-xs font-semibold text-sky-300">
                {country.totalDays} {country.totalDays === 1 ? 'day' : 'days'}
              </span>
            </div>
            <div className="text-xs text-slate-400">{country.cities.join(' · ')}</div>
            <div className="text-[11px] text-slate-500">
              {country.cityCount} {country.cityCount === 1 ? 'city' : 'cities'} ·{' '}
              {country.visitCount} {country.visitCount === 1 ? 'visit' : 'visits'}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
