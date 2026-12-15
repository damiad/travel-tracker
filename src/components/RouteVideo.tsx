import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pencil, Play, Plus, Square, Trash2, Video, X } from 'lucide-react';
import { getCountryFlag, getCountryName, searchCities } from '../lib/geo';
import {
  buildTimeline,
  defaultTransportMode,
  drawFrame,
  TRANSPORT_MODES,
  type RouteStop,
  type TransportMode,
} from '../lib/routeVideo';
import type { CityVisit } from '../types';

type Aspect = 'vertical' | 'landscape';

const SIZES: Record<Aspect, { width: number; height: number }> = {
  vertical: { width: 1080, height: 1920 },
  landscape: { width: 1920, height: 1080 },
};

const SPEED_PRESETS = [
  { label: 'Turbo', value: 0.4 },
  { label: 'Fast', value: 0.9 },
  { label: 'Normal', value: 1.6 },
  { label: 'Slow', value: 2.5 },
  { label: 'Cinematic', value: 4 },
];

const RECORD_BITRATE = 6_000_000;

function pickRecorderMime(): string | null {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return null;
  }
  const candidates = [
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  return candidates.find((c) => MediaRecorder.isTypeSupported(c)) ?? null;
}

function formatRange(startMs: number, endMs: number): string {
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' };
  const s = new Date(startMs).toLocaleDateString('en-US', opts);
  const e = new Date(endMs).toLocaleDateString('en-US', opts);
  return s === e ? s : `${s} – ${e}`;
}

interface CustomStop {
  id: string;
  afterId: string | null;
  name: string;
  countryCode: string;
  countryName: string;
  lat: number;
  lon: number;
  startDate: number;
  endDate: number;
}

