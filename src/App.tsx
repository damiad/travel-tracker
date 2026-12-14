import { useMemo, useState } from 'react';
import {
  Compass,
  Download,
  Globe2,
  Home,
  MapPin,
  Route,
  Search,
  Sparkles,
  Trash2,
  Calendar,
  Camera,
  Plane,
} from 'lucide-react';
import { DropZone } from './components/DropZone';
import { WorldMap } from './components/WorldMap';
import { extractPhotoPoints } from './lib/exif';
import { buildTravelData, getCountryFlag } from './lib/geo';
import { generateSamplePoints } from './lib/sampleData';
import { clearSavedPoints, loadSavedPoints, savePoints } from './lib/storage';
import type { PhotoPoint, ProcessingProgress } from './types';

type Tab = 'journey' | 'cities' | 'countries';

const POP_OPTIONS = [
  { label: '100k+ cities', value: 100_000 },
  { label: '250k+ major', value: 250_000 },
  { label: '500k+ big cities', value: 500_000 },
  { label: '1M+ metros', value: 1_000_000 },
];

function formatDateRange(startMs: number, endMs: number): string {
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' };
  const s = new Date(startMs).toLocaleDateString('en-US', opts);
  const e = new Date(endMs).toLocaleDateString('en-US', opts);
  return s === e ? s : `${s} – ${e}`;
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const initial = useMemo(() => {
    const saved = loadSavedPoints();
    if (saved && saved.points.length > 0) return saved;
    return { points: generateSamplePoints(), isSample: true };
  }, []);

  const [points, setPoints] = useState<PhotoPoint[]>(initial.points);
  const [isSample, setIsSample] = useState<boolean>(initial.isSample);
  const [minPopulation, setMinPopulation] = useState<number>(250_000);
  const [homeCityKey, setHomeCityKey] = useState<string>('');
  const [yearFilter, setYearFilter] = useState<string>('all');
  const [activeTab, setActiveTab] = useState<Tab>('journey');
  const [selectedCityKey, setSelectedCityKey] = useState<string | null>(null);
  const [showRoute, setShowRoute] = useState<boolean>(true);
  const [citySearch, setCitySearch] = useState<string>('');
  const [importNote, setImportNote] = useState<string | null>(null);
  const [progress, setProgress] = useState<ProcessingProgress>({
    total: 0,
    processed: 0,
    withGps: 0,
    skipped: 0,
    isProcessing: false,
  });

  const travel = useMemo(
    () =>
      buildTravelData(points, {
        minPopulation,
        homeCityKey: homeCityKey || null,
        yearFilter,
      }),
    [points, minPopulation, homeCityKey, yearFilter],
  );

  const handleFilesSelected = async (files: File[]) => {
    setImportNote(null);
    const { points: extracted, skipped } = await extractPhotoPoints(files, setProgress);
    if (extracted.length === 0) {
      setImportNote(
        `Scanned ${files.length} files, but none had GPS coordinates in their EXIF metadata.`,
      );
      return;
    }

    setPoints((prev) => {
      const base = isSample ? [] : prev;
      const seen = new Set(base.map((p) => p.id));
      const merged = [...base];
      for (const p of extracted) {
        if (!seen.has(p.id)) {
          seen.add(p.id);
          merged.push(p);
        }
      }
      savePoints(merged, false);
      return merged;
    });
    setIsSample(false);
    setSelectedCityKey(null);
    setImportNote(
      `Added ${extracted.length} geotagged photo${extracted.length === 1 ? '' : 's'}${
        skipped > 0 ? ` (${skipped} without GPS skipped)` : ''
      }.`,
    );
  };

  const handleLoadSample = () => {
    const sample = generateSamplePoints();
    setPoints(sample);
    setIsSample(true);
    setHomeCityKey('');
    setYearFilter('all');
    setSelectedCityKey(null);
    setImportNote(null);
    savePoints(sample, true);
  };

  const handleClear = () => {
    setPoints([]);
    setIsSample(false);
    setHomeCityKey('');
    setYearFilter('all');
    setSelectedCityKey(null);
    setImportNote(null);
    clearSavedPoints();
  };

  const handleExportMarkdown = () => {
    const lines: string[] = [
      '# My Travel Cities',
      '',
      `- **Countries:** ${travel.countries.length}`,
      `- **Cities:** ${travel.cities.length}`,
      `- **Visits:** ${travel.visits.length}`,
      `- **Distance:** ${travel.totalDistanceKm.toLocaleString()} km`,
      '',
      '## Cities Visited',
      '',
      ...travel.cities.map(
        (c) =>
          `- **${c.cityName}, ${c.countryName}** — ${c.visitCount} ${
            c.visitCount === 1 ? 'visit' : 'visits'
          } (${c.totalDays}d, ${c.photoCount} photos)`,
      ),
      '',
      '## Journey Timeline',
      '',
      ...travel.visits
        .slice()
        .reverse()
        .map(
          (v) =>
            `- **${formatDateRange(v.startDate, v.endDate)}** — ${v.cityName}, ${v.countryName} (${v.days}d, ${v.photoCount} photos)`,
        ),
    ];
    downloadTextFile('travel-cities.md', lines.join('\n'), 'text/markdown;charset=utf-8');
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      stats: {
        countries: travel.countries.length,
        cities: travel.cities.length,
        visits: travel.visits.length,
        totalDistanceKm: travel.totalDistanceKm,
      },
      cities: travel.cities,
      visits: travel.visits,
    };
    downloadTextFile(
      'travel-journey.json',
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8',
    );
  };

  const filteredCities = useMemo(() => {
    const q = citySearch.trim().toLowerCase();
    if (!q) return travel.cities;
    return travel.cities.filter(
      (c) =>
        c.cityName.toLowerCase().includes(q) || c.countryName.toLowerCase().includes(q),
    );
  }, [travel.cities, citySearch]);

  const visitsByYear = useMemo(() => {
    const groups = new Map<string, typeof travel.visits>();
    for (const v of travel.visits.slice().reverse()) {
      const y = String(new Date(v.startDate).getFullYear());
      const arr = groups.get(y);
      if (arr) arr.push(v);
      else groups.set(y, [v]);
    }
    return Array.from(groups.entries());
  }, [travel.visits]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 space-y-6">
        {/* Header */}
        <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30">
              <Compass className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight text-white">Travel Tracker</h1>
                {isSample && (
                  <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">
                    Sample Journey
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                Automatic city &amp; journey tracker from your photo library
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isSample && (
              <button
                type="button"
                onClick={handleLoadSample}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-white cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                Load Sample
              </button>
            )}
            <button
              type="button"
              disabled={travel.cities.length === 0}
              onClick={handleExportMarkdown}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-sky-400" />
              Export List (.md)
            </button>
            <button
              type="button"
              disabled={travel.cities.length === 0}
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-slate-400" />
              JSON
            </button>
            {points.length > 0 && (
              <button
                type="button"
                onClick={handleClear}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-rose-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            )}
          </div>
        </header>

        {/* Dropzone */}
        <DropZone onFilesSelected={handleFilesSelected} progress={progress} />

        {importNote && (
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-200">
            {importNote}
          </div>
        )}

        {/* KPI Cards */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <Globe2 className="h-3.5 w-3.5 text-sky-400" />
              Countries
            </div>
            <div className="mt-1.5 text-2xl font-bold text-white">
              {travel.countries.length}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <MapPin className="h-3.5 w-3.5 text-emerald-400" />
              Major Cities
            </div>
            <div className="mt-1.5 text-2xl font-bold text-white">{travel.cities.length}</div>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <Calendar className="h-3.5 w-3.5 text-violet-400" />
              Visits
            </div>
            <div className="mt-1.5 text-2xl font-bold text-white">{travel.visits.length}</div>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <Plane className="h-3.5 w-3.5 text-amber-400" />
              Distance
            </div>
            <div className="mt-1.5 text-2xl font-bold text-white">
              {travel.totalDistanceKm.toLocaleString()}
              <span className="ml-1 text-xs font-normal text-slate-400">km</span>
            </div>
          </div>

          <div className="col-span-2 sm:col-span-1 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <Camera className="h-3.5 w-3.5 text-pink-400" />
              Photos Mapped
            </div>
            <div className="mt-1.5 text-2xl font-bold text-white">
              {points.length.toLocaleString()}
            </div>
          </div>
        </section>

        {/* World Map */}
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-200">World Map</h2>
            <button
              type="button"
              onClick={() => setShowRoute((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                showRoute
                  ? 'border-sky-500/40 bg-sky-500/15 text-sky-300'
                  : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Route className="h-3.5 w-3.5" />
              {showRoute ? 'Journey Path On' : 'Journey Path Off'}
            </button>
          </div>
          <WorldMap
            cities={travel.cities}
            visits={travel.visits}
            selectedCityKey={selectedCityKey}
            onSelectCity={setSelectedCityKey}
            showRoute={showRoute}
          />
        </section>

        {/* Filters & Tabs */}
        <section className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            {/* Tabs */}
            <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900 p-1">
              {(
                [
                  { id: 'journey', label: `Journey (${travel.visits.length})` },
                  { id: 'cities', label: `Cities (${travel.cities.length})` },
                  { id: 'countries', label: `Countries (${travel.countries.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    activeTab === tab.id
                      ? 'bg-sky-500 text-slate-950 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300">
                <span className="text-slate-500">Snap to:</span>
                <select
                  value={minPopulation}
                  onChange={(e) => setMinPopulation(Number(e.target.value))}
                  className="bg-transparent font-medium text-slate-100 focus:outline-none cursor-pointer"
                >
                  {POP_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value} className="bg-slate-900">
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300">
                <Home className="h-3.5 w-3.5 text-slate-500" />
                <select
                  value={homeCityKey}
                  onChange={(e) => setHomeCityKey(e.target.value)}
                  className="bg-transparent font-medium text-slate-100 focus:outline-none cursor-pointer max-w-[150px]"
                >
                  <option value="" className="bg-slate-900">
                    Include all cities
                  </option>
                  {travel.allCityOptions.map((opt) => (
                    <option key={opt.key} value={opt.key} className="bg-slate-900">
                      Hide {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              {travel.years.length > 1 && (
                <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300">
                  <select
                    value={yearFilter}
                    onChange={(e) => setYearFilter(e.target.value)}
                    className="bg-transparent font-medium text-slate-100 focus:outline-none cursor-pointer"
                  >
                    <option value="all" className="bg-slate-900">
                      All years
                    </option>
                    {travel.years.map((y) => (
                      <option key={y} value={y} className="bg-slate-900">
                        {y}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>

          {/* Tab Content: Journey */}
          {activeTab === 'journey' && (
            <div className="space-y-6">
              {visitsByYear.length === 0 ? (
                <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-8 text-center text-sm text-slate-400">
                  No trips yet. Select photos above or load the sample journey.
                </div>
              ) : (
                visitsByYear.map(([year, yearVisits]) => (
                  <div key={year} className="space-y-2.5">
                    <div className="flex items-center gap-2">
                      <span className="rounded-lg bg-slate-800 px-2.5 py-0.5 text-xs font-bold text-slate-200">
                        {year}
                      </span>
                      <span className="text-xs text-slate-500">
                        {yearVisits.length} {yearVisits.length === 1 ? 'stop' : 'stops'}
                      </span>
                    </div>
                    <div className="space-y-2">
                      {yearVisits.map((visit) => {
                        const isSelected = selectedCityKey === visit.cityKey;
                        return (
                          <button
                            key={visit.id}
                            type="button"
                            onClick={() => setSelectedCityKey(visit.cityKey)}
                            className={`flex w-full items-center justify-between gap-4 rounded-xl border p-3.5 text-left transition cursor-pointer ${
                              isSelected
                                ? 'border-amber-500/50 bg-amber-500/10'
                                : 'border-slate-800 bg-slate-900/60 hover:border-slate-700 hover:bg-slate-900'
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="text-xl shrink-0">
                                {getCountryFlag(visit.countryCode)}
                              </span>
                              <div className="min-w-0">
                                <div className="truncate text-sm font-semibold text-white">
                                  {visit.cityName}
                                  <span className="ml-1.5 font-normal text-slate-400">
                                    {visit.countryName}
                                  </span>
                                </div>
                                <div className="text-xs text-slate-400">
                                  {formatDateRange(visit.startDate, visit.endDate)}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-3 shrink-0 text-xs text-slate-400">
                              <span className="rounded-lg bg-slate-800/80 px-2 py-1 font-medium text-slate-200">
                                {visit.days}d
                              </span>
                              <span className="hidden sm:inline">
                                {visit.photoCount} photos
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Tab Content: Cities */}
          {activeTab === 'cities' && (
            <div className="space-y-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={citySearch}
                  onChange={(e) => setCitySearch(e.target.value)}
                  placeholder="Filter cities or countries…"
                  className="w-full rounded-xl border border-slate-800 bg-slate-900 py-2 pl-10 pr-4 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none"
                />
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {filteredCities.map((city) => {
                  const isSelected = selectedCityKey === city.cityKey;
                  return (
                    <button
                      key={city.cityKey}
                      type="button"
                      onClick={() => setSelectedCityKey(city.cityKey)}
                      className={`flex flex-col justify-between rounded-xl border p-4 text-left transition cursor-pointer ${
                        isSelected
                          ? 'border-amber-500/50 bg-amber-500/10'
                          : 'border-slate-800 bg-slate-900/60 hover:border-slate-700 hover:bg-slate-900'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-white">
                            {getCountryFlag(city.countryCode)} {city.cityName}
                          </div>
                          <div className="text-xs text-slate-400">{city.countryName}</div>
                        </div>
                        <span className="rounded-lg bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300">
                          {city.visitCount} {city.visitCount === 1 ? 'visit' : 'visits'}
                        </span>
                      </div>
                      <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
                        <span>
                          {city.totalDays}d · {city.photoCount} photos
                        </span>
                        <span>{new Date(city.lastVisit).getFullYear()}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tab Content: Countries */}
          {activeTab === 'countries' && (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {travel.countries.map((country) => (
                <div
                  key={country.countryCode}
                  className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-semibold text-white">
                      {getCountryFlag(country.countryCode)} {country.countryName}
                    </div>
                    <span className="text-xs text-slate-400">
                      {country.cityCount} {country.cityCount === 1 ? 'city' : 'cities'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400">
                    {country.cities.join(' · ')}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {country.visitCount} {country.visitCount === 1 ? 'visit' : 'visits'} ·{' '}
                    {country.photoCount} photos
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
