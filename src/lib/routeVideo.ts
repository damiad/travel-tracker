import type { Geometry } from 'geojson';
import { feature, mesh } from 'topojson-client';
import landTopology from 'world-atlas/land-110m.json';
import countriesTopology from 'world-atlas/countries-110m.json';
import { getCountryFlag, haversineKm } from './geo';

type TopoInput = Parameters<typeof feature>[0];
type TopoObject = Exclude<Parameters<typeof feature>[1], string>;
type Coord = [number, number];

const landTopo = landTopology as unknown as TopoInput;
const countriesTopo = countriesTopology as unknown as TopoInput;

function polygonRings(geom: Geometry): Coord[][] {
  if (geom.type === 'Polygon') return geom.coordinates as Coord[][];
  if (geom.type === 'MultiPolygon') return (geom.coordinates as Coord[][][]).flat();
  return [];
}

function normalizeRing(ring: Coord[]): Coord[] {
  if (ring.length < 3) return ring;
  const out: Coord[] = [[ring[0][0], ring[0][1]]];
  for (let i = 1; i < ring.length; i++) {
    let lon = ring[i][0];
    const prev = out[i - 1][0];
    while (lon - prev > 180) lon -= 360;
    while (lon - prev < -180) lon += 360;
    out.push([lon, ring[i][1]]);
  }
  const delta = out[out.length - 1][0] - out[0][0];
  if (Math.abs(delta) > 180) {
    out.push([out[out.length - 1][0], -85], [out[0][0], -85]);
  }
  const avg = out.reduce((s, p) => s + p[0], 0) / out.length;
  const shift = -Math.round(avg / 360) * 360;
  return shift ? out.map(([lon, lat]) => [lon + shift, lat]) : out;
}

const LAND_RINGS = (
  feature(landTopo, (landTopology as unknown as { objects: { land: TopoObject } }).objects.land) as unknown as {
    features: { geometry: Geometry }[];
  }
).features
  .flatMap((f) => polygonRings(f.geometry))
  .map(normalizeRing);

const BORDER_LINES = (
  mesh(
    countriesTopo,
    (countriesTopology as unknown as { objects: { countries: Parameters<typeof mesh>[1] } }).objects
      .countries,
    (a, b) => a !== b,
  ) as unknown as { coordinates: Coord[][] }
).coordinates;

export type TransportMode = 'plane' | 'train' | 'boat' | 'car' | 'road';

export interface ModeStyle {
  id: TransportMode;
  label: string;
  icon: string;
  color: string;
  dashed: boolean;
}

const MODE_DURATION_FACTOR: Record<TransportMode, number> = {
  plane: 1.0,
  train: 0.72,
  boat: 0.72,
  car: 0.5,
  road: 0.5,
};

export function defaultTransportMode(km: number): TransportMode {
  if (km < 120) return 'car';
  if (km < 450) return 'train';
  return 'plane';
}

export const TRANSPORT_MODES: ModeStyle[] = [
  { id: 'plane', label: 'Plane', icon: '✈️', color: '#7dd3fc', dashed: true },
  { id: 'train', label: 'Train', icon: '🚆', color: '#c084fc', dashed: false },
  { id: 'boat', label: 'Boat', icon: '⛴️', color: '#2dd4bf', dashed: false },
  { id: 'car', label: 'Car', icon: '🚗', color: '#fbbf24', dashed: false },
  { id: 'road', label: 'Bus / road', icon: '🚌', color: '#a3e635', dashed: false },
];

export interface RouteStop {
  id: string;
  name: string;
  countryCode: string;
  countryName: string;
  lat: number;
  lon: number;
  startDate: number;
  endDate: number;
}

export interface Camera {
  cx: number;
  cy: number;
  ppd: number;
}

export interface RouteLeg {
  fromIndex: number;
  toIndex: number;
  mode: TransportMode;
  km: number;
  startMs: number;
  durationMs: number;
  camera: Camera;
}

export interface RouteTimeline {
  stops: RouteStop[];
  lons: number[];
  legs: RouteLeg[];
  overview: Camera;
  legMs: number;
  totalMs: number;
  totalKm: number;
  countryCount: number;
  width: number;
  height: number;
  showDates: boolean;
}

