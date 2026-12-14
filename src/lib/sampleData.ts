import type { PhotoPoint } from '../types';

interface SampleTrip {
  lat: number;
  lon: number;
  start: string;
  days: number;
  photos: number;
}

const SAMPLE_TRIPS: SampleTrip[] = [
  { lat: 25.2048, lon: 55.2708, start: '2024-01-12', days: 4, photos: 28 }, // Dubai
  { lat: 48.8566, lon: 2.3522, start: '2024-03-08', days: 5, photos: 42 }, // Paris
  { lat: 41.3874, lon: 2.1686, start: '2024-03-14', days: 4, photos: 35 }, // Barcelona
  { lat: 35.6762, lon: 139.6503, start: '2024-05-18', days: 6, photos: 64 }, // Tokyo
  { lat: 35.0116, lon: 135.7681, start: '2024-05-25', days: 4, photos: 48 }, // Kyoto
  { lat: 51.5074, lon: -0.1278, start: '2024-08-03', days: 5, photos: 39 }, // London
  { lat: 40.7128, lon: -74.006, start: '2024-10-11', days: 6, photos: 51 }, // New York
  { lat: 41.9028, lon: 12.4964, start: '2025-02-14', days: 4, photos: 33 }, // Rome
  { lat: 38.7223, lon: -9.1393, start: '2025-06-05', days: 5, photos: 44 }, // Lisbon
  { lat: 1.3521, lon: 103.8198, start: '2025-09-19', days: 4, photos: 29 }, // Singapore
  { lat: -33.8688, lon: 151.2093, start: '2025-09-24', days: 6, photos: 57 }, // Sydney
  { lat: 48.8584, lon: 2.2945, start: '2026-04-02', days: 3, photos: 24 }, // Paris (2nd visit)
];

export function generateSamplePoints(): PhotoPoint[] {
  const points: PhotoPoint[] = [];
  let idx = 0;

  for (const trip of SAMPLE_TRIPS) {
    const startMs = new Date(`${trip.start}T10:00:00Z`).getTime();
    const spanMs = Math.max(1, trip.days - 1) * 24 * 60 * 60 * 1000;

    for (let i = 0; i < trip.photos; i++) {
      const frac = trip.photos === 1 ? 0 : i / (trip.photos - 1);
      // Small deterministic jitter around the city center (~1-3 km)
      const jitterLat = Math.sin(idx * 12.9898) * 0.02;
      const jitterLon = Math.cos(idx * 78.233) * 0.02;
      points.push({
        id: `sample-${idx}`,
        lat: trip.lat + jitterLat,
        lon: trip.lon + jitterLon,
        timestamp: Math.round(startMs + frac * spanMs),
        fileName: `IMG_${1000 + idx}.HEIC`,
      });
      idx += 1;
    }
  }

  return points;
}
