import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  APIProvider,
  Map as GoogleMapComponent,
  MapCameraChangedEvent,
} from '@vis.gl/react-google-maps';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Compass,
  Crosshair,
  Layers,
  Loader2,
  MapPin,
  Minus,
  Plus,
  RotateCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  INDIA_BOUNDS,
  INDIA_DEFAULT_CENTER,
  isIndiaCountry,
  isWithinIndia,
  type GeoLocationDetails,
} from '../../types/reclaim.ts';
import { apiRequest } from '../../lib/api.ts';

interface LiveMapLocationPickerProps {
  initialLat?: number | null;
  initialLng?: number | null;
  initialAddress?: string;
  onConfirm: (location: GeoLocationDetails) => void;
  onClose: () => void;
}

export type MapLayerType = 'roadmap' | 'satellite' | '3d-satellite';

interface Suggestion {
  placeId: string;
  description: string;
  mainText: string;
  secondaryText: string;
}

function getSavedDefaultLayer(): MapLayerType {
  if (typeof window === 'undefined') return 'roadmap';
  const saved = window.localStorage.getItem('findigo_map_layer');
  if (saved === 'satellite' || saved === '3d-satellite' || saved === 'roadmap') {
    return saved;
  }
  return 'roadmap';
}

function clampToIndiaBounds(lat: number, lng: number): { lat: number; lng: number } {
  return {
    lat: Math.min(INDIA_BOUNDS.north, Math.max(INDIA_BOUNDS.south, lat)),
    lng: Math.min(INDIA_BOUNDS.east, Math.max(INDIA_BOUNDS.west, lng)),
  };
}

interface LeafletIndiaMapProps {
  center: { lat: number; lng: number };
  zoom: number;
  layer: MapLayerType;
  tilt: number;
  onPanStart: () => void;
  onCameraSync: (lat: number, lng: number, zoom: number) => void;
}

function LeafletIndiaMap({
  center,
  zoom,
  layer,
  tilt,
  onPanStart,
  onCameraSync,
}: LeafletIndiaMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.TileLayer | null>(null);
  const labelLayerRef = useRef<L.TileLayer | null>(null);
  const isInternalMoveRef = useRef(false);

  const onPanStartRef = useRef(onPanStart);
  const onCameraSyncRef = useRef(onCameraSync);
  onPanStartRef.current = onPanStart;
  onCameraSyncRef.current = onCameraSync;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const indiaBounds = L.latLngBounds(
      [INDIA_BOUNDS.south, INDIA_BOUNDS.west],
      [INDIA_BOUNDS.north, INDIA_BOUNDS.east]
    );

    const map = L.map(el, {
      center: [center.lat, center.lng],
      zoom,
      minZoom: 4,
      maxZoom: 19,
      maxBounds: indiaBounds,
      maxBoundsViscosity: 1.0,
      zoomControl: false,
      attributionControl: true,
    });

    map.attributionControl.setPrefix(false);

    map.on('movestart', () => {
      if (!isInternalMoveRef.current) {
        onPanStartRef.current();
      }
    });

    map.on('moveend', () => {
      if (isInternalMoveRef.current) {
        isInternalMoveRef.current = false;
        return;
      }
      const c = map.getCenter();
      const clamped = clampToIndiaBounds(c.lat, c.lng);
      onCameraSyncRef.current(clamped.lat, clamped.lng, map.getZoom());
    });

    mapRef.current = map;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      baseLayerRef.current = null;
      labelLayerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update tile layers cleanly when switching Standard / Satellite / 3D Satellite
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (baseLayerRef.current) {
      map.removeLayer(baseLayerRef.current);
      baseLayerRef.current = null;
    }
    if (labelLayerRef.current) {
      map.removeLayer(labelLayerRef.current);
      labelLayerRef.current = null;
    }

    if (layer === 'roadmap') {
      baseLayerRef.current = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(map);
    } else {
      baseLayerRef.current = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          maxZoom: 19,
          attribution: '&copy; Esri &amp; OpenStreetMap',
        }
      ).addTo(map);

      labelLayerRef.current = L.tileLayer(
        'https://{s}.basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}{r}.png',
        {
          maxZoom: 19,
          subdomains: 'abcd',
          opacity: 0.9,
        }
      ).addTo(map);
    }
  }, [layer]);

  // Sync external center / zoom updates (search selection, GPS jump, zoom buttons)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const currentCenter = map.getCenter();
    const currentZoom = map.getZoom();
    const dist = Math.hypot(currentCenter.lat - center.lat, currentCenter.lng - center.lng);

    if (dist > 0.0001 || Math.abs(currentZoom - zoom) > 0.1) {
      isInternalMoveRef.current = true;
      map.setView([center.lat, center.lng], zoom, { animate: true });
    }
  }, [center.lat, center.lng, zoom]);

  return (
    <div
      className="w-full h-full transition-transform duration-300"
      style={
        tilt > 0
          ? { transform: 'perspective(1200px) rotateX(12deg) scale(1.04)' }
          : undefined
      }
    >
      <div ref={containerRef} className="w-full h-full z-0" />
    </div>
  );
}