const INTRO_MS = 2000;
const OUTRO_MS = 5000;
const CAMERA_EASE_END = 0.35;
const MOVE_END = 0.85;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

function modeStyle(mode: TransportMode): ModeStyle {
  return TRANSPORT_MODES.find((m) => m.id === mode) ?? TRANSPORT_MODES[0];
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

function easeInOut(x: number): number {
  const c = clamp01(x);
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
}

function mercDeg(lat: number): number {
  const clamped = Math.max(-85, Math.min(85, lat));
  return (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI) / 360));
}

/** Keeps each leg on the short side of the globe, so SF to Tokyo crosses the Pacific instead of Europe. */
export function unwrapLongitudes(lons: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < lons.length; i++) {
    let lon = lons[i];
    if (i > 0) {
      const prev = out[i - 1];
      while (lon - prev > 180) lon -= 360;
      while (lon - prev < -180) lon += 360;
    }
    out.push(lon);
  }
  return out;
}

function cameraFor(
  points: { lon: number; lat: number }[],
  width: number,
  height: number,
): Camera {
  if (points.length === 0) return { cx: 0, cy: 0, ppd: 1 };
  const minSpan = 22;
  const padding = 1.9;
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    const y = mercDeg(p.lat);
    minLon = Math.min(minLon, p.lon);
    maxLon = Math.max(maxLon, p.lon);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const spanLon = Math.max(maxLon - minLon, minSpan) * padding;
  const spanY = Math.max(maxY - minY, minSpan) * padding;
  const maxPpd = Math.min(width, height) / 28;
  return {
    cx: (minLon + maxLon) / 2,
    cy: (minY + maxY) / 2,
    ppd: Math.min(width / spanLon, height / spanY, maxPpd),
  };
}

function lerpCamera(a: Camera, b: Camera, t: number): Camera {
  return {
    cx: a.cx + (b.cx - a.cx) * t,
    cy: a.cy + (b.cy - a.cy) * t,
    ppd: Math.exp(Math.log(a.ppd) + (Math.log(b.ppd) - Math.log(a.ppd)) * t),
  };
}

function project(lon: number, lat: number, cam: Camera, width: number, height: number) {
  return {
    x: width / 2 + (lon - cam.cx) * cam.ppd,
    y: height / 2 - (mercDeg(lat) - cam.cy) * cam.ppd,
  };
}

export function buildTimeline(
  stops: RouteStop[],
  modes: Record<string, TransportMode>,
  options: { width: number; height: number; legMs: number; showDates?: boolean },
): RouteTimeline {
  const { width, height, legMs, showDates = true } = options;
  const lons = unwrapLongitudes(stops.map((s) => s.lon));
  const points = stops.map((s, i) => ({ lon: lons[i], lat: s.lat }));

  const legs: RouteLeg[] = [];
  let totalKm = 0;
  let cursorMs = INTRO_MS;
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1];
    const b = stops[i];
    const km = haversineKm(a.lat, a.lon, b.lat, b.lon);
    const mode = modes[b.id] ?? defaultTransportMode(km);
    const durationMs = legMs * MODE_DURATION_FACTOR[mode];
    totalKm += km;
    legs.push({
      fromIndex: i - 1,
      toIndex: i,
      mode,
      km,
      startMs: cursorMs,
      durationMs,
      camera: cameraFor([points[i - 1], points[i]], width, height),
    });
    cursorMs += durationMs;
  }

  return {
    stops,
    lons,
    legs,
    overview: cameraFor(points, width, height),
    legMs,
    totalMs: cursorMs + OUTRO_MS,
    totalKm,
    countryCount: new Set(stops.map((s) => s.countryCode)).size,
    width,
    height,
    showDates,
  };
}

type Position =
  | { kind: 'intro' }
  | { kind: 'leg'; index: number; local: number }
  | { kind: 'outro'; progress: number };

