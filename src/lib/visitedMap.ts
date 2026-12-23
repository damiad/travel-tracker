import { strFromU8, unzipSync } from 'fflate';
import rawCities from '../data/cities.json';
import { getCountryName, haversineKm } from './geo';
import type { CitySummary, CityVisit, CountrySummary } from '../types';

export interface VisitedMapCity {
  id: string;
  name: string;
  countryName: string;
  countryCode: string;
  lat: number;
  lon: number;
  firstVisit: number; // ms
  lastVisit: number; // ms
  photoCount: number;
  note?: string;
}

type RawCityTuple = [string, string, number, number, number];

function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ø/gi, 'o')
    .replace(/ł/gi, 'l')
    .replace(/đ/gi, 'd')
    .replace(/ß/gi, 'ss')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const COUNTRY_ALIASES: Record<string, string> = {
  turkiye: 'TR',
  turkey: 'TR',
  'united states': 'US',
  usa: 'US',
  'united kingdom': 'GB',
  uk: 'GB',
  'south korea': 'KR',
  'czech republic': 'CZ',
  czechia: 'CZ',
  'hong kong': 'HK',
  taiwan: 'TW',
  vietnam: 'VN',
  'viet nam': 'VN',
  'united arab emirates': 'AE',
  uae: 'AE',
  russia: 'RU',
  'russian federation': 'RU',
};

interface CityLookupIndex {
  byCountryAndName: Map<string, { code: string; lat: number; lon: number; pop: number }>;
  byName: Map<string, { code: string; lat: number; lon: number; pop: number }>;
  countryFallback: Map<string, { code: string; lat: number; lon: number }>;
  countryNameToCode: Map<string, string>;
}

let cachedIndex: CityLookupIndex | null = null;

