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

export function findNearestMajorCity(
  lat: number,
  lon: number,
  minPopulation: number,
): MajorCity {
  let best: MajorCity = ALL_CITIES[0];
  let bestScore = Infinity;

  for (let i = 0; i < ALL_CITIES.length; i++) {
    const city = ALL_CITIES[i];
    if (city.population < minPopulation) continue;

    // Fast bounding-box pre-filter (~5 degrees) once we have a reasonable match
    const dLat = Math.abs(city.lat - lat);
    if (bestScore < 500 && dLat > 6) continue;

    const dist = haversineKm(lat, lon, city.lat, city.lon);
    if (dist < bestScore) {
      bestScore = dist;
      best = city;
    }
  }

  return best;
}

export function buildTravelData(
  points: PhotoPoint[],
  options: {
    minPopulation: number;
    homeCityKey: string | null;
    yearFilter: string;
  },
): {
  visits: CityVisit[];
  cities: CitySummary[];
  countries: CountrySummary[];
  totalDistanceKm: number;
  years: string[];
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
      detectedHomeCityKey: null,
      allCityOptions: [],
    };
  }

  const sorted = [...points].sort((a, b) => a.timestamp - b.timestamp);

  // Map every photo to its nearest major city
  const mapped = sorted.map((pt) => {
    const city = findNearestMajorCity(pt.lat, pt.lon, options.minPopulation);
    const cityKey = `${city.name}|${city.countryCode}`;
    return { pt, city, cityKey };
  });

  // Count photos per city before filtering so we can offer home-city exclusion
  const cityCounts = new Map<string, { label: string; count: number }>();
  const yearSet = new Set<string>();
  for (const item of mapped) {
    yearSet.add(String(new Date(item.pt.timestamp).getFullYear()));
    const prev = cityCounts.get(item.cityKey);
    if (prev) {
      prev.count += 1;
    } else {
      cityCounts.set(item.cityKey, {
        label: `${item.city.name}, ${item.city.countryCode}`,
        count: 1,
      });
    }
  }

  const allCityOptions = Array.from(cityCounts.entries())
    .map(([key, v]) => ({ key, label: v.label, photoCount: v.count }))
    .sort((a, b) => b.photoCount - a.photoCount);

  const detectedHomeCityKey = allCityOptions[0]?.key ?? null;
  const years = Array.from(yearSet).sort((a, b) => Number(b) - Number(a));

  // Filter by year and optional home city
  const filtered = mapped.filter((item) => {
    if (options.homeCityKey && item.cityKey === options.homeCityKey) return false;
    if (options.yearFilter !== 'all') {
      const y = String(new Date(item.pt.timestamp).getFullYear());
      if (y !== options.yearFilter) return false;
    }
    return true;
  });

  // Group into chronological visits (new visit if city changes OR gap > 5 days)
  const FIVE_DAYS_MS = 5 * 24 * 60 * 60 * 1000;
  const visits: CityVisit[] = [];

  for (const item of filtered) {
    const last = visits[visits.length - 1];
    if (
      last &&
      last.cityKey === item.cityKey &&
      item.pt.timestamp - last.endDate <= FIVE_DAYS_MS
    ) {
      last.endDate = item.pt.timestamp;
      last.photoCount += 1;
      last.days = Math.max(
        1,
        Math.round((last.endDate - last.startDate) / (24 * 60 * 60 * 1000)) + 1,
      );
    } else {
      const distFromPrev = last
        ? Math.round(haversineKm(last.lat, last.lon, item.city.lat, item.city.lon))
        : undefined;
      visits.push({
        id: `${item.cityKey}-${item.pt.timestamp}`,
        cityKey: item.cityKey,
        cityName: item.city.name,
        countryCode: item.city.countryCode,
        countryName: getCountryName(item.city.countryCode),
        lat: item.city.lat,
        lon: item.city.lon,
        startDate: item.pt.timestamp,
        endDate: item.pt.timestamp,
        photoCount: 1,
        days: 1,
        distanceFromPrevKm: distFromPrev,
      });
    }
  }

  let totalDistanceKm = 0;
  for (const v of visits) {
    if (v.distanceFromPrevKm) totalDistanceKm += v.distanceFromPrevKm;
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
    detectedHomeCityKey,
    allCityOptions,
  };
}
