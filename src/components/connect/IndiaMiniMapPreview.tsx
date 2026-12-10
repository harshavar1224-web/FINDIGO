import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { INDIA_BOUNDS } from '../../types/reclaim.ts';

interface IndiaMiniMapPreviewProps {
  latitude: number;
  longitude: number;
  label?: string;
  heightClass?: string;
}

export function IndiaMiniMapPreview({
  latitude,
  longitude,
  label,
  heightClass = 'h-40',
}: IndiaMiniMapPreviewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.CircleMarker | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const bounds = L.latLngBounds(
      [INDIA_BOUNDS.south, INDIA_BOUNDS.west],
      [INDIA_BOUNDS.north, INDIA_BOUNDS.east]
    );

    const map = L.map(el, {
      center: [latitude, longitude],
      zoom: 15,
      minZoom: 4,
      maxZoom: 18,
      maxBounds: bounds,
      maxBoundsViscosity: 1.0,
      zoomControl: true,
      attributionControl: false,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
    }).addTo(map);

    const marker = L.circleMarker([latitude, longitude], {
      radius: 9,
      color: '#FFFFFF',
      weight: 3,
      fillColor: '#1A2D42',
      fillOpacity: 1,
    }).addTo(map);

    if (label) {
      marker.bindTooltip(label, { direction: 'top', offset: [0, -8] });
    }

    mapRef.current = map;
    markerRef.current = marker;

    const observer = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker) return;
    marker.setLatLng([latitude, longitude]);
    if (label) {
      marker.unbindTooltip();
      marker.bindTooltip(label, { direction: 'top', offset: [0, -8] });
    }
    map.setView([latitude, longitude], map.getZoom(), { animate: true });
  }, [latitude, longitude, label]);

  return (
    <div
      ref={containerRef}
      className={`w-full ${heightClass} rounded-xl overflow-hidden border border-[#C5CDD1] bg-[#D4D8DD]/40`}
    />
  );
}
