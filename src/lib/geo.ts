import rawCities from '../data/cities.json';
import type { CitySummary, CityVisit, CountrySummary, MajorCity, PhotoPoint } from '../types';

type RawCityTuple = [string, string, number, number, number];

const ALL_CITIES: MajorCity[] = (rawCities as RawCityTuple[]).map(
  ([name, countryCode, lat, lon, popK]) => ({
    name,
    countryCode,
    lat,
    lon,
    population: popK * 1000,
  }),
);

const regionNames =
  typeof Intl !== 'undefined' && typeof Intl.DisplayNames !== 'undefined'
    ? new Intl.DisplayNames(['en'], { type: 'region' })
    : null;

export function getCountryName(code: string): string {
  if (!code) return 'Unknown';
  try {
    return regionNames?.of(code.toUpperCase()) ?? code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

export function getCountryFlag(code: string): string {
  if (!code || code.length !== 2) return '';
  const upper = code.toUpperCase();
  const base = 0x1f1e6 - 65;
  return String.fromCodePoint(upper.charCodeAt(0) + base, upper.charCodeAt(1) + base);
}

const DEG_TO_RAD = Math.PI / 180;

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * DEG_TO_RAD) *
      Math.cos(lat2 * DEG_TO_RAD) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Names travelers actually use, instead of the largest municipality in the same city. */
const CANONICAL_CITY: Record<string, { name: string; lat: number; lon: number; population: number }> = {
  'PH|Quezon City': { name: 'Manila', lat: 14.604, lon: 120.982, population: 1_600_000 },
  'PH|Caloocan City': { name: 'Manila', lat: 14.604, lon: 120.982, population: 1_600_000 },
  'PH|Makati City': { name: 'Manila', lat: 14.604, lon: 120.982, population: 1_600_000 },
  'PH|Mandaluyong City': { name: 'Manila', lat: 14.604, lon: 120.982, population: 1_600_000 },
  'PH|Pasay': { name: 'Manila', lat: 14.604, lon: 120.982, population: 1_600_000 },
  'PH|Pasig City': { name: 'Manila', lat: 14.604, lon: 120.982, population: 1_600_000 },
  'PH|Taguig': { name: 'Manila', lat: 14.604, lon: 120.982, population: 1_600_000 },
  'PH|Las Piñas': { name: 'Manila', lat: 14.604, lon: 120.982, population: 1_600_000 },
  'PH|Navotas': { name: 'Manila', lat: 14.604, lon: 120.982, population: 1_600_000 },
  'PH|San Juan': { name: 'Manila', lat: 14.604, lon: 120.982, population: 1_600_000 },
  'PH|Parañaque': { name: 'Manila', lat: 14.604, lon: 120.982, population: 1_600_000 },
  'PH|Muntinlupa': { name: 'Manila', lat: 14.604, lon: 120.982, population: 1_600_000 },
  'PH|Marikina': { name: 'Manila', lat: 14.604, lon: 120.982, population: 1_600_000 },
  'PH|Valenzuela': { name: 'Manila', lat: 14.604, lon: 120.982, population: 1_600_000 },
  'PH|Malabon': { name: 'Manila', lat: 14.604, lon: 120.982, population: 1_600_000 },
  'PH|Santol': { name: 'Angeles', lat: 15.15, lon: 120.583, population: 299_000 },
  'PH|Angeles City': { name: 'Angeles', lat: 15.15, lon: 120.583, population: 299_000 },
  'PH|Mabalacat City': { name: 'Angeles', lat: 15.15, lon: 120.583, population: 299_000 },
};

function canonicalCity(city: MajorCity): MajorCity {
  const hit = CANONICAL_CITY[`${city.countryCode}|${city.name}`];
  if (!hit) return city;
  return {
    name: hit.name,
    countryCode: city.countryCode,
    lat: hit.lat,
    lon: hit.lon,
    population: hit.population,
  };
}

/**
 * Snap a coordinate to the city a traveler would name:
 * - A town you are actually in (within 12 km) is kept when the big metro center is
 *   farther than 18 km, so Hội An stays Hội An instead of folding into Da Nang.
 * - Otherwise snap to the largest city within 35 km (50 km fallback).
 * - Metro Manila municipalities become Manila, and Santol / Mabalacat become Angeles.
 * - Far from any major city, snap to the nearest town (Sa Pa, not a city across the border).
 */
export function findNearestMajorCity(
  lat: number,
  lon: number,
  minPopulation: number,
): MajorCity {
  const METRO_RADIUS_KM = 35;
  const MAJOR_FALLBACK_KM = 50;
  const LOCAL_PREF_KM = 20;
  const CLOSE_KM = 12;
  const KEEP_LOCAL_IF_MAJOR_BEYOND_KM = 18;

  let bestMajorInMetro: MajorCity | null = null;
  let bestMajorDist = Infinity;
  let nearestMajor: MajorCity | null = null;
  let nearestMajorDist = Infinity;

  let bestClose: MajorCity | null = null;
  let bestLocal: MajorCity | null = null;
  let nearestAny: MajorCity = ALL_CITIES[0];
  let nearestAnyDist = Infinity;

  for (let i = 0; i < ALL_CITIES.length; i++) {
    const city = ALL_CITIES[i];
    const dLat = Math.abs(city.lat - lat);
    if (nearestAnyDist < 200 && dLat > 3) continue;

    const dist = haversineKm(lat, lon, city.lat, city.lon);

    if (dist < nearestAnyDist) {
      nearestAnyDist = dist;
      nearestAny = city;
    }
    if (dist <= CLOSE_KM && (!bestClose || city.population > bestClose.population)) {
      bestClose = city;
    }
    if (dist <= LOCAL_PREF_KM && (!bestLocal || city.population > bestLocal.population)) {
      bestLocal = city;
    }

    if (city.population >= minPopulation) {
      if (dist <= METRO_RADIUS_KM) {
        // Most populous wins; equal population keeps the closer city (Angeles over Santol).
        if (
          !bestMajorInMetro ||
          city.population > bestMajorInMetro.population ||
          (city.population === bestMajorInMetro.population && dist < bestMajorDist)
        ) {
          bestMajorInMetro = city;
          bestMajorDist = dist;
        }
      }
      if (dist < nearestMajorDist) {
        nearestMajorDist = dist;
        nearestMajor = city;
      }
    }
  }

  if (bestClose && bestMajorDist > KEEP_LOCAL_IF_MAJOR_BEYOND_KM) {
    return canonicalCity(bestClose);
  }
  if (bestMajorInMetro) return canonicalCity(bestMajorInMetro);
  if (nearestMajor && nearestMajorDist <= MAJOR_FALLBACK_KM) return canonicalCity(nearestMajor);
  if (bestLocal) return canonicalCity(bestLocal);
  return canonicalCity(nearestAny);
}

function toIsoDate(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseLocalDateStart(iso: string): number | null {
  if (!iso) return null;
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0).getTime();
}

function parseLocalDateEnd(iso: string): number | null {
  if (!iso) return null;
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999).getTime();
}