function getCityIndex(): CityLookupIndex {
  if (cachedIndex) return cachedIndex;

  const byCountryAndName = new Map<string, { code: string; lat: number; lon: number; pop: number }>();
  const byName = new Map<string, { code: string; lat: number; lon: number; pop: number }>();
  const countryFallback = new Map<string, { code: string; lat: number; lon: number }>();
  const countryNameToCode = new Map<string, string>(Object.entries(COUNTRY_ALIASES));

  for (const [name, code, lat, lon, popK] of rawCities as RawCityTuple[]) {
    const cNameNorm = normalize(getCountryName(code));
    if (cNameNorm && !countryNameToCode.has(cNameNorm)) {
      countryNameToCode.set(cNameNorm, code);
    }

    const nameNorm = normalize(name);
    const key = `${code}|${nameNorm}`;
    const entry = { code, lat, lon, pop: popK * 1000 };

    const existing = byCountryAndName.get(key);
    if (!existing || entry.pop > existing.pop) {
      byCountryAndName.set(key, entry);
    }

    const existingByName = byName.get(nameNorm);
    if (!existingByName || entry.pop > existingByName.pop) {
      byName.set(nameNorm, entry);
    }

    if (!countryFallback.has(code)) {
      countryFallback.set(code, { code, lat, lon });
    }
  }

  cachedIndex = { byCountryAndName, byName, countryFallback, countryNameToCode };
  return cachedIndex;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function parseIsoDayMs(iso: string): number | null {
  const trimmed = iso.trim();
  if (!trimmed) return null;
  const parts = trimmed.split('-').map(Number);
  if (parts.length === 3 && !parts.some(Number.isNaN)) {
    return Date.UTC(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

export function parseVisitedMapCsv(csvText: string): VisitedMapCity[] {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const header = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const idxType = header.indexOf('type');
  const idxId = header.indexOf('id');
  const idxName = header.indexOf('name');
  const idxCountry = header.indexOf('country');
  const idxStatus = header.indexOf('status');
  const idxFirst = header.indexOf('first_visit');
  const idxLast = header.indexOf('last_visit');
  const idxPhotos = header.indexOf('photos');
  const idxNote = header.indexOf('note');

  if (idxType === -1 || idxName === -1 || idxFirst === -1) return [];

  const index = getCityIndex();
  const cities: VisitedMapCity[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const type = (cols[idxType] ?? '').trim().toLowerCase();
    const status = idxStatus >= 0 ? (cols[idxStatus] ?? '').trim().toLowerCase() : 'visited';
    if (type !== 'city' || status !== 'visited') continue;

    const name = (cols[idxName] ?? '').trim();
    if (!name) continue;

    const countryRaw = idxCountry >= 0 ? (cols[idxCountry] ?? '').trim() : '';
    const firstMs = parseIsoDayMs(cols[idxFirst] ?? '');
    const lastMs = parseIsoDayMs(idxLast >= 0 ? (cols[idxLast] ?? '') : '') ?? firstMs;
    if (firstMs === null || lastMs === null) continue;

    const photoCount = Math.max(1, Number.parseInt(cols[idxPhotos] ?? '1', 10) || 1);
    const note = idxNote >= 0 ? (cols[idxNote] ?? '').trim() : '';
    const id = (idxId >= 0 ? (cols[idxId] ?? '').trim() : '') || `${name}-${countryRaw}-${i}`;

    const countryNorm = normalize(countryRaw);
    const nameNorm = normalize(name);
    let countryCode = index.countryNameToCode.get(countryNorm) ?? '';

    const match =
      (countryCode ? index.byCountryAndName.get(`${countryCode}|${nameNorm}`) : undefined) ??
      index.byName.get(nameNorm);

    if (!countryCode && match) {
      countryCode = match.code;
    }

    const fallback = countryCode ? index.countryFallback.get(countryCode) : undefined;
    const lat = match?.lat ?? fallback?.lat ?? 0;
    const lon = match?.lon ?? fallback?.lon ?? 0;

    cities.push({
      id,
      name,
      countryName: countryRaw || (countryCode ? getCountryName(countryCode) : 'Unknown'),
      countryCode,
      lat,
      lon,
      firstVisit: Math.min(firstMs, lastMs),
      lastVisit: Math.max(firstMs, lastMs),
      photoCount,
      note: note || undefined,
    });
  }

  return cities.sort((a, b) => a.firstVisit - b.firstVisit);
}

export async function parseVisitedMapZip(file: File): Promise<VisitedMapCity[]> {
  if (/\.csv$/i.test(file.name)) {
    const text = await file.text();
    return parseVisitedMapCsv(text);
  }

  const buffer = new Uint8Array(await file.arrayBuffer());
  const unzipped = unzipSync(buffer);
  const csvEntry =
    unzipped['parts/places.csv'] ??
    Object.entries(unzipped).find(([k]) => k.endsWith('places.csv'))?.[1];

  if (!csvEntry) {
    throw new Error('Could not find places.csv inside this ZIP file.');
  }

  const csvText = strFromU8(csvEntry);
  return parseVisitedMapCsv(csvText);
}

function toIsoDateUtc(ms: number): string {
  const d = new Date(ms);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MULTI_VISIT_GAP_DAYS = 14;

function isMultiVisitCity(city: VisitedMapCity, allCities: VisitedMapCity[]): boolean {
  const gapDays = (city.lastVisit - city.firstVisit) / MS_PER_DAY;
  if (gapDays > MULTI_VISIT_GAP_DAYS) return true;
  if (gapDays < 2) return false;

  const hasCoords = city.lat !== 0 || city.lon !== 0;
  for (const other of allCities) {
    if (other.id === city.id) continue;
    const otherDifferentPlace =
      hasCoords && (other.lat !== 0 || other.lon !== 0)
        ? haversineKm(city.lat, city.lon, other.lat, other.lon) > 100
        : other.countryCode !== city.countryCode || other.name !== city.name;
    if (!otherDifferentPlace) continue;

    if (
      (other.firstVisit > city.firstVisit + MS_PER_DAY &&
        other.firstVisit < city.lastVisit - MS_PER_DAY) ||
      (other.lastVisit > city.firstVisit + MS_PER_DAY &&
        other.lastVisit < city.lastVisit - MS_PER_DAY)
    ) {
      return true;
    }
  }
  return false;
}

export function buildVisitedMapTravelData(
  allCities: VisitedMapCity[],
  options: {
    homeCityKey: string | null;
    dateFrom: string;
    dateTo: string;
  },
): {
  visits: CityVisit[];
  cities: CitySummary[];
  countries: CountrySummary[];
  totalDistanceKm: number;
  years: string[];
  minDate: string;
  maxDate: string;
  filteredPhotoCount: number;
  detectedHomeCityKey: string | null;
  allCityOptions: { key: string; label: string; photoCount: number }[];
} {
  if (allCities.length === 0) {
    return {
      visits: [],
      cities: [],
      countries: [],
      totalDistanceKm: 0,
      years: [],
      minDate: '',
      maxDate: '',
      filteredPhotoCount: 0,
      detectedHomeCityKey: null,
      allCityOptions: [],
    };
  }

  const sorted = [...allCities].sort((a, b) => a.firstVisit - b.firstVisit);
  const minDate = toIsoDateUtc(sorted[0].firstVisit);
  const maxDate = toIsoDateUtc(
    sorted.reduce((max, c) => Math.max(max, c.lastVisit), sorted[0].lastVisit),
  );

  const yearSet = new Set<string>();
  const allCityOptions = sorted
    .map((c) => {
      yearSet.add(String(new Date(c.firstVisit).getUTCFullYear()));
      yearSet.add(String(new Date(c.lastVisit).getUTCFullYear()));
      return {
        key: `${c.name}|${c.countryCode || c.countryName}`,
        label: `${c.name}, ${c.countryCode || c.countryName}`,
        photoCount: c.photoCount,
      };
    })
    .sort((a, b) => b.photoCount - a.photoCount);

  const years = Array.from(yearSet).sort((a, b) => Number(b) - Number(a));
  const detectedHomeCityKey = allCityOptions[0]?.key ?? null;

  const fromMs = options.dateFrom ? parseIsoDayMs(options.dateFrom) : null;
  const toMs = options.dateTo ? parseIsoDayMs(options.dateTo) : null;

  // Derive individual visits from first_visit and last_visit.
  // When a city was visited multiple times (gap > 14 days or another city visited in between),
  // split into separate first & last visits so date filtering focuses on actual visit dates
  // and repeat visits are counted accurately.
  const derivedVisits: Omit<CityVisit, 'distanceFromPrevKm'>[] = [];
  for (const c of sorted) {
    const cityKey = `${c.name}|${c.countryCode || c.countryName}`;
    if (options.homeCityKey && cityKey === options.homeCityKey) continue;

    if (isMultiVisitCity(c, sorted)) {
      const lastPhotos = Math.max(1, Math.ceil(c.photoCount / 2));
      const firstPhotos = Math.max(1, c.photoCount - lastPhotos);

      // Check lastVisit first, then firstVisit
      const lastInRange =
        (fromMs === null || c.lastVisit >= fromMs) && (toMs === null || c.lastVisit <= toMs);
      const firstInRange =
        (fromMs === null || c.firstVisit >= fromMs) && (toMs === null || c.firstVisit <= toMs);

      if (firstInRange) {
        derivedVisits.push({
          id: `${c.id}-first`,
          cityKey,
          cityName: c.name,
          countryCode: c.countryCode,
          countryName: c.countryName,
          lat: c.lat,
          lon: c.lon,
          startDate: c.firstVisit,
          endDate: c.firstVisit,
          photoCount: firstPhotos,
          days: 1,
        });
      }
      if (lastInRange) {
        derivedVisits.push({
          id: `${c.id}-last`,
          cityKey,
          cityName: c.name,
          countryCode: c.countryCode,
          countryName: c.countryName,
          lat: c.lat,
          lon: c.lon,
          startDate: c.lastVisit,
          endDate: c.lastVisit,
          photoCount: lastPhotos,
          days: 1,
        });
      }
    } else {
      const inRange =
        (fromMs === null || c.lastVisit >= fromMs) && (toMs === null || c.firstVisit <= toMs);
      if (!inRange) continue;

      const days = Math.max(1, Math.round((c.lastVisit - c.firstVisit) / MS_PER_DAY) + 1);
      derivedVisits.push({
        id: c.id,
        cityKey,
        cityName: c.name,
        countryCode: c.countryCode,
        countryName: c.countryName,
        lat: c.lat,
        lon: c.lon,
        startDate: c.firstVisit,
        endDate: c.lastVisit,
        photoCount: c.photoCount,
        days,
      });
    }
  }

  derivedVisits.sort((a, b) => a.startDate - b.startDate);

  const visits: CityVisit[] = [];
  let totalDistanceKm = 0;
  let filteredPhotoCount = 0;

  for (const v of derivedVisits) {
    const prev = visits[visits.length - 1];
    const dist =
      prev && (v.lat !== 0 || v.lon !== 0) && (prev.lat !== 0 || prev.lon !== 0)
        ? Math.round(haversineKm(prev.lat, prev.lon, v.lat, v.lon))
        : undefined;
    if (dist) totalDistanceKm += dist;
    filteredPhotoCount += v.photoCount;

    visits.push({
      ...v,
      distanceFromPrevKm: dist,
    });
  }

  const cityMap = new Map<string, CitySummary>();
  for (const v of visits) {
    const existing = cityMap.get(v.cityKey);
    if (existing) {
      existing.visitCount += 1;
      existing.totalDays += v.days;
      existing.photoCount += v.photoCount;
      existing.firstVisit = Math.min(existing.firstVisit, v.startDate);
      existing.lastVisit = Math.max(existing.lastVisit, v.endDate);
    } else {
      cityMap.set(v.cityKey, {
        cityKey: v.cityKey,
        cityName: v.cityName,
        countryCode: v.countryCode,
        countryName: v.countryName,
        lat: v.lat,
        lon: v.lon,
        population: 0,
        visitCount: 1,
        totalDays: v.days,
        photoCount: v.photoCount,
        firstVisit: v.startDate,
        lastVisit: v.endDate,
      });
    }
  }

  const cities = Array.from(cityMap.values()).sort((a, b) => a.firstVisit - b.firstVisit);

  const countryMap = new Map<string, CountrySummary>();
  for (const c of cities) {
    const key = c.countryCode || c.countryName;
    const existing = countryMap.get(key);
    if (existing) {
      existing.cityCount += 1;
      existing.visitCount += c.visitCount;
      existing.totalDays += c.totalDays;
      existing.photoCount += c.photoCount;
      existing.cities.push(c.cityName);
    } else {
      countryMap.set(key, {
        countryCode: c.countryCode,
        countryName: c.countryName,
        cityCount: 1,
        visitCount: c.visitCount,
        totalDays: c.totalDays,
        photoCount: c.photoCount,
        cities: [c.cityName],
      });
    }
  }

  const countries = Array.from(countryMap.values()).sort(
    (a, b) => b.totalDays - a.totalDays || b.cityCount - a.cityCount || b.photoCount - a.photoCount,
  );

  return {
    visits,
    cities,
    countries,
    totalDistanceKm,
    years,
    minDate,
    maxDate,
    filteredPhotoCount,
    detectedHomeCityKey,
    allCityOptions,
  };
}