function locate(t: number, tl: RouteTimeline): Position | null {
  if (t < INTRO_MS) return { kind: 'intro' };
  for (let i = 0; i < tl.legs.length; i++) {
    const leg = tl.legs[i];
    if (t < leg.startMs + leg.durationMs) {
      return { kind: 'leg', index: i, local: (t - leg.startMs) / leg.durationMs };
    }
  }
  const legsEnd = tl.totalMs - OUTRO_MS;
  if (t < tl.totalMs) return { kind: 'outro', progress: (t - legsEnd) / OUTRO_MS };
  return null;
}

function cameraAt(pos: Position, tl: RouteTimeline): Camera {
  if (pos.kind === 'intro') return tl.overview;
  if (pos.kind === 'outro') {
    const last = tl.legs[tl.legs.length - 1];
    const from = last ? last.camera : tl.overview;
    return lerpCamera(from, tl.overview, easeInOut(pos.progress * 2));
  }
  const leg = tl.legs[pos.index];
  const from = pos.index === 0 ? tl.overview : tl.legs[pos.index - 1].camera;
  return lerpCamera(from, leg.camera, easeInOut(pos.local / CAMERA_EASE_END));
}

interface Pt {
  x: number;
  y: number;
  angle: number;
}

function pointOnLeg(tl: RouteTimeline, leg: RouteLeg, u: number, cam: Camera): Pt {
  const a = project(tl.lons[leg.fromIndex], tl.stops[leg.fromIndex].lat, cam, tl.width, tl.height);
  const b = project(tl.lons[leg.toIndex], tl.stops[leg.toIndex].lat, cam, tl.width, tl.height);
  const dx = b.x - a.x;
  const dy = b.y - a.y;

  if (leg.mode !== 'plane') {
    return { x: a.x + dx * u, y: a.y + dy * u, angle: Math.atan2(dy, dx) };
  }

  const len = Math.hypot(dx, dy);
  let nx = len ? -dy / len : 0;
  let ny = len ? dx / len : 0;
  if (ny > 0) {
    nx = -nx;
    ny = -ny;
  }
  const lift = len * 0.2;
  const cx = (a.x + b.x) / 2 + nx * lift;
  const cy = (a.y + b.y) / 2 + ny * lift;
  const inv = 1 - u;
  return {
    x: inv * inv * a.x + 2 * inv * u * cx + u * u * b.x,
    y: inv * inv * a.y + 2 * inv * u * cy + u * u * b.y,
    angle: Math.atan2(2 * inv * (cy - a.y) + 2 * u * (b.y - cy), 2 * inv * (cx - a.x) + 2 * u * (b.x - cx)),
  };
}