interface RawCluster {
  latSum: number;
  lonSum: number;
  count: number;
  startDate: number;
  endDate: number;
}

export function buildTravelData(
  points: PhotoPoint[],
  options: {
    minPopulation: number;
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
  if (points.length === 0) {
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

  const sorted = [...points].sort((a, b) => a.timestamp - b.timestamp);
  const minDate = toIsoDate(sorted[0].timestamp);
  const maxDate = toIsoDate(sorted[sorted.length - 1].timestamp);

  const yearSet = new Set<string>();
  for (const pt of sorted) {
    yearSet.add(String(new Date(pt.timestamp).getFullYear()));
  }
  const years = Array.from(yearSet).sort((a, b) => Number(b) - Number(a));

  const fromMs = parseLocalDateStart(options.dateFrom);
  const toMs = parseLocalDateEnd(options.dateTo);

  // Cluster nearby points, but keep towns ~20 km apart (Da Nang vs Hội An) as separate stops.
  // Consecutive stops that snap to the same city are merged again below.
  const FIVE_DAYS_MS = 5 * 24 * 60 * 60 * 1000;
  const CLUSTER_RADIUS_KM = 18;

  const clusterPoints = (pts: PhotoPoint[]) => {
    const clusters: RawCluster[] = [];
    for (const pt of pts) {
      const last = clusters[clusters.length - 1];
      if (last && pt.timestamp - last.endDate <= FIVE_DAYS_MS) {
        const cLat = last.latSum / last.count;
        const cLon = last.lonSum / last.count;
        if (haversineKm(cLat, cLon, pt.lat, pt.lon) <= CLUSTER_RADIUS_KM) {
          last.latSum += pt.lat;
          last.lonSum += pt.lon;
          last.count += 1;
          last.endDate = pt.timestamp;
          continue;
        }
      }
      clusters.push({
        latSum: pt.lat,
        lonSum: pt.lon,
        count: 1,
        startDate: pt.timestamp,
        endDate: pt.timestamp,
      });
    }
    return clusters.map((c) => {
      const city = findNearestMajorCity(
        c.latSum / c.count,
        c.lonSum / c.count,
        options.minPopulation,
      );
      return {
        cluster: c,
        city,
        cityKey: `${city.name}|${city.countryCode}`,
      };
    });
  };

  // Compute allCityOptions from the full dataset so the "Hide home city" dropdown stays stable
  const allMapped = clusterPoints(sorted);
  const cityCounts = new Map<string, { label: string; count: number }>();
  for (const item of allMapped) {
    const prev = cityCounts.get(item.cityKey);
    if (prev) {
      prev.count += item.cluster.count;
    } else {
      cityCounts.set(item.cityKey, {
        label: `${item.city.name}, ${item.city.countryCode}`,
        count: item.cluster.count,
      });
    }
  }

  const allCityOptions = Array.from(cityCounts.entries())
    .map(([key, v]) => ({ key, label: v.label, photoCount: v.count }))
    .sort((a, b) => b.photoCount - a.photoCount);

  const detectedHomeCityKey = allCityOptions[0]?.key ?? null;

  // Apply date range filter to points, then cluster and snap
  const dateFilteredPoints = sorted.filter((pt) => {
    if (fromMs !== null && pt.timestamp < fromMs) return false;
    if (toMs !== null && pt.timestamp > toMs) return false;
    return true;
  });

  const mapped = clusterPoints(dateFilteredPoints).filter(
    (item) => !options.homeCityKey || item.cityKey !== options.homeCityKey,
  );

  // Merge consecutive clusters that snapped to the same city within 5 days
  const rawVisits: CityVisit[] = [];

  for (const item of mapped) {
    const last = rawVisits[rawVisits.length - 1];
    if (
      last &&
      last.cityKey === item.cityKey &&
      item.cluster.startDate - last.endDate <= FIVE_DAYS_MS
    ) {
      last.endDate = Math.max(last.endDate, item.cluster.endDate);
      last.photoCount += item.cluster.count;
      last.days = Math.max(
        1,
        Math.round((last.endDate - last.startDate) / (24 * 60 * 60 * 1000)) + 1,
      );
    } else {
      const days = Math.max(
        1,
        Math.round(
          (item.cluster.endDate - item.cluster.startDate) / (24 * 60 * 60 * 1000),
        ) + 1,
      );
      rawVisits.push({
        id: `${item.cityKey}-${item.cluster.startDate}`,
        cityKey: item.cityKey,
        cityName: item.city.name,
        countryCode: item.city.countryCode,
        countryName: getCountryName(item.city.countryCode),
        lat: item.city.lat,
        lon: item.city.lon,
        startDate: item.cluster.startDate,
        endDate: item.cluster.endDate,
        photoCount: item.cluster.count,
        days,
      });
    }
  }

  // Clean GPS/timezone flight bounce-backs (A -> B -> A within 24h) and brief same-day
  // transit pass-throughs (A -> T -> C where T is < 3h and <= 2 points on a travel day)
  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  const THREE_HOURS_MS = 3 * 60 * 60 * 1000;
  const cleaned = [...rawVisits];
  let changed = true;

  while (changed) {
    changed = false;
    for (let i = 1; i < cleaned.length - 1; i++) {
      const prev = cleaned[i - 1];
      const cur = cleaned[i];
      const next = cleaned[i + 1];
      const curDuration = cur.endDate - cur.startDate;
      const gapAcross = next.startDate - prev.endDate;

      // Case 1: Impossible / ghost bounce-back A -> B -> A on the same travel day
      if (
        prev.cityKey === next.cityKey &&
        cur.cityKey !== prev.cityKey &&
        gapAcross <= ONE_DAY_MS &&
        curDuration <= 6 * 60 * 60 * 1000 &&
        (cur.photoCount <= 3 || haversineKm(prev.lat, prev.lon, cur.lat, cur.lon) > 300)
      ) {
        prev.endDate = Math.max(prev.endDate, next.endDate);
        prev.photoCount += next.photoCount;
        prev.days = Math.max(1, Math.round((prev.endDate - prev.startDate) / ONE_DAY_MS) + 1);
        cleaned.splice(i, 2);
        changed = true;
        break;
      }

      // Case 2: Brief pass-through transit stop A -> T -> C (< 3h, <= 2 points) on a travel day
      if (
        prev.cityKey !== next.cityKey &&
        gapAcross <= ONE_DAY_MS &&
        curDuration < THREE_HOURS_MS &&
        cur.photoCount <= 2
      ) {
        cleaned.splice(i, 1);
        changed = true;
        break;
      }
    }
  }

  // Recompute distances and photo count on the cleaned chronological visits
  const visits: CityVisit[] = [];
  let filteredPhotoCount = 0;
  let totalDistanceKm = 0;

  for (const v of cleaned) {
    const prev = visits[visits.length - 1];
    const distFromPrev = prev
      ? Math.round(haversineKm(prev.lat, prev.lon, v.lat, v.lon))
      : undefined;
    if (distFromPrev) totalDistanceKm += distFromPrev;
    filteredPhotoCount += v.photoCount;
    visits.push({
      ...v,
      distanceFromPrevKm: distFromPrev,
    });
  }

  // Aggregate per-city summaries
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
      const cityObj = mapped.find((m) => m.cityKey === v.cityKey)?.city;
      cityMap.set(v.cityKey, {
        cityKey: v.cityKey,
        cityName: v.cityName,
        countryCode: v.countryCode,
        countryName: v.countryName,
        lat: v.lat,
        lon: v.lon,
        population: cityObj?.population ?? 0,
        visitCount: 1,
        totalDays: v.days,
        photoCount: v.photoCount,
        firstVisit: v.startDate,
        lastVisit: v.endDate,
      });
    }
  }

  const cities = Array.from(cityMap.values()).sort((a, b) => b.lastVisit - a.lastVisit);

  // Aggregate per-country summaries
  const countryMap = new Map<string, CountrySummary>();
  for (const c of cities) {
    const existing = countryMap.get(c.countryCode);
    if (existing) {
      existing.cityCount += 1;
      existing.visitCount += c.visitCount;
      existing.photoCount += c.photoCount;
      existing.cities.push(c.cityName);
    } else {
      countryMap.set(c.countryCode, {
        countryCode: c.countryCode,
        countryName: c.countryName,
        cityCount: 1,
        visitCount: c.visitCount,
        photoCount: c.photoCount,
        cities: [c.cityName],
      });
    }
  }

  const countries = Array.from(countryMap.values()).sort(
    (a, b) => b.cityCount - a.cityCount || b.visitCount - a.visitCount,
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
