import { strFromU8, unzipSync } from 'fflate';
import { haversineKm } from './geo';
import type { PhotoPoint } from '../types';

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;
const MIN_MOVE_KM = 15;

function parseLatLng(val: unknown): { lat: number; lon: number } | null {
  if (!val) return null;

  if (typeof val === 'string') {
    const cleaned = val.replace(/^geo:/i, '').replace(/°/g, '').trim();
    const parts = cleaned.split(',').map((s) => Number(s.trim()));
    if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      const [lat, lon] = parts;
      if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 && (lat !== 0 || lon !== 0)) {
        return { lat, lon };
      }
    }
    return null;
  }

  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if ('latLng' in obj) {
      return parseLatLng(obj.latLng);
    }
    if (typeof obj.latitudeE7 === 'number' && typeof obj.longitudeE7 === 'number') {
      const lat = obj.latitudeE7 / 1e7;
      const lon = obj.longitudeE7 / 1e7;
      if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 && (lat !== 0 || lon !== 0)) {
        return { lat, lon };
      }
      return null;
    }
    const lat = Number(obj.lat ?? obj.latitude);
    const lon = Number(obj.lon ?? obj.lng ?? obj.longitude);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lon) &&
      lat >= -90 &&
      lat <= 90 &&
      lon >= -180 &&
      lon <= 180 &&
      (lat !== 0 || lon !== 0)
    ) {
      return { lat, lon };
    }
  }

  return null;
}

function parseTimestampMs(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val < 1e12 ? val * 1000 : val;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    if (/^\d{10,13}$/.test(trimmed)) {
      const n = Number(trimmed);
      return n < 1e12 ? n * 1000 : n;
    }
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function addSpanPoints(
  out: PhotoPoint[],
  lat: number,
  lon: number,
  startMs: number,
  endMs: number | null,
  prefix: string,
) {
  out.push({
    id: `${prefix}-${startMs}-${lat.toFixed(4)}-${lon.toFixed(4)}`,
    lat,
    lon,
    timestamp: startMs,
  });

  if (endMs && endMs > startMs + 60 * 60 * 1000) {
    // Emit intermediate points every 3 days so long stays stay clustered as a single visit
    for (let t = startMs + THREE_DAYS_MS; t < endMs - 60 * 60 * 1000; t += THREE_DAYS_MS) {
      out.push({
        id: `${prefix}-${t}-${lat.toFixed(4)}-${lon.toFixed(4)}`,
        lat,
        lon,
        timestamp: t,
      });
    }
    out.push({
      id: `${prefix}-end-${endMs}-${lat.toFixed(4)}-${lon.toFixed(4)}`,
      lat,
      lon,
      timestamp: endMs,
    });
  }
}

function downsampleRawPoints(points: PhotoPoint[]): PhotoPoint[] {
  if (points.length <= 1) return points;
  const sorted = [...points].sort((a, b) => a.timestamp - b.timestamp);
  const kept: PhotoPoint[] = [sorted[0]];
  let last = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const pt = sorted[i];
    const dt = pt.timestamp - last.timestamp;
    if (dt >= TWO_HOURS_MS || haversineKm(last.lat, last.lon, pt.lat, pt.lon) >= MIN_MOVE_KM) {
      kept.push(pt);
      last = pt;
    }
  }
  return kept;
}

function parseSemanticSegments(segments: unknown[]): PhotoPoint[] {
  const visitPoints: PhotoPoint[] = [];
  const fallbackPoints: PhotoPoint[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg || typeof seg !== 'object') continue;
    const s = seg as Record<string, unknown>;

    const startMs = parseTimestampMs(s.startTime);
    const endMs = parseTimestampMs(s.endTime);

    // 1. Place visit (highest accuracy)
    if (s.visit && typeof s.visit === 'object') {
      const visit = s.visit as Record<string, unknown>;
      const top =
        visit.topCandidate && typeof visit.topCandidate === 'object'
          ? (visit.topCandidate as Record<string, unknown>)
          : null;
      const coords = parseLatLng(top?.placeLocation ?? visit.placeLocation);
      if (coords && startMs !== null) {
        addSpanPoints(visitPoints, coords.lat, coords.lon, startMs, endMs, `gt-v-${i}`);
      }
      continue;
    }

    // 2. Activity start/end (e.g. flight or train arrival/departure)
    if (s.activity && typeof s.activity === 'object') {
      const act = s.activity as Record<string, unknown>;
      const startCoords = parseLatLng(act.start);
      const endCoords = parseLatLng(act.end);
      if (startCoords && startMs !== null) {
        fallbackPoints.push({
          id: `gt-as-${i}-${startMs}`,
          lat: startCoords.lat,
          lon: startCoords.lon,
          timestamp: startMs,
        });
      }
      if (endCoords && (endMs ?? startMs) !== null) {
        const t = endMs ?? startMs!;
        fallbackPoints.push({
          id: `gt-ae-${i}-${t}`,
          lat: endCoords.lat,
          lon: endCoords.lon,
          timestamp: t,
        });
      }
      continue;
    }

    // 3. Timeline path breadcrumbs
    if (Array.isArray(s.timelinePath)) {
      for (let j = 0; j < s.timelinePath.length; j++) {
        const item = s.timelinePath[j];
        if (!item || typeof item !== 'object') continue;
        const p = item as Record<string, unknown>;
        const coords = parseLatLng(p.point);
        if (!coords) continue;

        let t = parseTimestampMs(p.time);
        if (t === null && startMs !== null && p.durationMinutesOffsetFromStartTime !== undefined) {
          const offsetMin = Number(p.durationMinutesOffsetFromStartTime);
          if (Number.isFinite(offsetMin)) {
            t = startMs + offsetMin * 60 * 1000;
          }
        }
        if (t !== null) {
          fallbackPoints.push({
            id: `gt-p-${i}-${j}-${t}`,
            lat: coords.lat,
            lon: coords.lon,
            timestamp: t,
          });
        }
      }
    }
  }

  const downsampledFallback = downsampleRawPoints(fallbackPoints);
  if (visitPoints.length === 0) return downsampledFallback;
  return [...visitPoints, ...downsampledFallback].sort((a, b) => a.timestamp - b.timestamp);
}