function drawLegPath(
  ctx: CanvasRenderingContext2D,
  tl: RouteTimeline,
  leg: RouteLeg,
  cam: Camera,
  toU: number,
  alpha: number,
  unit: number,
) {
  const style = modeStyle(leg.mode);
  const steps = 60;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = style.color;
  ctx.lineWidth = (alpha >= 0.9 ? 4.5 : 3) * unit;
  ctx.lineCap = 'round';
  ctx.setLineDash(style.dashed ? [16 * unit, 12 * unit] : []);
  if (alpha >= 0.9) {
    ctx.shadowColor = style.color;
    ctx.shadowBlur = 16 * unit;
  }
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const p = pointOnLeg(tl, leg, (toU * i) / steps, cam);
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawWorld(ctx: CanvasRenderingContext2D, cam: Camera, W: number, H: number, unit: number) {
  const halfLon = W / 2 / cam.ppd;
  const minLon = cam.cx - halfLon;
  const maxLon = cam.cx + halfLon;
  const kMin = Math.floor((minLon + 180) / 360);
  const kMax = Math.ceil((maxLon - 180) / 360);

  ctx.save();
  ctx.beginPath();
  for (let k = kMin; k <= kMax; k++) {
    const shift = k * 360;
    for (const ring of LAND_RINGS) {
      for (let i = 0; i < ring.length; i++) {
        const [lon, lat] = ring[i];
        const p = project(lon + shift, lat, cam, W, H);
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
    }
  }
  ctx.fillStyle = '#182b47';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.34)';
  ctx.lineWidth = 1.6 * unit;
  ctx.stroke();

  ctx.beginPath();
  for (let k = kMin; k <= kMax; k++) {
    const shift = k * 360;
    for (const line of BORDER_LINES) {
      for (let i = 0; i < line.length; i++) {
        const [lon, lat] = line[i];
        const p = project(lon + shift, lat, cam, W, H);
        if (i === 0 || Math.abs(lon - line[i - 1][0]) > 180) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
    }
  }
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.38)';
  ctx.lineWidth = 1.3 * unit;
  ctx.stroke();
  ctx.restore();
}

function drawGraticule(ctx: CanvasRenderingContext2D, cam: Camera, W: number, H: number, unit: number) {
  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
  ctx.lineWidth = unit;
  const halfLon = W / 2 / cam.ppd;
  for (let lon = Math.floor((cam.cx - halfLon) / 10) * 10; lon <= cam.cx + halfLon; lon += 10) {
    const x = W / 2 + (lon - cam.cx) * cam.ppd;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let lat = -80; lat <= 80; lat += 10) {
    const y = H / 2 - (mercDeg(lat) - cam.cy) * cam.ppd;
    if (y < 0 || y > H) continue;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawVehicle(ctx: CanvasRenderingContext2D, mode: TransportMode, pt: Pt, unit: number) {
  ctx.save();
  ctx.translate(pt.x, pt.y);
  if (mode === 'plane') ctx.rotate(pt.angle);
  else if (Math.cos(pt.angle) < 0) ctx.scale(-1, 1);
  ctx.font = `${56 * unit}px ${EMOJI_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(modeStyle(mode).icon, 0, 0);
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

interface CardText {
  flag: string;
  title: string;
  sub: string;
  note: string;
}

function drawCard(ctx: CanvasRenderingContext2D, W: number, H: number, unit: number, card: CardText) {
  const pad = 56 * unit;
  const bottomMargin = H > W ? 320 * unit : pad;
  const w = W - pad * 2;
  const h = 230 * unit;
  const x = pad;
  const y = H - bottomMargin - h;
  const inner = w - 72 * unit;

  roundRect(ctx, x, y, w, h, 28 * unit);
  ctx.fillStyle = 'rgba(2, 6, 23, 0.85)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
  ctx.lineWidth = 2 * unit;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#f8fafc';
  ctx.font = `700 ${64 * unit}px ${FONT}`;
  ctx.fillText(`${card.flag} ${card.title}`.trim(), x + 36 * unit, y + 100 * unit, inner);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = `400 ${34 * unit}px ${FONT}`;
  ctx.fillText(card.sub, x + 36 * unit, y + 154 * unit, inner);
  ctx.fillStyle = '#7dd3fc';
  ctx.font = `500 ${30 * unit}px ${FONT}`;
  ctx.fillText(card.note, x + 36 * unit, y + 198 * unit, inner);
}

function formatRange(startMs: number, endMs: number): string {
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' };
  const s = new Date(startMs).toLocaleDateString('en-US', opts);
  const e = new Date(endMs).toLocaleDateString('en-US', opts);
  return s === e ? s : `${s} – ${e}`;
}

function cardFor(pos: Position | null, tl: RouteTimeline): CardText {
  const first = tl.stops[0];
  const last = tl.stops[tl.stops.length - 1];
  if (!first) return { flag: '', title: 'No stops selected', sub: 'Tick at least one stop', note: '' };

  if (!pos || pos.kind === 'outro') {
    const kmText = `${Math.round(tl.totalKm).toLocaleString('en-US')} km`;
    return {
      flag: '',
      title: 'Travel recap',
      sub: `${tl.stops.length} stops · ${tl.countryCount} countries`,
      note: tl.showDates ? `${kmText} · ${formatRange(first.startDate, last.endDate)}` : kmText,
    };
  }
  if (pos.kind === 'intro') {
    return {
      flag: getCountryFlag(first.countryCode),
      title: first.name,
      sub: tl.showDates
        ? `${first.countryName} · ${formatRange(first.startDate, first.endDate)}`
        : first.countryName,
      note: 'Starting here',
    };
  }

  const leg = tl.legs[pos.index];
  const arrived = pos.local >= MOVE_END;
  const stop = tl.stops[arrived ? leg.toIndex : leg.fromIndex];
  const style = modeStyle(leg.mode);
  return {
    flag: getCountryFlag(stop.countryCode),
    title: stop.name,
    sub: tl.showDates
      ? `${stop.countryName} · ${formatRange(stop.startDate, stop.endDate)}`
      : stop.countryName,
    note: `${style.icon} ${style.label} to ${tl.stops[leg.toIndex].name}`,
  };
}

export function drawFrame(ctx: CanvasRenderingContext2D, tl: RouteTimeline, t: number): boolean {
  const W = tl.width;
  const H = tl.height;
  const unit = Math.min(W, H) / 1080;
  const pos = locate(t, tl);
  const cam = pos ? cameraAt(pos, tl) : tl.overview;
  const currentIndex = !pos
    ? tl.legs.length
    : pos.kind === 'intro'
      ? 0
      : pos.kind === 'leg'
        ? pos.index
        : tl.legs.length;

  ctx.save();
  const bg = ctx.createRadialGradient(W * 0.5, H * 0.42, 40 * unit, W * 0.5, H * 0.5, Math.max(W, H) * 0.78);
  bg.addColorStop(0, '#0c1c36');
  bg.addColorStop(1, '#030816');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  drawWorld(ctx, cam, W, H, unit);
  drawGraticule(ctx, cam, W, H, unit);

  tl.legs.forEach((leg, i) => {
    if (pos?.kind === 'leg' && i === pos.index) return;
    if (i < currentIndex) drawLegPath(ctx, tl, leg, cam, 1, 0.55, unit);
    else drawLegPath(ctx, tl, leg, cam, 1, 0.14, unit);
  });

  if (pos?.kind === 'leg') {
    const leg = tl.legs[pos.index];
    const u = easeInOut(pos.local / MOVE_END);
    drawLegPath(ctx, tl, leg, cam, u, 1, unit);
  }

  tl.stops.forEach((stop, i) => {
    const p = project(tl.lons[i], stop.lat, cam, W, H);
    const visited = i <= currentIndex;
    const active = i === currentIndex;
    if (active) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 24 * unit, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(p.x, p.y, (active ? 11 : 6.5) * unit, 0, Math.PI * 2);
    ctx.fillStyle = visited ? '#38bdf8' : '#475569';
    ctx.fill();
    if (active) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4.5 * unit, 0, Math.PI * 2);
      ctx.fillStyle = '#f8fafc';
      ctx.fill();
    }
    if (Math.abs(i - currentIndex) <= 1) {
      ctx.font = `600 ${30 * unit}px ${FONT}`;
      const textW = ctx.measureText(stop.name).width;
      const padX = 16 * unit;
      const pillH = 42 * unit;
      const pillW = textW + padX * 2;
      const pillX = p.x - pillW / 2;
      const pillY = p.y - 22 * unit - pillH;
      roundRect(ctx, pillX, pillY, pillW, pillH, 14 * unit);
      ctx.fillStyle = active ? 'rgba(15, 23, 42, 0.92)' : 'rgba(2, 6, 23, 0.78)';
      ctx.fill();
      ctx.strokeStyle = active ? 'rgba(56, 189, 248, 0.55)' : 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 1.5 * unit;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(stop.name, p.x, pillY + pillH / 2 + 1 * unit);
    }
  });

  if (pos?.kind === 'leg') {
    const leg = tl.legs[pos.index];
    const u = easeInOut(pos.local / MOVE_END);
    drawVehicle(ctx, leg.mode, pointOnLeg(tl, leg, u, cam), unit);
  }

  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(0, 0, W * clamp01(t / tl.totalMs), 6 * unit);

  const headerY = H > W ? 190 * unit : 70 * unit;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#94a3b8';
  ctx.font = `600 ${28 * unit}px ${FONT}`;
  ctx.fillText('TRAVEL ROUTE', 56 * unit, headerY);
  ctx.textAlign = 'right';
  ctx.fillText(
    `${tl.stops.length} stops · ${Math.round(tl.totalKm).toLocaleString('en-US')} km`,
    W - 56 * unit,
    headerY,
  );

  drawCard(ctx, W, H, unit, cardFor(pos, tl));
  ctx.restore();

  return pos !== null;
}
