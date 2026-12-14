import type { PhotoPoint } from '../types';

const STORAGE_KEY = 'travel-tracker-points-v1';
const SAMPLE_FLAG_KEY = 'travel-tracker-is-sample-v1';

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
  } catch {
    // Ignore quota errors on very large libraries
  }
}

export function clearSavedPoints(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(SAMPLE_FLAG_KEY);
  } catch {
    // Ignore
  }
}