function parseTimelineObjects(objects: unknown[]): PhotoPoint[] {
  const points: PhotoPoint[] = [];

  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    if (!obj || typeof obj !== 'object') continue;
    const o = obj as Record<string, unknown>;

    if (o.placeVisit && typeof o.placeVisit === 'object') {
      const pv = o.placeVisit as Record<string, unknown>;
      const coords = parseLatLng(pv.location);
      const dur =
        pv.duration && typeof pv.duration === 'object'
          ? (pv.duration as Record<string, unknown>)
          : null;
      const startMs = parseTimestampMs(dur?.startTimestamp ?? dur?.startTimestampMs);
      const endMs = parseTimestampMs(dur?.endTimestamp ?? dur?.endTimestampMs);
      if (coords && startMs !== null) {
        addSpanPoints(points, coords.lat, coords.lon, startMs, endMs, `gt-to-${i}`);
      }
    } else if (o.activitySegment && typeof o.activitySegment === 'object') {
      const act = o.activitySegment as Record<string, unknown>;
      const dur =
        act.duration && typeof act.duration === 'object'
          ? (act.duration as Record<string, unknown>)
          : null;
      const startMs = parseTimestampMs(dur?.startTimestamp ?? dur?.startTimestampMs);
      const endMs = parseTimestampMs(dur?.endTimestamp ?? dur?.endTimestampMs);
      const startCoords = parseLatLng(act.startLocation);
      const endCoords = parseLatLng(act.endLocation);
      if (startCoords && startMs !== null) {
        points.push({
          id: `gt-toa-s-${i}-${startMs}`,
          lat: startCoords.lat,
          lon: startCoords.lon,
          timestamp: startMs,
        });
      }
      if (endCoords && (endMs ?? startMs) !== null) {
        const t = endMs ?? startMs!;
        points.push({
          id: `gt-toa-e-${i}-${t}`,
          lat: endCoords.lat,
          lon: endCoords.lon,
          timestamp: t,
        });
      }
    }
  }

  return points.sort((a, b) => a.timestamp - b.timestamp);
}

function parseRecordsLocations(locations: unknown[]): PhotoPoint[] {
  const raw: PhotoPoint[] = [];
  for (let i = 0; i < locations.length; i++) {
    const item = locations[i];
    if (!item || typeof item !== 'object') continue;
    const loc = item as Record<string, unknown>;
    const coords = parseLatLng(loc);
    const ts = parseTimestampMs(loc.timestamp ?? loc.timestampMs);
    if (coords && ts !== null) {
      raw.push({
        id: `gt-rec-${ts}-${i}`,
        lat: coords.lat,
        lon: coords.lon,
        timestamp: ts,
      });
    }
  }
  return downsampleRawPoints(raw);
}

export function isGoogleTimelineJson(raw: unknown): boolean {
  if (Array.isArray(raw)) {
    const sample = raw.find((x) => x && typeof x === 'object') as
      | Record<string, unknown>
      | undefined;
    if (!sample) return false;
    return (
      'visit' in sample ||
      'activity' in sample ||
      'timelinePath' in sample ||
      ('startTime' in sample && 'endTime' in sample)
    );
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    return (
      Array.isArray(obj.semanticSegments) ||
      Array.isArray(obj.timelineObjects) ||
      Array.isArray(obj.locations)
    );
  }
  return false;
}

export function parseGoogleTimelineJson(raw: unknown): PhotoPoint[] {
  if (Array.isArray(raw)) {
    return parseSemanticSegments(raw);
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.semanticSegments)) {
      return parseSemanticSegments(obj.semanticSegments);
    }
    if (Array.isArray(obj.timelineObjects)) {
      return parseTimelineObjects(obj.timelineObjects);
    }
    if (Array.isArray(obj.locations)) {
      return parseRecordsLocations(obj.locations);
    }
  }
  return [];
}

export function parseGoogleTimelineText(text: string): PhotoPoint[] | null {
  try {
    const parsed = JSON.parse(text);
    if (!isGoogleTimelineJson(parsed)) return null;
    return parseGoogleTimelineJson(parsed);
  } catch {
    return null;
  }
}

export async function parseGoogleTimelineZip(file: File): Promise<PhotoPoint[] | null> {
  const buffer = new Uint8Array(await file.arrayBuffer());
  const unzipped = unzipSync(buffer);

  // Skip Visited Map archives
  if (
    unzipped['parts/places.csv'] ||
    Object.keys(unzipped).some((k) => k.endsWith('places.csv'))
  ) {
    return null;
  }

  const allPoints: PhotoPoint[] = [];
  for (const [name, data] of Object.entries(unzipped)) {
    if (!/\.json$/i.test(name) || name.startsWith('__MACOSX/')) continue;
    try {
      const text = strFromU8(data);
      const pts = parseGoogleTimelineText(text);
      if (pts && pts.length > 0) {
        allPoints.push(...pts);
      }
    } catch {
      // Skip non-timeline JSON files inside Takeout ZIPs
    }
  }

  if (allPoints.length === 0) return null;
  return downsampleRawPoints(allPoints);
}
