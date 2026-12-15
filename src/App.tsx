import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Camera,
  Check,
  Compass,
  Copy,
  Download,
  Globe2,
  Home,
  MapPin,
  Plane,
  Route,
  Search,
  Sparkles,
  Trash2,
  Video,
} from 'lucide-react';
import { DropZone } from './components/DropZone';
import { WorldMap } from './components/WorldMap';
import { extractPhotoPoints, parseImportedText, parseImportHash } from './lib/exif';
import { buildTravelData, getCountryFlag } from './lib/geo';
import { parseGoogleTimelineText, parseGoogleTimelineZip } from './lib/googleTimeline';
import { generateSamplePoints } from './lib/sampleData';
import {
  clearSavedPoints,
  loadSavedPoints,
  loadSavedVisitedMap,
  savePoints,
  saveVisitedMap,
} from './lib/storage';
import {
  buildVisitedMapTravelData,
  parseVisitedMapZip,
  type VisitedMapCity,
} from './lib/visitedMap';
import type { PhotoPoint, ProcessingProgress } from './types';

type Tab = 'all' | 'journey' | 'cities' | 'countries' | 'video';

const RouteVideo = lazy(() =>
  import('./components/RouteVideo').then((m) => ({ default: m.RouteVideo })),
);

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

function isoDateOffsetYears(yearsBack: number): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() - yearsBack);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function todayIso(): string {
  return isoDateOffsetYears(0);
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
  const initialVisitedMap = useMemo(() => loadSavedVisitedMap(), []);
  const initial = useMemo(() => {
    const saved = loadSavedPoints();
    if (saved && saved.points.length > 0) return saved;
    return { points: generateSamplePoints(), isSample: true };
  }, []);

  const [visitedMapCities, setVisitedMapCities] = useState<VisitedMapCity[] | null>(
    initialVisitedMap,
  );
  const [points, setPoints] = useState<PhotoPoint[]>(initial.points);
  const [isSample, setIsSample] = useState<boolean>(
    initialVisitedMap ? false : initial.isSample,
  );
  const [minPopulation, setMinPopulation] = useState<number>(250_000);
  const [homeCityKey, setHomeCityKey] = useState<string>('');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [activeTab, setActiveTab] = useState<Tab>('all');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [selectedCityKey, setSelectedCityKey] = useState<string | null>(null);
  const [showRoute, setShowRoute] = useState<boolean>(true);
  const [citySearch, setCitySearch] = useState<string>('');
  const [importNote, setImportNote] = useState<string | null>(null);
  const [copiedList, setCopiedList] = useState<boolean>(false);
  const [copiedJourney, setCopiedJourney] = useState<boolean>(false);
  const abortRef = useRef<AbortController | null>(null);
  const videoSectionRef = useRef<HTMLDivElement | null>(null);
  const [progress, setProgress] = useState<ProcessingProgress>({
    total: 0,
    processed: 0,
    withGps: 0,
    skipped: 0,
    isProcessing: false,
  });

  const travel = useMemo(() => {
    if (visitedMapCities && visitedMapCities.length > 0) {
      return buildVisitedMapTravelData(visitedMapCities, {
        homeCityKey: homeCityKey || null,
        dateFrom,
        dateTo,
      });
    }
    return buildTravelData(points, {
      minPopulation,
      homeCityKey: homeCityKey || null,
      dateFrom,
      dateTo,
    });
  }, [visitedMapCities, points, minPopulation, homeCityKey, dateFrom, dateTo]);

  const orderedCities = useMemo(() => {
    const list = [...travel.cities];
    list.sort((a, b) =>
      sortOrder === 'asc' ? a.firstVisit - b.firstVisit : b.lastVisit - a.lastVisit,
    );
    return list;
  }, [travel.cities, sortOrder]);

  const mapCities = useMemo(
    () => travel.cities.filter((c) => c.lat !== 0 || c.lon !== 0),
    [travel.cities],
  );
  const mapVisits = useMemo(
    () => travel.visits.filter((v) => v.lat !== 0 || v.lon !== 0),
    [travel.visits],
  );

  const mergeNewPoints = (extracted: PhotoPoint[], note: string, replace = false) => {
    setVisitedMapCities(null);
    setPoints((prev) => {
      const base = replace || isSample ? [] : prev;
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
    setDateFrom('');
    setDateTo('');
    if (replace) setHomeCityKey('');
    setImportNote(note);
  };

  const handleFilesSelected = async (files: File[]) => {
    setImportNote(null);

    // Handle one or more JSON files (Google Maps Timeline or custom JSON exports)
    if (files.length >= 1 && files.every((f) => /\.json$/i.test(f.name))) {
      try {
        const timelinePoints: PhotoPoint[] = [];
        let matchedTimeline = false;

        for (const f of files) {
          const text = await f.text();
          const pts = parseGoogleTimelineText(text);
          if (pts !== null) {
            matchedTimeline = true;
            timelinePoints.push(...pts);
          }
        }

        if (matchedTimeline) {
          if (timelinePoints.length === 0) {
            setImportNote('That Google Maps Timeline file did not contain any location visits.');
            return;
          }
          mergeNewPoints(
            timelinePoints,
            `Loaded ${timelinePoints.length.toLocaleString()} location points from Google Maps Timeline (${
              files.length === 1 ? files[0].name : `${files.length} files`
            }). All repeat visits & chronological order are ready below.`,
            true,
          );
          return;
        }

        if (files.length === 1) {
          const text = await files[0].text();
          handleTextImported(text);
          return;
        }
      } catch (err) {
        setImportNote(
          err instanceof Error ? err.message : 'Could not read that JSON timeline file.',
        );
        return;
      }
    }

    // Handle .zip (either Google Maps Timeline / Takeout ZIP or Visited Map ZIP) or .csv
    if (
      files.length === 1 &&
      (/\.(zip|csv)$/i.test(files[0].name) ||
        files[0].type === 'application/zip' ||
        files[0].type === 'application/x-zip-compressed')
    ) {
      try {
        if (/\.zip$/i.test(files[0].name) || files[0].type.includes('zip')) {
          const timelinePoints = await parseGoogleTimelineZip(files[0]);
          if (timelinePoints && timelinePoints.length > 0) {
            mergeNewPoints(
              timelinePoints,
              `Loaded ${timelinePoints.length.toLocaleString()} location points from Google Timeline archive (${files[0].name}).`,
              true,
            );
            return;
          }
        }

        const parsed = await parseVisitedMapZip(files[0]);
        if (parsed.length === 0) {
          setImportNote('No visited cities found inside that file.');
          return;
        }
        setVisitedMapCities(parsed);
        saveVisitedMap(parsed);
        setIsSample(false);
        setSelectedCityKey(null);
        setDateFrom('');
        setDateTo('');
        setHomeCityKey('');
        setImportNote(
          `Loaded ${parsed.length} visited cities from ${files[0].name}. Adjust the From / To dates below to filter.`,
        );
      } catch (err) {
        setImportNote(
          err instanceof Error ? err.message : 'Could not read that archive.',
        );
      }
      return;
    }

    // Also allow dropping/selecting a single TXT export file
    if (files.length === 1 && /\.txt$/i.test(files[0].name)) {
      const text = await files[0].text();
      handleTextImported(text);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const { points: extracted, skipped, cancelled } = await extractPhotoPoints(
      files,
      setProgress,
      controller.signal,
    );

    if (cancelled && extracted.length === 0) {
      setImportNote('Scan cancelled.');
      return;
    }

    if (extracted.length === 0) {
      setImportNote(
        `Scanned ${files.length} files, but none had GPS coordinates in their EXIF metadata.`,
      );
      return;
    }

    mergeNewPoints(
      extracted,
      `${cancelled ? 'Stopped early — added' : 'Added'} ${extracted.length} geotagged photo${
        extracted.length === 1 ? '' : 's'
      }${skipped > 0 ? ` (${skipped} without GPS skipped)` : ''}.`,
    );
  };

  const handleTextImported = (text: string) => {
    const parsed = parseImportedText(text);
    if (parsed.length === 0) {
      setImportNote(
        'Could not find any coordinates in the pasted data. Expected "lat, lon, date" lines or JSON.',
      );
      return;
    }
    mergeNewPoints(
      parsed,
      `Imported ${parsed.length} geotagged point${parsed.length === 1 ? '' : 's'}.`,
    );
  };

  // Auto-import when opened from the 1-tap iPhone Shortcut (#import=...)
  useEffect(() => {
    const processHash = () => {
      const parsed = parseImportHash(window.location.hash);
      if (!parsed || parsed.length === 0) return;

      setPoints((prev) => {
        const base = isSample ? [] : prev;
        const seen = new Set(base.map((p) => p.id));
        const merged = [...base];
        for (const p of parsed) {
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
      setDateFrom('');
      setDateTo('');
      setImportNote(
        `Synced ${parsed.length} geotagged photo${parsed.length === 1 ? '' : 's'} from your iPhone!`,
      );
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    };

    processHash();
    window.addEventListener('hashchange', processHash);
    return () => window.removeEventListener('hashchange', processHash);
  }, [isSample]);

  const handleCancelProcessing = () => {
    abortRef.current?.abort();
  };

  const handleLoadSample = () => {
    const sample = generateSamplePoints();
    setVisitedMapCities(null);
    setPoints(sample);
    setIsSample(true);
    setHomeCityKey('');
    setDateFrom('');
    setDateTo('');
    setSelectedCityKey(null);
    setImportNote(null);
    savePoints(sample, true);
  };

  const handleClear = () => {
    setVisitedMapCities(null);
    setPoints([]);
    setIsSample(false);
    setHomeCityKey('');
    setDateFrom('');
    setDateTo('');
    setSelectedCityKey(null);
    setImportNote(null);
    clearSavedPoints();
  };

  const handleCopyCitiesList = async () => {
    const text = orderedCities
      .map(
        (c) =>
          `${getCountryFlag(c.countryCode)} ${c.cityName}, ${c.countryName} — ${formatDateRange(
            c.firstVisit,
            c.lastVisit,
          )}`,
      )
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedList(true);
      window.setTimeout(() => setCopiedList(false), 2000);
    } catch {
      // Ignore clipboard write errors
    }
  };

  const handleCopyJourneyOrder = async () => {
    const orderedVisits =
      sortOrder === 'asc' ? travel.visits : travel.visits.slice().reverse();
    const text = orderedVisits
      .map(
        (v, idx) =>
          `${idx + 1}. ${getCountryFlag(v.countryCode)} ${v.cityName}, ${v.countryName} (${formatDateRange(
            v.startDate,
            v.endDate,
          )})`,
      )
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedJourney(true);
      window.setTimeout(() => setCopiedJourney(false), 2000);
    } catch {
      // Ignore clipboard write errors
    }
  };

  const handleExportMarkdown = () => {
    const rangeLabel =
      dateFrom || dateTo
        ? `${dateFrom || travel.minDate} to ${dateTo || travel.maxDate}`
        : 'All time';
    const lines: string[] = [
      '# My Travel Cities',
      '',
      `- **Date range:** ${rangeLabel}`,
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
      dateRange: {
        from: dateFrom || travel.minDate || null,
        to: dateTo || travel.maxDate || null,
      },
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
    if (!q) return orderedCities;
    return orderedCities.filter(
      (c) =>
        c.cityName.toLowerCase().includes(q) || c.countryName.toLowerCase().includes(q),
    );
  }, [orderedCities, citySearch]);

  const visitsByYear = useMemo(() => {
    const groups = new Map<string, typeof travel.visits>();
    const list = sortOrder === 'asc' ? travel.visits : travel.visits.slice().reverse();
    for (const v of list) {
      const y = String(new Date(v.startDate).getFullYear());
      const arr = groups.get(y);
      if (arr) arr.push(v);
      else groups.set(y, [v]);
    }
    return Array.from(groups.entries());
  }, [travel.visits, sortOrder]);

  const isDateFiltered = Boolean(dateFrom || dateTo);

  const applyYearPreset = (year: string) => {
    setDateFrom(`${year}-01-01`);
    setDateTo(`${year}-12-31`);
  };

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
              disabled={travel.visits.length === 0}
              onClick={handleCopyJourneyOrder}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              {copiedJourney ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-emerald-400" />
              )}
              {copiedJourney ? 'Copied!' : 'Copy Journey'}
            </button>
            <button
              type="button"
              disabled={travel.cities.length === 0}
              onClick={handleCopyCitiesList}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              {copiedList ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-sky-400" />
              )}
              {copiedList ? 'Copied!' : 'Copy Cities'}
            </button>
            <button
              type="button"
              disabled={travel.cities.length === 0}
              onClick={handleExportMarkdown}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-sky-400" />
              Export (.md)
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
            {(points.length > 0 || (visitedMapCities && visitedMapCities.length > 0)) && (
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
        <DropZone
          onFilesSelected={handleFilesSelected}
          onTextImported={handleTextImported}
          onCancelProcessing={handleCancelProcessing}
          progress={progress}
        />

        {importNote && (
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-200">
            {importNote}
          </div>
        )}

        {/* Date Range Filter Bar */}
        <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                <Calendar className="h-3.5 w-3.5 text-sky-400" />
                Date Range
              </span>

              <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-300">
                <span className="text-slate-500">From</span>
                <input
                  type="date"
                  value={dateFrom}
                  min={travel.minDate || undefined}
                  max={dateTo || travel.maxDate || undefined}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="bg-transparent text-slate-100 focus:outline-none [color-scheme:dark]"
                />
              </label>

              <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-300">
                <span className="text-slate-500">To</span>
                <input
                  type="date"
                  value={dateTo}
                  min={dateFrom || travel.minDate || undefined}
                  max={travel.maxDate || undefined}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="bg-transparent text-slate-100 focus:outline-none [color-scheme:dark]"
                />
              </label>

              {isDateFiltered && (
                <button
                  type="button"
                  onClick={() => {
                    setDateFrom('');
                    setDateTo('');
                  }}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
                >
                  Reset
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setActiveTab('video');
                  requestAnimationFrame(() => {
                    videoSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  });
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 shadow-sm transition hover:bg-sky-400 cursor-pointer"
              >
                <Video className="h-3.5 w-3.5" />
                Route Video
              </button>
            </div>

            {/* Quick Date Presets */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setDateFrom('');
                  setDateTo('');
                }}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                  !isDateFiltered
                    ? 'bg-sky-500 text-slate-950'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                All time
              </button>
              <button
                type="button"
                onClick={() => {
                  setDateFrom(isoDateOffsetYears(1));
                  setDateTo(todayIso());
                }}
                className="rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-700 cursor-pointer"
              >
                Last 1y
              </button>
              <button
                type="button"
                onClick={() => {
                  setDateFrom(isoDateOffsetYears(3));
                  setDateTo(todayIso());
                }}
                className="rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-700 cursor-pointer"
              >
                Last 3y
              </button>
              {travel.years.map((y) => {
                const active = dateFrom === `${y}-01-01` && dateTo === `${y}-12-31`;
                return (
                  <button
                    key={y}
                    type="button"
                    onClick={() => applyYearPreset(y)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                      active
                        ? 'bg-sky-500 text-slate-950'
                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                    }`}
                  >
                    {y}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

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
              {travel.filteredPhotoCount.toLocaleString()}
              {isDateFiltered && (
                <span className="ml-1.5 text-xs font-normal text-slate-500">
                  / {points.length.toLocaleString()}
                </span>
              )}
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
            cities={mapCities}
            visits={mapVisits}
            selectedCityKey={selectedCityKey}
            onSelectCity={setSelectedCityKey}
            showRoute={showRoute}
          />
        </section>

        {/* Filters & Tabs */}
        <section className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            {/* Tabs */}
            <div className="inline-flex flex-wrap rounded-xl border border-slate-800 bg-slate-900 p-1">
              {(
                [
                  { id: 'all', label: 'All Ready' },
                  { id: 'cities', label: `Cities (${travel.cities.length})` },
                  { id: 'journey', label: `Journey (${travel.visits.length})` },
                  { id: 'countries', label: `Countries (${travel.countries.length})` },
                  { id: 'video', label: 'Route Video' },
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
              <button
                type="button"
                onClick={() => setSortOrder((s) => (s === 'asc' ? 'desc' : 'asc'))}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-700 cursor-pointer"
              >
                Order: {sortOrder === 'asc' ? 'Oldest → Newest' : 'Newest → Oldest'}
              </button>

              {!visitedMapCities && (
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
              )}

              <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300">
                <Home className="h-3.5 w-3.5 text-slate-500" />
                <select
                  value={homeCityKey}
                  onChange={(e) => setHomeCityKey(e.target.value)}
                  className="bg-transparent font-medium text-slate-100 focus:outline-none cursor-pointer max-w-[160px]"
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
            </div>
          </div>

          {/* Tab Content: All Ready (Cities + Journey side-by-side) */}
          {activeTab === 'all' && (
            <div className="grid gap-6 lg:grid-cols-2">
              {/* Ready-to-see Cities List */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">
                    All Cities Visited ({travel.cities.length})
                  </h3>
                  <span className="text-xs text-slate-500">
                    {travel.countries.length} countries
                  </span>
                </div>

                {travel.cities.length === 0 ? (
                  <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-6 text-center text-xs text-slate-400">
                    No cities in this date range.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {orderedCities.map((city) => {
                      const isSelected = selectedCityKey === city.cityKey;
                      return (
                        <button
                          key={city.cityKey}
                          type="button"
                          onClick={() => setSelectedCityKey(city.cityKey)}
                          className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition cursor-pointer ${
                            isSelected
                              ? 'border-amber-500/50 bg-amber-500/10'
                              : 'border-slate-800 bg-slate-900/60 hover:border-slate-700 hover:bg-slate-900'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="text-lg shrink-0">
                              {getCountryFlag(city.countryCode)}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-sm font-semibold text-white">
                                {city.cityName}
                                <span className="ml-1.5 font-normal text-slate-400">
                                  {city.countryName}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-400">
                                {formatDateRange(city.firstVisit, city.lastVisit)}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 text-xs">
                            <span className="rounded-lg bg-sky-500/15 px-2 py-0.5 font-semibold text-sky-300">
                              {city.visitCount}x
                            </span>
                            <span className="text-slate-400">{city.totalDays}d</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Chronological Journey */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">
                    Journey Timeline ({travel.visits.length})
                  </h3>
                  <span className="text-xs text-slate-500">
                    {sortOrder === 'asc' ? 'Oldest first' : 'Newest first'}
                  </span>
                </div>

                {visitsByYear.length === 0 ? (
                  <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-6 text-center text-xs text-slate-400">
                    No trips in this date range.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {visitsByYear.map(([year, yearVisits]) => (
                      <div key={year} className="space-y-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] font-bold text-slate-200">
                            {year}
                          </span>
                          <span className="text-[11px] text-slate-500">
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
                                className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition cursor-pointer ${
                                  isSelected
                                    ? 'border-amber-500/50 bg-amber-500/10'
                                    : 'border-slate-800 bg-slate-900/60 hover:border-slate-700 hover:bg-slate-900'
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <span className="text-lg shrink-0">
                                    {getCountryFlag(visit.countryCode)}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="truncate text-sm font-semibold text-white">
                                      {visit.cityName}
                                      <span className="ml-1.5 font-normal text-slate-400">
                                        {visit.countryName}
                                      </span>
                                    </div>
                                    <div className="text-[11px] text-slate-400">
                                      {formatDateRange(visit.startDate, visit.endDate)}
                                    </div>
                                  </div>
                                </div>
                                <span className="rounded-lg bg-slate-800/80 px-2 py-0.5 text-xs font-medium text-slate-200 shrink-0">
                                  {visit.days}d
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab Content: Journey */}
          {activeTab === 'journey' && (
            <div className="space-y-6">
              {visitsByYear.length === 0 ? (
                <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-8 text-center text-sm text-slate-400">
                  No trips in this date range. Adjust the dates or import photos above.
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

          {/* Tab Content: Route Video */}
          {activeTab === 'video' && (
            <div ref={videoSectionRef} className="scroll-mt-4">
              <Suspense
                fallback={<div className="p-6 text-center text-xs text-slate-400">Loading route video…</div>}
              >
                <RouteVideo visits={travel.visits} />
              </Suspense>
            </div>
          )}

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
