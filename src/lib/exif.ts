import exifr from 'exifr';
import type { PhotoPoint, ProcessingProgress } from '../types';

const IMAGE_EXT_RE = /\.(jpe?g|heic|heif|png|webp|tiff?)$/i;

function parseWithTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(null), ms);
    promise
      .then((val) => {
        window.clearTimeout(timer);
        resolve(val);
      })
      .catch(() => {
        window.clearTimeout(timer);
        resolve(null);
      });
  });
}

export async function extractPhotoPoints(
  files: File[],
  onProgress?: (progress: ProcessingProgress) => void,
  signal?: AbortSignal,
): Promise<{ points: PhotoPoint[]; skipped: number; cancelled: boolean }> {
  const imageFiles = files.filter(
    (f) => f.type.startsWith('image/') || IMAGE_EXT_RE.test(f.name),
  );

  const total = imageFiles.length;
  const points: PhotoPoint[] = [];
  let processed = 0;
  let skipped = 0;
  let cancelled = false;

  onProgress?.({
    total,
    processed: 0,
    withGps: 0,
    skipped: 0,
    isProcessing: true,
  });

  const BATCH_SIZE = 20;

  for (let i = 0; i < imageFiles.length; i += BATCH_SIZE) {
    if (signal?.aborted) {
      cancelled = true;
      break;
    }

    const batch = imageFiles.slice(i, i + BATCH_SIZE);

    const results = await Promise.all(
      batch.map(async (file) => {
        if (signal?.aborted) return null;
        const data = await parseWithTimeout(
          exifr.parse(file, {
            gps: true,
            tiff: true,
            exif: true,
            pick: ['DateTimeOriginal', 'CreateDate', 'ModifyDate', 'latitude', 'longitude'],
          }),
          4000,
        );

        if (
          !data ||
          typeof data.latitude !== 'number' ||
          typeof data.longitude !== 'number' ||
          Number.isNaN(data.latitude) ||
          Number.isNaN(data.longitude)
        ) {
          return null;
        }

        const rawDate = data.DateTimeOriginal ?? data.CreateDate ?? data.ModifyDate;
        let timestamp: number;
        if (rawDate instanceof Date && !Number.isNaN(rawDate.getTime())) {
          timestamp = rawDate.getTime();
        } else if (typeof rawDate === 'string') {
          const parsed = Date.parse(rawDate);
          timestamp = Number.isNaN(parsed) ? file.lastModified : parsed;
        } else {
          timestamp = file.lastModified || Date.now();
        }

        return {
          id: `${file.name}-${file.size}-${timestamp}`,
          lat: data.latitude,
          lon: data.longitude,
          timestamp,
          fileName: file.name,
        } satisfies PhotoPoint;
      }),
    );

    for (const res of results) {
      processed += 1;
      if (res) {
        points.push(res);
      } else {
        skipped += 1;
      }
    }

    onProgress?.({
      total,
      processed,
      withGps: points.length,
      skipped,
      isProcessing: true,
    });
  }

  onProgress?.({
    total,
    processed,
    withGps: points.length,
    skipped,
    isProcessing: false,
  });

  return { points, skipped, cancelled };
}

/**
 * Parse JSON or CSV/TSV lines exported from an Apple Shortcut or Travel Tracker JSON.
 * Supports:
 * - JSON array of { lat/latitude, lon/lng/longitude, date/timestamp }
 * - Travel Tracker export object { visits: [...] }
 * - Plain lines: "lat,lon,date" (easy to produce in Apple Shortcuts!)
 */
export function parseImportedText(text: string): PhotoPoint[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const points: PhotoPoint[] = [];

  const pushEntry = (
    latVal: unknown,
    lonVal: unknown,
    dateVal: unknown,
    index: number,
  ) => {
    const lat = Number(latVal);
    const lon = Number(lonVal);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return;
    if (lat === 0 && lon === 0) return;

    let ts = Date.now();
    if (typeof dateVal === 'number' && Number.isFinite(dateVal)) {
      ts = dateVal < 1e12 ? dateVal * 1000 : dateVal;
    } else if (typeof dateVal === 'string' && dateVal.trim()) {
      const parsed = Date.parse(dateVal.trim());
      if (!Number.isNaN(parsed)) ts = parsed;
    }

    points.push({
      id: `import-${lat.toFixed(4)}-${lon.toFixed(4)}-${ts}-${index}`,
      lat,
      lon,
      timestamp: ts,
    });
  };

  // Try JSON first
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.points)
          ? parsed.points
          : Array.isArray(parsed?.visits)
            ? parsed.visits
            : [];

      list.forEach((item: Record<string, unknown>, idx: number) => {
        pushEntry(
          item.lat ?? item.latitude,
          item.lon ?? item.lng ?? item.longitude,
          item.timestamp ?? item.date ?? item.startDate,
          idx,
        );
      });
      return points;
    } catch {
      // Fall through to line-based parsing
    }
  }

  // Line-based or semicolon-separated CSV/TSV: "lat, lon, date" (e.g. from Apple Shortcuts)
  const lines = trimmed.split(/\r?\n|;/);
  lines.forEach((line, idx) => {
    const clean = line.trim();
    if (!clean) return;
    const parts = clean.split(/[,\t]/).map((s) => s.trim());
    if (parts.length < 2) return;
    pushEntry(parts[0], parts[1], parts[2] ?? '', idx);
  });

  return points;
}

export function parseImportHash(hash: string): PhotoPoint[] | null {
  if (!hash) return null;
  const match = hash.match(/^#import=(.+)$/);
  if (!match) return null;
  try {
    const decoded = decodeURIComponent(match[1]);
    return parseImportedText(decoded);
  } catch {
    return null;
  }
}
