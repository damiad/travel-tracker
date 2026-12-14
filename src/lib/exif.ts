import exifr from 'exifr';
import type { PhotoPoint, ProcessingProgress } from '../types';

const IMAGE_EXT_RE = /\.(jpe?g|heic|heif|png|webp|tiff?)$/i;

export async function extractPhotoPoints(
  files: File[],
  onProgress?: (progress: ProcessingProgress) => void,
): Promise<{ points: PhotoPoint[]; skipped: number }> {
  const imageFiles = files.filter(
    (f) => f.type.startsWith('image/') || IMAGE_EXT_RE.test(f.name),
  );

  const total = imageFiles.length;
  const points: PhotoPoint[] = [];
  let processed = 0;
  let skipped = 0;

  onProgress?.({
    total,
    processed: 0,
    withGps: 0,
    skipped: 0,
    isProcessing: true,
  });

  const BATCH_SIZE = 24;

  for (let i = 0; i < imageFiles.length; i += BATCH_SIZE) {
    const batch = imageFiles.slice(i, i + BATCH_SIZE);

    const results = await Promise.all(
      batch.map(async (file) => {
        try {
          const data = await exifr.parse(file, {
            gps: true,
            tiff: true,
            exif: true,
            pick: ['DateTimeOriginal', 'CreateDate', 'ModifyDate', 'latitude', 'longitude'],
          });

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
        } catch {
          return null;
        }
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

  return { points, skipped };
}