export function LiveMapLocationPicker({
  initialLat,
  initialLng,
  initialAddress,
  onConfirm,
  onClose,
}: LiveMapLocationPickerProps) {
  const apiKey =
    import.meta.env.VITE_GOOGLE_MAPS_API_KEY ||
    (typeof window !== 'undefined'
      ? (window as unknown as { GOOGLE_MAPS_API_KEY?: string }).GOOGLE_MAPS_API_KEY
      : '');

  const isKeyValid = Boolean(apiKey && apiKey !== 'MY_GOOGLE_MAPS_API_KEY');

  const hasValidInitialPoint =
    typeof initialLat === 'number' &&
    typeof initialLng === 'number' &&
    !isNaN(initialLat) &&
    !isNaN(initialLng) &&
    isWithinIndia(initialLat, initialLng);

  const startCenter = hasValidInitialPoint
    ? { lat: initialLat as number, lng: initialLng as number }
    : { ...INDIA_DEFAULT_CENTER };

  const initialLayer = getSavedDefaultLayer();
  const [center, setCenter] = useState(startCenter);
  const [zoom, setZoom] = useState(hasValidInitialPoint ? 16 : 5);
  const [tilt, setTilt] = useState(initialLayer === '3d-satellite' ? 60 : 0);
  const [heading, setHeading] = useState(initialLayer === '3d-satellite' ? 35 : 0);
  const [layer, setLayer] = useState<MapLayerType>(initialLayer);
  const [isPinLifted, setIsPinLifted] = useState(false);

  const [locationDetails, setLocationDetails] = useState<GeoLocationDetails>({
    latitude: startCenter.lat,
    longitude: startCenter.lng,
    formattedAddress: hasValidInitialPoint
      ? initialAddress || 'Finding selected address...'
      : 'Finding selected address...',
    placeName: hasValidInitialPoint ? initialAddress?.split(',')[0] || 'India' : 'India',
    area: '',
    city: '',
    district: '',
    state: '',
    postalCode: '',
    country: 'India',
    timestamp: new Date().toISOString(),
  });
  const [hasValidAddress, setHasValidAddress] = useState(false);
  const [geocodingLoading, setGeocodingLoading] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [locatingUser, setLocatingUser] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);

  const debounceTimerRef = useRef<number | null>(null);
  const searchDebounceRef = useRef<number | null>(null);
  const geocodeSeqRef = useRef(0);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showSuggestions) {
          setShowSuggestions(false);
        } else {
          onClose();
        }
      }
    };
    const onOutsideClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onOutsideClick);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onOutsideClick);
    };
  }, [onClose, showSuggestions]);

  const fetchAddressForCoordinates = useCallback(async (lat: number, lng: number) => {
    const reqSeq = ++geocodeSeqRef.current;

    if (!isWithinIndia(lat, lng)) {
      setIsPinLifted(false);
      setGeocodingLoading(false);
      setHasValidAddress(false);
      setLocationError('Please select a location within India.');
      return;
    }

    setGeocodingLoading(true);
    setLocationError(null);

    try {
      const res = await apiRequest<GeoLocationDetails>(
        `/api/maps/geocode?lat=${lat}&lng=${lng}`
      );
      if (reqSeq !== geocodeSeqRef.current) return;

      if (!isIndiaCountry(res.country, res.countryCode)) {
        setHasValidAddress(false);
        setLocationError('Please select a location within India.');
        return;
      }

      if (!res.formattedAddress || !res.formattedAddress.trim()) {
        setHasValidAddress(false);
        setLocationError('Address unavailable. Please move the pin or search for a location.');
        return;
      }

      setLocationDetails({
        latitude: lat,
        longitude: lng,
        formattedAddress: res.formattedAddress,
        placeName: res.placeName || res.area || res.city || 'Selected Location',
        street: res.street || '',
        area: res.area || '',
        city: res.city || '',
        district: res.district || '',
        state: res.state || '',
        postalCode: res.postalCode || '',
        country: res.country || 'India',
        countryCode: res.countryCode || 'in',
        timestamp: new Date().toISOString(),
      });
      setHasValidAddress(true);
    } catch (err) {
      if (reqSeq !== geocodeSeqRef.current) return;
      const msg =
        err instanceof Error && err.message.includes('India')
          ? 'Please select a location within India.'
          : 'Address unavailable. Please move the pin or search for a location.';
      setHasValidAddress(false);
      setLocationError(msg);
      setLocationDetails((prev) => ({
        ...prev,
        latitude: lat,
        longitude: lng,
        formattedAddress: msg,
        placeName: 'Location Lookup Needed',
        street: '',
        area: '',
        city: '',
        district: '',
        state: '',
        postalCode: '',
      }));
    } finally {
      if (reqSeq === geocodeSeqRef.current) {
        setGeocodingLoading(false);
        setIsPinLifted(false);
      }
    }
  }, []);

  useEffect(() => {
    void fetchAddressForCoordinates(startCenter.lat, startCenter.lng);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scheduleReverseGeocode = useCallback(
    (lat: number, lng: number) => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = window.setTimeout(() => {
        void fetchAddressForCoordinates(lat, lng);
      }, 420);
    },
    [fetchAddressForCoordinates]
  );

  // Google Maps camera listener
  const handleGoogleCameraChange = useCallback(
    (ev: MapCameraChangedEvent) => {
      const clamped = clampToIndiaBounds(ev.detail.center.lat, ev.detail.center.lng);
      setCenter(clamped);
      setZoom(Math.max(4, ev.detail.zoom));
      setIsPinLifted(true);
      scheduleReverseGeocode(clamped.lat, clamped.lng);
    },
    [scheduleReverseGeocode]
  );

  // Leaflet pan/zoom end listener
  const handleLeafletCameraSync = useCallback(
    (lat: number, lng: number, newZoom: number) => {
      setCenter({ lat, lng });
      setZoom(newZoom);
      scheduleReverseGeocode(lat, lng);
    },
    [scheduleReverseGeocode]
  );

  // India-only search autocomplete query
  useEffect(() => {
    if (searchQuery.trim().length < 2) {
      setSuggestions([]);
      setIsSearching(false);
      return;
    }

    if (searchDebounceRef.current) {
      window.clearTimeout(searchDebounceRef.current);
    }

    setIsSearching(true);
    searchDebounceRef.current = window.setTimeout(async () => {
      try {
        const res = await apiRequest<{ predictions: Suggestion[] }>(
          `/api/maps/autocomplete?input=${encodeURIComponent(searchQuery)}&lat=${center.lat}&lng=${center.lng}`
        );
        setSuggestions(res.predictions || []);
        setShowSuggestions(true);
      } catch {
        setSuggestions([]);
      } finally {
        setIsSearching(false);
      }
    }, 320);

    return () => {
      if (searchDebounceRef.current) {
        window.clearTimeout(searchDebounceRef.current);
      }
    };
  }, [searchQuery, center.lat, center.lng]);

  const handleSelectSuggestion = async (s: Suggestion) => {
    setShowSuggestions(false);
    setSearchQuery(s.mainText);
    setGeocodingLoading(true);
    setLocationError(null);
    const reqSeq = ++geocodeSeqRef.current;

    try {
      const res = await apiRequest<GeoLocationDetails>(
        `/api/maps/place-details?placeId=${encodeURIComponent(s.placeId)}`
      );
      if (reqSeq !== geocodeSeqRef.current) return;

      if (!isWithinIndia(res.latitude, res.longitude) || !isIndiaCountry(res.country, res.countryCode)) {
        setHasValidAddress(false);
        setLocationError('Please select a location within India.');
        return;
      }

      const newCenter = { lat: res.latitude, lng: res.longitude };
      setCenter(newCenter);
      setZoom(16);
      setLocationDetails({
        ...res,
        country: res.country || 'India',
        countryCode: res.countryCode || 'in',
        timestamp: new Date().toISOString(),
      });
      setHasValidAddress(Boolean(res.formattedAddress));
      setIsPinLifted(false);
    } catch (err) {
      if (reqSeq !== geocodeSeqRef.current) return;
      setHasValidAddress(false);
      setLocationError(
        err instanceof Error
          ? err.message
          : 'Address unavailable. Please move the pin or search for a location.'
      );
    } finally {
      if (reqSeq === geocodeSeqRef.current) {
        setGeocodingLoading(false);
      }
    }
  };

  const handleCurrentLocation = () => {
    if (!navigator.geolocation) {
      setLocationError('Geolocation is not supported by your browser.');
      return;
    }

    setLocatingUser(true);
    setLocationError(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const newLat = pos.coords.latitude;
        const newLng = pos.coords.longitude;
        setLocatingUser(false);
        if (!isWithinIndia(newLat, newLng)) {
          setLocationError('Please select a location within India.');
          return;
        }
        setCenter({ lat: newLat, lng: newLng });
        setZoom(16);
        void fetchAddressForCoordinates(newLat, newLng);
      },
      (err) => {
        setLocatingUser(false);
        if (err.code === 1) {
          setLocationError('Location access was denied. Search for an Indian city or drag the map.');
        } else {
          setLocationError('Unable to detect current location. Please search or pan the map.');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const handleSetLayer = (newLayer: MapLayerType) => {
    setLayer(newLayer);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('findigo_map_layer', newLayer);
    }
    if (newLayer === '3d-satellite') {
      setTilt(60);
      setHeading((prev) => (prev === 0 ? 35 : prev));
      setZoom((z) => Math.max(z, 15));
    } else {
      setTilt(0);
      setHeading(0);
    }
  };

  const rotateCamera = (delta: number) => {
    setHeading((h) => (h + delta + 360) % 360);
  };

  const canConfirm =
    !geocodingLoading &&
    !locationError &&
    hasValidAddress &&
    isWithinIndia(locationDetails.latitude, locationDetails.longitude);

  const subAddressSummary = [
    locationDetails.area,
    locationDetails.city,
    locationDetails.district && locationDetails.district !== locationDetails.city
      ? locationDetails.district
      : '',
    locationDetails.state,
    locationDetails.postalCode ? `PIN ${locationDetails.postalCode}` : '',
    'India',
  ]
    .filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx)
    .join(' · ');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-[#1A2D42]/75 backdrop-blur-md animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-label="India Live Location Map Picker"
    >
      <div className="relative w-full h-full sm:h-[92vh] sm:max-w-6xl sm:rounded-3xl overflow-hidden border border-[#C5CDD1]/40 bg-[#1A2D42] shadow-[0_24px_64px_rgba(26,45,66,0.28)] flex flex-col">
        {/* Top Floating Search & Controls */}
        <div className="absolute top-4 left-4 right-4 z-[450] flex items-center gap-2 pointer-events-none">
          <div ref={searchBoxRef} className="relative flex-1 max-w-xl pointer-events-auto">
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-white/95 backdrop-blur-md border border-[#C5CDD1] shadow-lg">
              <Search className="w-4 h-4 text-[#2E4156] shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onFocus={() => {
                  if (suggestions.length > 0) setShowSuggestions(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && suggestions.length > 0) {
                    e.preventDefault();
                    void handleSelectSuggestion(suggestions[0]);
                  }
                }}
                placeholder="Search any city, area, landmark, college, or PIN in India..."
                className="w-full text-xs sm:text-sm bg-transparent outline-none text-[#1A2D42] placeholder-[#87929B]"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear location search"
                  onClick={() => {
                    setSearchQuery('');
                    setSuggestions([]);
                    setShowSuggestions(false);
                  }}
                  className="p-1 text-[#87929B] hover:text-[#1A2D42] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              {isSearching && <Loader2 className="w-4 h-4 text-[#2E4156] animate-spin shrink-0" />}
            </div>

            {showSuggestions && (
              <div className="absolute top-full left-0 right-0 mt-1.5 rounded-2xl bg-white/95 backdrop-blur-md border border-[#C5CDD1] shadow-2xl overflow-hidden z-[500] max-h-60 overflow-y-auto divide-y divide-[#D4D8DD]">
                {suggestions.length === 0 ? (
                  <div className="px-4 py-3 text-xs text-[#64717D]">
                    No matching locations found within India. Try another Indian city, area, or landmark.
                  </div>
                ) : (
                  suggestions.map((s) => (
                    <button
                      key={s.placeId}
                      type="button"
                      onClick={() => void handleSelectSuggestion(s)}
                      className="w-full text-left px-4 py-2.5 hover:bg-[#D4D8DD]/50 transition-colors flex items-start gap-2.5 cursor-pointer"
                    >
                      <MapPin className="w-4 h-4 text-[#2E4156] mt-0.5 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#1A2D42] truncate">{s.mainText}</p>
                        <p className="text-[11px] text-[#64717D] truncate">{s.secondaryText}</p>
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={handleCurrentLocation}
            title="Jump to Current Location (India)"
            aria-label="Use Current Location"
            disabled={locatingUser}
            className="p-3 rounded-2xl bg-white/95 backdrop-blur-md border border-[#C5CDD1] text-[#1A2D42] hover:bg-white transition-colors shadow-lg pointer-events-auto shrink-0 cursor-pointer"
          >
            {locatingUser ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#2E4156]" />
            ) : (
              <Crosshair className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Map"
            className="p-3 rounded-2xl bg-white/95 backdrop-blur-md border border-[#C5CDD1] text-[#1A2D42] hover:bg-white transition-colors shadow-lg pointer-events-auto shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Floating Layer, 3D & Zoom Controls (Right Side) */}
        <div className="absolute top-20 right-4 z-[440] flex flex-col items-end gap-2 pointer-events-auto">
          <div className="p-1 rounded-2xl bg-[#1A2D42]/90 backdrop-blur-md border border-white/20 shadow-xl flex flex-col gap-1 text-white">
            <button
              type="button"
              onClick={() => handleSetLayer('roadmap')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                layer === 'roadmap'
                  ? 'bg-white text-[#1A2D42] shadow-sm'
                  : 'text-[#C0C8CA] hover:text-white hover:bg-white/10'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Standard</span>
            </button>
            <button
              type="button"
              onClick={() => handleSetLayer('satellite')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                layer === 'satellite'
                  ? 'bg-white text-[#1A2D42] shadow-sm'
                  : 'text-[#C0C8CA] hover:text-white hover:bg-white/10'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Satellite</span>
            </button>
            <button
              type="button"
              onClick={() => handleSetLayer('3d-satellite')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                layer === '3d-satellite'
                  ? 'bg-white text-[#1A2D42] shadow-sm'
                  : 'text-[#C0C8CA] hover:text-white hover:bg-white/10'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              <span>3D Satellite</span>
            </button>
          </div>

          <div className="p-1 rounded-2xl bg-[#1A2D42]/90 backdrop-blur-md border border-white/20 shadow-xl flex flex-col gap-1 text-white">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(19, z + 1))}
              aria-label="Zoom In"
              title="Zoom In"
              className="p-2 rounded-xl hover:bg-white/15 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(4, z - 1))}
              aria-label="Zoom Out"
              title="Zoom Out"
              className="p-2 rounded-xl hover:bg-white/15 transition-colors cursor-pointer"
            >
              <Minus className="w-4 h-4" />
            </button>
          </div>

          {layer === '3d-satellite' && isKeyValid && (
            <div className="p-1.5 rounded-2xl bg-[#1A2D42]/90 backdrop-blur-md border border-white/20 shadow-xl flex items-center justify-between gap-1 text-white">
              <button
                type="button"
                onClick={() => rotateCamera(-45)}
                title="Rotate Left"
                aria-label="Rotate Left"
                className="p-1.5 rounded-lg hover:bg-white/20 text-xs font-semibold cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5 -scale-x-100" />
              </button>
              <span className="font-num text-[11px] text-[#C0C8CA] px-1">
                {Math.round(heading)}°
              </span>
              <button
                type="button"
                onClick={() => rotateCamera(45)}
                title="Rotate Right"
                aria-label="Rotate Right"
                className="p-1.5 rounded-lg hover:bg-white/20 text-xs font-semibold cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* India-Restricted Map Instruction Pill */}
        <div className="hidden sm:flex absolute top-20 left-1/2 -translate-x-1/2 z-[430] pointer-events-none">
          <div className="px-3.5 py-1.5 rounded-full bg-[#1A2D42]/88 backdrop-blur-md border border-white/20 text-white text-[11px] font-medium shadow-lg flex items-center gap-1.5 whitespace-nowrap">
            <Compass className="w-3 h-3 text-cyan-300" />
            <span>India Live Map · Drag map to align center pin</span>
          </div>
        </div>

        {/* Interactive Live Map Canvas */}
        <div className="relative flex-1 w-full h-full min-h-[380px] overflow-hidden bg-[#D4D8DD]">
          {isKeyValid ? (
            <APIProvider
              apiKey={apiKey}
              libraries={['places', 'marker']}
              region="IN"
              language="en"
            >
              <GoogleMapComponent
                mapId="DEMO_MAP_ID"
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                center={center}
                zoom={zoom}
                minZoom={4}
                tilt={tilt}
                heading={heading}
                restriction={{
                  latLngBounds: INDIA_BOUNDS,
                  strictBounds: true,
                }}
                mapTypeId={layer === 'roadmap' ? 'roadmap' : 'hybrid'}
                gestureHandling="greedy"
                disableDefaultUI
                onCameraChanged={handleGoogleCameraChange}
                style={{ width: '100%', height: '100%' }}
              />
            </APIProvider>
          ) : (
            <LeafletIndiaMap
              center={center}
              zoom={zoom}
              layer={layer}
              tilt={tilt}
              onPanStart={() => {
                setIsPinLifted(true);
                setLocationError(null);
              }}
              onCameraSync={handleLeafletCameraSync}
            />
          )}

          {/* Fixed Central Selection Pin */}
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-full pointer-events-none z-[420] flex flex-col items-center">
            <div
              className={`transition-all duration-200 ease-out transform ${
                isPinLifted ? '-translate-y-4 scale-110' : 'translate-y-0 scale-100'
              }`}
            >
              <div className="relative flex items-center justify-center">
                <div className="w-10 h-10 rounded-full bg-[#1A2D42] border-2 border-white shadow-2xl flex items-center justify-center text-white">
                  <MapPin className="w-5 h-5 text-white fill-white" />
                </div>
                <div className="absolute w-2 h-2 rounded-full bg-cyan-400"></div>
              </div>
              <div className="w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[8px] border-t-[#1A2D42] mx-auto -mt-0.5"></div>
            </div>
            <div
              className={`rounded-full bg-black/40 transition-all duration-200 ${
                isPinLifted ? 'w-4 h-1.5 opacity-30 blur-[1px]' : 'w-2.5 h-1 opacity-70 blur-[0.5px]'
              }`}
            ></div>
          </div>
        </div>

        {/* Bottom Human-Readable Address Confirmation Bar (Zero Coordinates Shown) */}
        <div className="relative sm:absolute bottom-0 left-0 right-0 z-[450] p-4 sm:p-5 bg-white/95 backdrop-blur-xl border-t border-[#C5CDD1] shadow-2xl">
          <div className="max-w-4xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                    locationError
                      ? 'bg-[#C86D72]'
                      : geocodingLoading
                        ? 'bg-[#638AAE] animate-ping'
                        : 'bg-[#438C78]'
                  }`}
                ></span>
                <h3 className="font-display text-base font-bold text-[#1A2D42] truncate">
                  {geocodingLoading
                    ? 'Finding selected address...'
                    : locationError
                      ? 'India Location Required'
                      : locationDetails.placeName || 'Selected Location'}
                </h3>
                {!geocodingLoading && !locationError && locationDetails.area && (
                  <span className="text-xs px-2 py-0.5 rounded-md bg-[#2E4156]/10 text-[#2E4156] font-medium truncate shrink-0">
                    {locationDetails.area}
                  </span>
                )}
              </div>

              {locationError ? (
                <p className="text-xs font-medium text-[#8B353B]">{locationError}</p>
              ) : (
                <>
                  <p className="text-xs text-[#263442] line-clamp-2">
                    {geocodingLoading
                      ? 'Resolving human-readable Indian street and area address...'
                      : locationDetails.formattedAddress}
                  </p>
                  {!geocodingLoading && subAddressSummary && (
                    <p className="text-[11px] text-[#64717D] truncate">{subAddressSummary}</p>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl border border-[#C5CDD1] text-xs font-semibold text-[#64717D] hover:bg-[#D4D8DD]/50 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!canConfirm}
                onClick={() => onConfirm(locationDetails)}
                className="px-6 py-2.5 rounded-xl bg-[#1A2D42] hover:bg-[#2E4156] text-white text-xs font-semibold transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <MapPin className="w-4 h-4 text-cyan-300" />
                <span>Confirm Location</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
