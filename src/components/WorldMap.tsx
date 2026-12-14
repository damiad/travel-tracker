import { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { CitySummary, CityVisit } from '../types';
import { getCountryFlag } from '../lib/geo';

interface WorldMapProps {
  cities: CitySummary[];
  visits: CityVisit[];
  selectedCityKey: string | null;
  onSelectCity: (cityKey: string) => void;
  showRoute: boolean;
}

function formatShortDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
  });
}

function createPopupElement(city: CitySummary): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.minWidth = '160px';

  const title = document.createElement('div');
  title.style.fontWeight = '600';
  title.style.fontSize = '14px';
  title.style.marginBottom = '2px';
  title.textContent = `${getCountryFlag(city.countryCode)} ${city.cityName}`;
  wrap.appendChild(title);

  const sub = document.createElement('div');
  sub.style.color = '#94a3b8';
  sub.style.fontSize = '12px';
  sub.style.marginBottom = '6px';
  sub.textContent = city.countryName;
  wrap.appendChild(sub);

  const meta = document.createElement('div');
  meta.style.fontSize = '12px';
  meta.style.color = '#cbd5e1';
  meta.textContent = `${city.visitCount} ${city.visitCount === 1 ? 'visit' : 'visits'} · ${city.totalDays}d · ${city.photoCount} photos`;
  wrap.appendChild(meta);

  const dates = document.createElement('div');
  dates.style.fontSize = '11px';
  dates.style.color = '#64748b';
  dates.style.marginTop = '4px';
  dates.textContent =
    city.firstVisit === city.lastVisit
      ? formatShortDate(city.firstVisit)
      : `${formatShortDate(city.firstVisit)} – ${formatShortDate(city.lastVisit)}`;
  wrap.appendChild(dates);

  return wrap;
}

export function WorldMap({
  cities,
  visits,
  selectedCityKey,
  onSelectCity,
  showRoute,
}: WorldMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const markersRef = useRef<Map<string, L.CircleMarker>>(new Map());

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [25, 15],
      zoom: 2,
      minZoom: 2,
      maxZoom: 12,
      worldCopyJump: true,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', {
      attribution: '&copy; OpenStreetMap &copy; CARTO',
      subdomains: 'abcd',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();
    markersRef.current.clear();

    if (showRoute && visits.length > 1) {
      const coords: L.LatLngExpression[] = visits.map((v) => [v.lat, v.lon]);
      L.polyline(coords, {
        color: '#38bdf8',
        weight: 2,
        opacity: 0.45,
        dashArray: '5, 7',
      }).addTo(group);
    }

    const bounds: L.LatLngExpression[] = [];

    for (const city of cities) {
      const isSelected = city.cityKey === selectedCityKey;
      const radius = Math.min(16, 6 + Math.sqrt(city.photoCount) * 0.9);

      const marker = L.circleMarker([city.lat, city.lon], {
        radius: isSelected ? radius + 3 : radius,
        fillColor: isSelected ? '#f59e0b' : '#38bdf8',
        color: isSelected ? '#fef3c7' : '#e0f2fe',
        weight: isSelected ? 2.5 : 1.5,
        opacity: 0.95,
        fillOpacity: isSelected ? 0.95 : 0.78,
      });

      marker.bindPopup(createPopupElement(city));
      marker.on('click', () => onSelectCity(city.cityKey));
      marker.addTo(group);
      markersRef.current.set(city.cityKey, marker);
      bounds.push([city.lat, city.lon]);
    }

    if (bounds.length > 0 && !selectedCityKey) {
      map.fitBounds(L.latLngBounds(bounds), { padding: [40, 40], maxZoom: 5 });
    }
  }, [cities, visits, selectedCityKey, onSelectCity, showRoute]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedCityKey) return;
    const city = cities.find((c) => c.cityKey === selectedCityKey);
    if (!city) return;

    map.flyTo([city.lat, city.lon], Math.max(map.getZoom(), 5), {
      duration: 0.75,
    });
    const marker = markersRef.current.get(selectedCityKey);
    if (marker) {
      marker.openPopup();
    }
  }, [selectedCityKey, cities]);

  return (
    <div className="relative h-[380px] sm:h-[440px] w-full overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 shadow-lg">
      <div ref={containerRef} className="h-full w-full" />
      {cities.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px]">
          <p className="rounded-xl border border-slate-800 bg-slate-900/90 px-4 py-2.5 text-sm text-slate-300">
            Drop iPhone photos below to map your journey
          </p>
        </div>
      )}
    </div>
  );
}
