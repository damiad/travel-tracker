import type { PhotoPoint } from '../types';
import type { VisitedMapCity } from './visitedMap';

const STORAGE_KEY = 'travel-tracker-points-v1';
const SAMPLE_FLAG_KEY = 'travel-tracker-is-sample-v1';
const VISITED_MAP_KEY = 'travel-tracker-visited-map-v1';

export function loadSavedPoints(): { points: PhotoPoint[]; isSample: boolean } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const isSample = localStorage.getItem(SAMPLE_FLAG_KEY) === 'true';
    return { points: parsed as PhotoPoint[], isSample };
  } catch {
    return null;
  }
}

export function savePoints(points: PhotoPoint[], isSample: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(points));
    localStorage.setItem(SAMPLE_FLAG_KEY, String(isSample));
    localStorage.removeItem(VISITED_MAP_KEY);
  } catch {
    // Ignore quota errors on very large libraries
  }
}

export function loadSavedVisitedMap(): VisitedMapCity[] | null {
  try {
    const raw = localStorage.getItem(VISITED_MAP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    return parsed as VisitedMapCity[];
  } catch {
    return null;
  }
}

export function saveVisitedMap(cities: VisitedMapCity[]): void {
  try {
    localStorage.setItem(VISITED_MAP_KEY, JSON.stringify(cities));
  } catch {
    // Ignore quota errors
  }
}

export function clearSavedPoints(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(SAMPLE_FLAG_KEY);
    localStorage.removeItem(VISITED_MAP_KEY);
  } catch {
    // Ignore
  }
}
