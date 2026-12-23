export interface PhotoPoint {
  id: string;
  lat: number;
  lon: number;
  timestamp: number; // ms since epoch
  fileName?: string;
}

export interface MajorCity {
  name: string;
  countryCode: string;
  lat: number;
  lon: number;
  population: number;
}

export interface CityVisit {
  id: string;
  cityKey: string;
  cityName: string;
  countryCode: string;
  countryName: string;
  lat: number;
  lon: number;
  startDate: number;
  endDate: number;
  photoCount: number;
  days: number;
  distanceFromPrevKm?: number;
}

export interface CitySummary {
  cityKey: string;
  cityName: string;
  countryCode: string;
  countryName: string;
  lat: number;
  lon: number;
  population: number;
  visitCount: number;
  totalDays: number;
  photoCount: number;
  firstVisit: number;
  lastVisit: number;
}

export interface CountrySummary {
  countryCode: string;
  countryName: string;
  cityCount: number;
  visitCount: number;
  totalDays: number;
  photoCount: number;
  cities: string[];
}

export interface ProcessingProgress {
  total: number;
  processed: number;
  withGps: number;
  skipped: number;
  isProcessing: boolean;
}
