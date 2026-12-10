import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  APIProvider,
  Map as GoogleMapComponent,
  MapCameraChangedEvent,
} from '@vis.gl/react-google-maps';
import {
  Compass,
  Crosshair,
  Layers,
  Loader2,
  MapPin,
  RotateCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { GeoLocationDetails } from '../../types/reclaim.ts';
import { apiRequest } from '../../lib/api.ts';

interface LiveMapLocationPickerProps {
  initialLat?: number | null;
  initialLng?: number | null;
  initialAddress?: string;
  onConfirm: (location: GeoLocationDetails) => void;
  onClose: () => void;
}

type MapLayerType = 'roadmap' | 'satellite' | '3d-satellite';

interface Suggestion {
  placeId: string;
  description: string;
  mainText: string;
  secondaryText: string;
}

// Default center: Downtown / Campus center if none provided (San Francisco / Market St as versatile metro hub)
const DEFAULT_CENTER = { lat: 37.7749, lng: -122.4194 };

export function LiveMapLocationPicker({
  initialLat,
  initialLng,
  initialAddress,
  onConfirm,
  onClose,
}: LiveMapLocationPickerProps) {
  const apiKey =
    import.meta.env.VITE_GOOGLE_MAPS_API_KEY ||
    (typeof window !== 'undefined' ? (window as unknown as { GOOGLE_MAPS_API_KEY?: string }).GOOGLE_MAPS_API_KEY : '');

  const isKeyValid = Boolean(apiKey && apiKey !== 'MY_GOOGLE_MAPS_API_KEY');

  const startCenter = {
    lat: typeof initialLat === 'number' && !isNaN(initialLat) ? initialLat : DEFAULT_CENTER.lat,
    lng: typeof initialLng === 'number' && !isNaN(initialLng) ? initialLng : DEFAULT_CENTER.lng,
  };

  const [center, setCenter] = useState(startCenter);
  const [zoom, setZoom] = useState(16);
  const [tilt, setTilt] = useState(0);
  const [heading, setHeading] = useState(0);
  const [layer, setLayer] = useState<MapLayerType>('roadmap');
  const [isPinLifted, setIsPinLifted] = useState(false);

  // Address details state
  const [locationDetails, setLocationDetails] = useState<GeoLocationDetails>({
    latitude: startCenter.lat,
    longitude: startCenter.lng,
    formattedAddress: initialAddress || 'Pinpointing location...',
    placeName: initialAddress?.split(',')[0] || 'Selected Point',
    area: '',
    city: '',
    state: '',
    timestamp: new Date().toISOString(),
  });
  const [geocodingLoading, setGeocodingLoading] = useState(false);

  // Search state
  const [searchQuery, setSearchQuery] = useState('');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [locatingUser, setLocatingUser] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);

  const debounceTimerRef = useRef<number | null>(null);
  const searchDebounceRef = useRef<number | null>(null);

  // Reverse geocoding fetcher
  const fetchAddressForCoordinates = useCallback(async (lat: number, lng: number) => {
    setGeocodingLoading(true);
    try {
      const res = await apiRequest<GeoLocationDetails>(
        `/api/maps/geocode?lat=${lat}&lng=${lng}`
      );
      setLocationDetails({
        latitude: lat,
        longitude: lng,
        formattedAddress: res.formattedAddress || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
        placeName: res.placeName || 'Selected Location',
        area: res.area || '',
        city: res.city || '',
        state: res.state || '',
        country: res.country || '',
        timestamp: new Date().toISOString(),
      });
    } catch {
      setLocationDetails({
        latitude: lat,
        longitude: lng,
        formattedAddress: `Coordinates: ${lat.toFixed(5)}, ${lng.toFixed(5)}`,
        placeName: `Point (${lat.toFixed(3)}, ${lng.toFixed(3)})`,
        area: '',
        city: '',
        state: '',
        timestamp: new Date().toISOString(),
      });
    } finally {
      setGeocodingLoading(false);
      setIsPinLifted(false);
    }
  }, []);

  // Initial geocode lookup
  useEffect(() => {
    void fetchAddressForCoordinates(startCenter.lat, startCenter.lng);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Handle map center changes from user drag
  const handleCameraChange = useCallback(
    (ev: MapCameraChangedEvent) => {
      const newLat = ev.detail.center.lat;
      const newLng = ev.detail.center.lng;

      setCenter({ lat: newLat, lng: newLng });
      setZoom(ev.detail.zoom);
      setIsPinLifted(true);

      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }

      debounceTimerRef.current = window.setTimeout(() => {
        void fetchAddressForCoordinates(newLat, newLng);
      }, 400);
    },
    [fetchAddressForCoordinates]
  );

  // Search autocomplete query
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
    }, 300);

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

    try {
      const res = await apiRequest<GeoLocationDetails>(
        `/api/maps/place-details?placeId=${encodeURIComponent(s.placeId)}`
      );
      const newCenter = { lat: res.latitude, lng: res.longitude };
      setCenter(newCenter);
      setLocationDetails({
        ...res,
        timestamp: new Date().toISOString(),
      });
      setZoom(17);
    } catch {
      // Fallback
    } finally {
      setGeocodingLoading(false);
    }
  };

  // Browser Geolocation / Current Location action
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
        setCenter({ lat: newLat, lng: newLng });
        setZoom(17);
        setLocatingUser(false);
        void fetchAddressForCoordinates(newLat, newLng);
      },
      (err) => {
        setLocatingUser(false);
        if (err.code === 1) {
          setLocationError('Location access was denied. You can still search or drag the map manually.');
        } else {
          setLocationError('Unable to detect current location. Please pan or search.');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  // 3D & Layer switcher
  const handleSetLayer = (newLayer: MapLayerType) => {
    setLayer(newLayer);
    if (newLayer === '3d-satellite') {
      setTilt(60);
      setHeading((prev) => (prev === 0 ? 35 : prev));
      setZoom((z) => Math.max(z, 16));
    } else {
      setTilt(0);
      setHeading(0);
    }
  };

  const rotateCamera = (delta: number) => {
    setHeading((h) => (h + delta + 360) % 360);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-[#1A2D42]/75 backdrop-blur-md animate-fadeIn">
      {/* Main Map Modal Window */}
      <div className="relative w-full h-full sm:h-[92vh] sm:max-w-6xl sm:rounded-3xl overflow-hidden border border-[#C5CDD1]/40 bg-[#1A2D42] shadow-[0_24px_64px_rgba(26,45,66,0.28)] flex flex-col">
        {/* Floating Top Header: Search Bar + Current Location + Close */}
        <div className="absolute top-4 left-4 right-4 z-20 flex items-center gap-2 pointer-events-none">
          <div className="relative flex-1 max-w-xl pointer-events-auto">
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-2xl bg-white/90 backdrop-blur-md border border-[#C5CDD1] shadow-lg">
              <Search className="w-4 h-4 text-[#2E4156] shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onFocus={() => {
                  if (suggestions.length > 0) setShowSuggestions(true);
                }}
                placeholder="Search college, landmark, street, or city..."
                className="w-full text-xs sm:text-sm bg-transparent outline-none text-[#1A2D42] placeholder-[#87929B]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSuggestions([]);
                    setShowSuggestions(false);
                  }}
                  className="p-1 text-[#87929B] hover:text-[#1A2D42]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              {isSearching && <Loader2 className="w-4 h-4 text-[#2E4156] animate-spin shrink-0" />}
            </div>

            {/* Suggestions Dropdown */}
            {showSuggestions && suggestions.length > 0 && (
              <div className="absolute top-full left-0 right-0 mt-1.5 rounded-2xl bg-white/95 backdrop-blur-md border border-[#C5CDD1] shadow-2xl overflow-hidden z-30 max-h-60 overflow-y-auto divide-y divide-[#D4D8DD]">
                {suggestions.map((s) => (
                  <button
                    key={s.placeId}
                    type="button"
                    onClick={() => void handleSelectSuggestion(s)}
                    className="w-full text-left px-4 py-2.5 hover:bg-[#D4D8DD]/50 transition-colors flex items-start gap-2.5"
                  >
                    <MapPin className="w-4 h-4 text-[#2E4156] mt-0.5 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#1A2D42] truncate">{s.mainText}</p>
                      <p className="text-[11px] text-[#64717D] truncate">{s.secondaryText}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Current Location Action Button */}
          <button
            type="button"
            onClick={handleCurrentLocation}
            title="Jump to Current Location"
            disabled={locatingUser}
            className="p-3 rounded-2xl bg-white/90 backdrop-blur-md border border-[#C5CDD1] text-[#1A2D42] hover:bg-white transition-colors shadow-lg pointer-events-auto shrink-0 cursor-pointer"
          >
            {locatingUser ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#2E4156]" />
            ) : (
              <Crosshair className="w-4 h-4" />
            )}
          </button>

          {/* Close Modal Button */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Map"
            className="p-3 rounded-2xl bg-white/90 backdrop-blur-md border border-[#C5CDD1] text-[#1A2D42] hover:bg-white transition-colors shadow-lg pointer-events-auto shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Floating Layer & 3D Selector Panel (Right Side) */}
        <div className="absolute top-20 right-4 z-20 flex flex-col gap-2 pointer-events-auto">
          <div className="p-1 rounded-2xl bg-[#1A2D42]/85 backdrop-blur-md border border-white/20 shadow-xl flex flex-col gap-1 text-white">
            <button
              type="button"
              onClick={() => handleSetLayer('roadmap')}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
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
              className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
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
              className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                layer === '3d-satellite'
                  ? 'bg-white text-[#1A2D42] shadow-sm'
                  : 'text-[#C0C8CA] hover:text-white hover:bg-white/10'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              <span>3D Satellite</span>
            </button>
          </div>

          {/* 3D Camera Rotation Controls when in 3D mode */}
          {layer === '3d-satellite' && (
            <div className="p-1.5 rounded-2xl bg-[#1A2D42]/85 backdrop-blur-md border border-white/20 shadow-xl flex items-center justify-between gap-1 text-white">
              <button
                type="button"
                onClick={() => rotateCamera(-45)}
                title="Rotate Left"
                className="p-1.5 rounded-lg hover:bg-white/20 text-xs font-semibold"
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
                className="p-1.5 rounded-lg hover:bg-white/20 text-xs font-semibold"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Map Center Marker Notice Pill */}
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
          <div className="px-3.5 py-1.5 rounded-full bg-[#1A2D42]/85 backdrop-blur-md border border-white/20 text-white text-[11px] font-medium shadow-lg flex items-center gap-1.5 whitespace-nowrap">
            <Compass className="w-3 h-3 text-cyan-300 animate-spin" />
            <span>Pan map to align center pin</span>
          </div>
        </div>

        {/* Interactive Map Area */}
        <div className="relative flex-1 w-full h-full min-h-[400px] overflow-hidden">
          {isKeyValid ? (
            <APIProvider apiKey={apiKey} libraries={['places', 'marker']}>
              <GoogleMapComponent
                mapId="DEMO_MAP_ID"
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                center={center}
                zoom={zoom}
                tilt={tilt}
                heading={heading}
                mapTypeId={layer === 'roadmap' ? 'roadmap' : 'hybrid'}
                gestureHandling="greedy"
                disableDefaultUI
                onCameraChanged={handleCameraChange}
                style={{ width: '100%', height: '100%' }}
              />
            </APIProvider>
          ) : (
            // Graceful High-Performance Interactive Coordinates Canvas Fallback
            <div
              className="w-full h-full relative overflow-hidden bg-radial from-[#2E4156] to-[#1A2D42] cursor-grab active:cursor-grabbing flex items-center justify-center"
              onMouseDown={(e) => {
                const startX = e.clientX;
                const startY = e.clientY;
                const startLat = center.lat;
                const startLng = center.lng;
                setIsPinLifted(true);

                const onMove = (mv: MouseEvent) => {
                  const dx = mv.clientX - startX;
                  const dy = mv.clientY - startY;
                  const newLat = startLat + dy * 0.0003;
                  const newLng = startLng - dx * 0.0003;
                  setCenter({ lat: newLat, lng: newLng });
                };

                const onUp = (upEv: MouseEvent) => {
                  window.removeEventListener('mousemove', onMove);
                  window.removeEventListener('mouseup', onUp);
                  const dx = upEv.clientX - startX;
                  const dy = upEv.clientY - startY;
                  const finalLat = startLat + dy * 0.0003;
                  const finalLng = startLng - dx * 0.0003;
                  void fetchAddressForCoordinates(finalLat, finalLng);
                };

                window.addEventListener('mousemove', onMove);
                window.addEventListener('mouseup', onUp);
              }}
            >
              {/* Grid Lines simulating map tiles */}
              <div
                className="absolute inset-0 opacity-20 pointer-events-none"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, #C0C8CA 1px, transparent 1px), linear-gradient(to bottom, #C0C8CA 1px, transparent 1px)',
                  backgroundSize: '40px 40px',
                }}
              />
              <div className="absolute top-1/4 text-center text-white/50 text-xs pointer-events-none">
                Interactive Drag Canvas (Simulated Coordinates Mode)
              </div>
            </div>
          )}

          {/* Rapido-Style Fixed Central Selection Marker */}
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-full pointer-events-none z-10 flex flex-col items-center">
            {/* The Pin Icon */}
            <div
              className={`transition-all duration-200 ease-out transform ${
                isPinLifted ? '-translate-y-4 scale-110' : 'translate-y-0 scale-100'
              }`}
            >
              <div className="relative flex items-center justify-center">
                <div className="w-10 h-10 rounded-full bg-[#1A2D42] border-2 border-white shadow-2xl flex items-center justify-center text-white">
                  <MapPin className="w-5 h-5 text-white fill-white" />
                </div>
                {/* Center target dot */}
                <div className="absolute w-2 h-2 rounded-full bg-cyan-400"></div>
              </div>
              {/* Pin pointer tip */}
              <div className="w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[8px] border-t-[#1A2D42] mx-auto -mt-0.5"></div>
            </div>

            {/* Ground shadow beneath the pin */}
            <div
              className={`rounded-full bg-black/40 transition-all duration-200 ${
                isPinLifted ? 'w-4 h-1.5 opacity-30 blur-[1px]' : 'w-2.5 h-1 opacity-70 blur-[0.5px]'
              }`}
            ></div>
          </div>
        </div>

        {/* Floating Bottom Location Confirmation Card (Rapido-Style) */}
        <div className="relative sm:absolute bottom-0 left-0 right-0 z-20 p-4 sm:p-5 bg-white/95 backdrop-blur-xl border-t border-[#C5CDD1] shadow-2xl">
          <div className="max-w-4xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-[#1A2D42] shrink-0 animate-ping"></span>
                <h3 className="font-display text-base font-bold text-[#1A2D42] truncate">
                  {geocodingLoading ? 'Detecting address...' : locationDetails.placeName}
                </h3>
                {locationDetails.area && (
                  <span className="text-xs px-2 py-0.5 rounded-md bg-[#2E4156]/10 text-[#2E4156] font-medium truncate shrink-0">
                    {locationDetails.area}
                  </span>
                )}
              </div>
              <p className="text-xs text-[#64717D] line-clamp-1">
                {locationDetails.formattedAddress}
              </p>
              <div className="flex items-center gap-3 text-[11px] font-num text-[#87929B] pt-0.5">
                <span>
                  Lat: {center.lat.toFixed(5)} · Lng: {center.lng.toFixed(5)}
                </span>
                {locationDetails.city && <span>· {locationDetails.city}</span>}
              </div>
              {locationError && (
                <p className="text-xs text-[#C86D72] mt-1">{locationError}</p>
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
                disabled={geocodingLoading}
                onClick={() => onConfirm(locationDetails)}
                className="px-6 py-2.5 rounded-xl bg-[#1A2D42] hover:bg-[#2E4156] text-white text-xs font-semibold transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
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