export function RouteVideo({ visits }: { visits: CityVisit[] }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const downloadUrlRef = useRef<string | null>(null);

  const [aspect, setAspect] = useState<Aspect>('vertical');
  const [legSeconds, setLegSeconds] = useState(1.6);
  const [showDates, setShowDates] = useState(true);
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set());
  const [modes, setModes] = useState<Record<string, TransportMode>>({});
  const [overrides, setOverrides] = useState<
    Record<string, { name: string; countryCode: string; countryName: string; lat: number; lon: number }>
  >({});
  const [addedStops, setAddedStops] = useState<CustomStop[]>([]);
  const [addingAfterId, setAddingAfterId] = useState<string | 'END' | null>(null);
  const [addQuery, setAddQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [cityQuery, setCityQuery] = useState('');
  const [status, setStatus] = useState<'idle' | 'playing' | 'recording'>('idle');
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [downloadName, setDownloadName] = useState('travel-route.webm');
  const [note, setNote] = useState<string | null>(null);

  const cityMatches = useMemo(() => (editingId ? searchCities(cityQuery, 6) : []), [editingId, cityQuery]);
  const addMatches = useMemo(
    () => (addingAfterId !== null ? searchCities(addQuery, 6) : []),
    [addingAfterId, addQuery],
  );

  const allItems = useMemo(() => {
    const out: {
      id: string;
      cityName: string;
      countryCode: string;
      countryName: string;
      lat: number;
      lon: number;
      startDate: number;
      endDate: number;
      isCustom: boolean;
    }[] = [];
    for (const v of visits) {
      out.push({
        id: v.id,
        cityName: v.cityName,
        countryCode: v.countryCode,
        countryName: v.countryName,
        lat: v.lat,
        lon: v.lon,
        startDate: v.startDate,
        endDate: v.endDate,
        isCustom: false,
      });
      for (const extra of addedStops) {
        if (extra.afterId === v.id) {
          out.push({
            id: extra.id,
            cityName: extra.name,
            countryCode: extra.countryCode,
            countryName: extra.countryName,
            lat: extra.lat,
            lon: extra.lon,
            startDate: extra.startDate,
            endDate: extra.endDate,
            isCustom: true,
          });
        }
      }
    }
    for (const extra of addedStops) {
      if (extra.afterId === null) {
        out.push({
          id: extra.id,
          cityName: extra.name,
          countryCode: extra.countryCode,
          countryName: extra.countryName,
          lat: extra.lat,
          lon: extra.lon,
          startDate: extra.startDate,
          endDate: extra.endDate,
          isCustom: true,
        });
      }
    }
    return out;
  }, [visits, addedStops]);

  const stops: RouteStop[] = useMemo(
    () =>
      allItems
        .filter((v) => {
          if (excluded.has(v.id)) return false;
          const ov = overrides[v.id];
          const lat = ov ? ov.lat : v.lat;
          const lon = ov ? ov.lon : v.lon;
          return lat !== 0 || lon !== 0;
        })
        .map((v) => {
          const ov = overrides[v.id];
          return {
            id: v.id,
            name: ov ? ov.name : v.cityName,
            countryCode: ov ? ov.countryCode : v.countryCode,
            countryName: ov ? ov.countryName : v.countryName,
            lat: ov ? ov.lat : v.lat,
            lon: ov ? ov.lon : v.lon,
            startDate: v.startDate,
            endDate: v.endDate,
          };
        }),
    [allItems, excluded, overrides],
  );

  const size = SIZES[aspect];
  const timeline = useMemo(
    () =>
      buildTimeline(stops, modes, {
        width: size.width,
        height: size.height,
        legMs: legSeconds * 1000,
        showDates,
      }),
    [stops, modes, size.width, size.height, legSeconds, showDates],
  );

  useEffect(() => {
    if (status !== 'idle') return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.width = timeline.width;
    canvas.height = timeline.height;
    drawFrame(ctx, timeline, 0);
  }, [timeline, status]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      if (downloadUrlRef.current) URL.revokeObjectURL(downloadUrlRef.current);
    };
  }, []);

  const setDownload = (url: string | null) => {
    if (downloadUrlRef.current) URL.revokeObjectURL(downloadUrlRef.current);
    downloadUrlRef.current = url;
    setDownloadUrl(url);
  };

  const endPlayback = () => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    } else {
      setStatus('idle');
    }
  };

  const start = (record: boolean) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || stops.length === 0) return;

    if (record && (typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined')) {
      setNote('This browser cannot record canvas video. Use screen recording instead.');
      return;
    }

    setNote(null);
    setDownload(null);
    canvas.width = timeline.width;
    canvas.height = timeline.height;

    if (record) {
      const mime = pickRecorderMime();
      const stream = canvas.captureStream(30);
      const recorder = new MediaRecorder(stream, {
        ...(mime ? { mimeType: mime } : {}),
        videoBitsPerSecond: RECORD_BITRATE,
      });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = () => {
        const type = recorder.mimeType || mime || 'video/webm';
        const blob = new Blob(chunks, { type });
        const ext = type.includes('mp4') ? 'mp4' : 'webm';
        setDownloadName(`travel-route.${ext}`);
        setDownload(URL.createObjectURL(blob));
        recorderRef.current = null;
        setStatus('idle');
      };
      recorder.start(250);
      recorderRef.current = recorder;
    }

    setStatus(record ? 'recording' : 'playing');
    const startedAt = performance.now();
    const loop = (now: number) => {
      const more = drawFrame(ctx, timeline, now - startedAt);
      if (more) {
        rafRef.current = requestAnimationFrame(loop);
      } else {
        rafRef.current = null;
        endPlayback();
      }
    };
    rafRef.current = requestAnimationFrame(loop);
  };

  const stop = () => {
    endPlayback();
  };

  const includedStops = stops.length;
  const runSeconds = Math.round(timeline.totalMs / 1000);
  const busy = status !== 'idle';

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-3 sm:p-4 space-y-4 overflow-x-hidden">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
            <Video className="h-4 w-4 text-sky-400" />
            Route video
          </h3>
          <p className="text-xs text-slate-400">
            Tick the stops, then pick how you travelled into each one (auto-picked by distance: car
            &lt;120 km, train &lt;450 km, plane for longer legs). Everything is rendered on your
            device; nothing is uploaded.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-0.5">
            {(['vertical', 'landscape'] as const).map((a) => (
              <button
                key={a}
                type="button"
                disabled={busy}
                onClick={() => setAspect(a)}
                className={`rounded-md px-2.5 py-1 font-medium cursor-pointer disabled:opacity-50 ${
                  aspect === a ? 'bg-sky-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                {a === 'vertical' ? '9:16 Reels' : '16:9 Landscape'}
              </button>
            ))}
          </div>
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-slate-200 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showDates}
              disabled={busy}
              onChange={(e) => setShowDates(e.target.checked)}
              className="h-3.5 w-3.5 accent-sky-500 cursor-pointer"
            />
            Show dates
          </label>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="min-w-0 space-y-3">
          <div
            className="relative mx-auto w-full overflow-hidden rounded-xl border border-slate-800 bg-slate-950"
            style={{ aspectRatio: `${size.width} / ${size.height}`, maxHeight: 560 }}
          >
            <canvas ref={canvasRef} className="absolute inset-0 h-full w-full object-contain" />
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-200">
                Plane speed: <span className="text-sky-400">{legSeconds.toFixed(1)}s</span> / leg
                <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                  (train/boat quicker, car/bus quickest)
                </span>
              </span>
              <span className="text-[11px] text-slate-400">Total ~{runSeconds}s</span>
            </div>
            <input
              type="range"
              min={0.3}
              max={5}
              step={0.1}
              value={legSeconds}
              disabled={busy}
              onChange={(e) => setLegSeconds(Number(e.target.value))}
              aria-label="Seconds per leg"
              className="w-full accent-sky-500 cursor-pointer disabled:opacity-50"
            />
            <div className="flex flex-wrap gap-1.5">
              {SPEED_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  disabled={busy}
                  onClick={() => setLegSeconds(p.value)}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-medium cursor-pointer disabled:opacity-50 ${
                    Math.abs(legSeconds - p.value) < 0.05
                      ? 'bg-sky-500 text-slate-950'
                      : 'border border-slate-800 bg-slate-900 text-slate-300 hover:text-white'
                  }`}
                >
                  {p.label} ({p.value}s)
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {status === 'idle' ? (
              <>
                <button
                  type="button"
                  disabled={includedStops === 0}
                  onClick={() => start(false)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5 text-sky-400" />
                  Preview
                </button>
                <button
                  type="button"
                  disabled={includedStops === 0}
                  onClick={() => start(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-40 cursor-pointer"
                >
                  <Video className="h-3.5 w-3.5" />
                  Record video (~{runSeconds}s)
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={stop}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-rose-400 cursor-pointer"
              >
                <Square className="h-3.5 w-3.5" />
                {status === 'recording' ? 'Stop and save' : 'Stop'}
              </button>
            )}

            {downloadUrl && (
              <a
                href={downloadUrl}
                download={downloadName}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
              >
                <Download className="h-3.5 w-3.5" />
                Download {downloadName.split('.').pop()?.toUpperCase()}
              </a>
            )}
          </div>

          {status === 'recording' && (
            <p className="text-[11px] text-amber-300">
              Keep this tab open and the screen on until the recap finishes. Recording plays in real time.
            </p>
          )}
          {note && <p className="text-[11px] text-rose-400">{note}</p>}
        </div>

        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span>
              {includedStops} of {allItems.length} stops · travel into each stop
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setAddingAfterId((prev) => (prev === 'END' ? null : 'END'));
                  setAddQuery('');
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/25 cursor-pointer disabled:opacity-40"
              >
                <Plus className="h-3 w-3" />
                Add place
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setExcluded(new Set());
                  setModes({});
                  setOverrides({});
                  setAddedStops([]);
                  setAddingAfterId(null);
                  setAddQuery('');
                  setEditingId(null);
                  setCityQuery('');
                }}
                className="text-slate-400 hover:text-white cursor-pointer disabled:opacity-40"
              >
                Reset
              </button>
            </div>
          </div>

          {addingAfterId !== null && (
            <div className="rounded-xl border border-sky-500/40 bg-slate-950/90 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-sky-300">
                  {addingAfterId === 'END'
                    ? 'Add a place at the end of the route'
                    : `Insert a place after ${allItems.find((x) => x.id === addingAfterId)?.cityName ?? 'stop'}`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAddingAfterId(null);
                    setAddQuery('');
                  }}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <input
                type="text"
                value={addQuery}
                autoFocus
                placeholder="Search city to add (e.g. Monaco, Doha, Casablanca)..."
                onChange={(e) => setAddQuery(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              />
              {addMatches.length > 0 && (
                <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-800 bg-slate-900 divide-y divide-slate-800/70">
                  {addMatches.map((c) => (
                    <button
                      key={`add|${c.countryCode}|${c.name}|${c.lat}`}
                      type="button"
                      onClick={() => {
                        const anchor =
                          addingAfterId === 'END'
                            ? allItems[allItems.length - 1]
                            : allItems.find((x) => x.id === addingAfterId);
                        const ts = anchor ? anchor.endDate : Date.now();
                        setAddedStops((prev) => [
                          ...prev,
                          {
                            id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                            afterId: addingAfterId === 'END' ? null : addingAfterId,
                            name: c.name,
                            countryCode: c.countryCode,
                            countryName: getCountryName(c.countryCode),
                            lat: c.lat,
                            lon: c.lon,
                            startDate: ts,
                            endDate: ts,
                          },
                        ]);
                        setAddingAfterId(null);
                        setAddQuery('');
                      }}
                      className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800 cursor-pointer"
                    >
                      <span>{getCountryFlag(c.countryCode)}</span>
                      <span className="font-medium text-white">{c.name}</span>
                      <span className="text-[11px] text-slate-400">
                        {getCountryName(c.countryCode)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="max-h-[520px] space-y-1.5 overflow-y-auto pr-1">
            {allItems.map((v, i) => {
              const included = !excluded.has(v.id);
              const stopIdx = included ? stops.findIndex((s) => s.id === v.id) : -1;
              const isFirst = stopIdx === 0;
              const leg = stopIdx > 0 ? timeline.legs[stopIdx - 1] : null;
              const mode = modes[v.id] ?? (leg ? defaultTransportMode(leg.km) : 'plane');
              const ov = overrides[v.id];
              const displayName = ov ? ov.name : v.cityName;
              const displayCountryCode = ov ? ov.countryCode : v.countryCode;
              const isEditing = editingId === v.id;
              return (
                <div
                  key={v.id}
                  className={`rounded-xl border px-3 py-2 space-y-2 ${
                    included ? 'border-slate-800 bg-slate-900/70' : 'border-slate-800/60 bg-slate-950/50 opacity-60'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={included}
                      disabled={busy}
                      onChange={() =>
                        setExcluded((prev) => {
                          const next = new Set(prev);
                          if (next.has(v.id)) next.delete(v.id);
                          else next.add(v.id);
                          return next;
                        })
                      }
                      className="h-3.5 w-3.5 accent-sky-500 cursor-pointer"
                      aria-label={`Include ${displayName}`}
                    />
                    <span className="text-base shrink-0">{getCountryFlag(displayCountryCode)}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-white">
                          {i + 1}. {displayName}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          title="Replace city"
                          onClick={() => {
                            if (isEditing) {
                              setEditingId(null);
                              setCityQuery('');
                            } else {
                              setEditingId(v.id);
                              setCityQuery(displayName);
                            }
                          }}
                          className="text-slate-400 hover:text-sky-400 cursor-pointer disabled:opacity-40 shrink-0"
                        >
                          {isEditing ? <X className="h-3 w-3" /> : <Pencil className="h-3 w-3" />}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          title="Insert a place after this stop"
                          onClick={() => {
                            setAddingAfterId((prev) => (prev === v.id ? null : v.id));
                            setAddQuery('');
                          }}
                          className="text-slate-400 hover:text-emerald-400 cursor-pointer disabled:opacity-40 shrink-0"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                        {v.isCustom && (
                          <button
                            type="button"
                            disabled={busy}
                            title="Remove added place"
                            onClick={() =>
                              setAddedStops((prev) => prev.filter((x) => x.id !== v.id))
                            }
                            className="text-slate-400 hover:text-rose-400 cursor-pointer disabled:opacity-40 shrink-0"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                      <div className="truncate text-[11px] text-slate-400">
                        {formatRange(v.startDate, v.endDate)}
                      </div>
                    </div>
                    <select
                      value={mode}
                      disabled={!included || isFirst || busy}
                      title={isFirst ? 'First stop has no leg before it' : 'How you travelled to this stop'}
                      onChange={(e) =>
                        setModes((prev) => ({ ...prev, [v.id]: e.target.value as TransportMode }))
                      }
                      className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-[11px] text-slate-100 focus:outline-none cursor-pointer disabled:opacity-40"
                    >
                      {TRANSPORT_MODES.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.icon} {m.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {isEditing && (
                    <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
                      <input
                        type="text"
                        value={cityQuery}
                        autoFocus
                        placeholder="Search city (e.g. Monaco, Hong Kong)..."
                        onChange={(e) => setCityQuery(e.target.value)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                      />
                      {cityMatches.length > 0 && (
                        <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 divide-y divide-slate-800/70">
                          {cityMatches.map((c) => (
                            <button
                              key={`${c.countryCode}|${c.name}|${c.lat}`}
                              type="button"
                              onClick={() => {
                                setOverrides((prev) => ({
                                  ...prev,
                                  [v.id]: {
                                    name: c.name,
                                    countryCode: c.countryCode,
                                    countryName: getCountryName(c.countryCode),
                                    lat: c.lat,
                                    lon: c.lon,
                                  },
                                }));
                                setEditingId(null);
                                setCityQuery('');
                              }}
                              className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800/80 cursor-pointer"
                            >
                              <span>{getCountryFlag(c.countryCode)}</span>
                              <span className="font-medium text-white">{c.name}</span>
                              <span className="text-[11px] text-slate-400">
                                {getCountryName(c.countryCode)}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
