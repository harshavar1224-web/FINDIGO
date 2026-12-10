import { useState } from 'react';
import { Clock, Crosshair, Lock, MapPin, Navigation, ShieldCheck, X } from 'lucide-react';
import { isWithinIndia, type GeoLocationDetails } from '../../types/reclaim.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import { LiveMapLocationPicker } from '../maps/LiveMapLocationPicker.tsx';
import { IndiaMiniMapPreview } from './IndiaMiniMapPreview.tsx';

export interface ConfirmedLocationShareInput {
  mode: 'snapshot' | 'live';
  durationMinutes: number;
  latitude: number;
  longitude: number;
  label: string;
  area?: string;
  city?: string;
}

interface ConnectLocationModalProps {
  onConfirmShare: (input: ConfirmedLocationShareInput) => Promise<void>;
  onClose: () => void;
}

export function ConnectLocationModal({
  onConfirmShare,
  onClose,
}: ConnectLocationModalProps) {
  const { pushToast } = useAuth();
  const [mode, setMode] = useState<'snapshot' | 'live'>('snapshot');
  const [durationMinutes, setDurationMinutes] = useState<15 | 60 | 480>(15);
  const [coords, setCoords] = useState<{
    latitude: number;
    longitude: number;
    label: string;
    area?: string;
    city?: string;
  } | null>(null);
  const [locating, setLocating] = useState(false);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleUseBrowserGps = () => {
    setError(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setError('Browser geolocation is unavailable. Use "Pick on India Map" instead.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const { latitude, longitude } = pos.coords;
        if (!isWithinIndia(latitude, longitude)) {
          setError('Detected GPS coordinates are outside India. Please pick a public handover point on the India map.');
          return;
        }
        setCoords({
          latitude,
          longitude,
          label: `Current GPS (${latitude.toFixed(4)}, ${longitude.toFixed(4)})`,
        });
      },
      (geoErr) => {
        setLocating(false);
        setError(
          geoErr.code === 1
            ? 'Location permission declined. You can select a public India meeting point on the map instead.'
            : 'Unable to fetch GPS signal. Use "Pick on India Map" below.'
        );
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 }
    );
  };

  const handleMapConfirm = (loc: GeoLocationDetails) => {
    setShowMapPicker(false);
    if (!isWithinIndia(loc.latitude, loc.longitude)) {
      setError('Please select a location within India.');
      return;
    }
    setError(null);
    setCoords({
      latitude: loc.latitude,
      longitude: loc.longitude,
      label: loc.placeName || loc.area || loc.city || loc.formattedAddress || 'Pinned India Location',
      area: loc.area,
      city: loc.city,
    });
  };

  const handleSend = async () => {
    if (!coords) {
      setError('Detect your current GPS location or select a spot on the India map first.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onConfirmShare({
        mode,
        durationMinutes: mode === 'live' ? durationMinutes : 0,
        latitude: coords.latitude,
        longitude: coords.longitude,
        label: coords.label,
        area: coords.area,
        city: coords.city,
      });
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to share encrypted location.';
      setError(msg);
      pushToast('error', msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2D42]/70 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-loc-title"
    >
      <div className="w-full max-w-lg rounded-[20px] border border-[#C5CDD1] bg-white shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 bg-[#1A2D42] text-white flex items-center justify-between border-b border-[#3B4D60]">
          <div className="flex items-center gap-2.5">
            <Navigation className="w-4 h-4 text-[#86C9B6]" />
            <div>
              <h2 id="connect-loc-title" className="font-display text-sm font-bold">
                Consent-Based Encrypted Location Sharing
              </h2>
              <p className="text-[11px] text-[#C0C8CA]">
                Shared ONLY with explicit consent · India map restricted
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close location sharing dialog"
            className="p-1.5 rounded-lg text-[#C0C8CA] hover:text-white hover:bg-[#2E4156] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="rounded-xl border border-[#3B4D60] bg-[#2E4156] p-3 text-xs text-white flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-[#86C9B6] shrink-0 mt-0.5" />
            <span>
              Coordinates are encrypted on your device before upload and decrypted only for authorized participants in this chat. You can stop live sharing immediately at any time.
            </span>
          </div>

          {/* Mode Toggle */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#D4D8DD]/55 border border-[#C5CDD1]">
            <button
              type="button"
              onClick={() => setMode('snapshot')}
              className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'snapshot' ? 'bg-[#1A2D42] text-white' : 'text-[#263442] hover:bg-white/70'
              }`}
            >
              Share Current Location
            </button>
            <button
              type="button"
              onClick={() => setMode('live')}
              className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'live' ? 'bg-[#1A2D42] text-white' : 'text-[#263442] hover:bg-white/70'
              }`}
            >
              Share Live Location
            </button>
          </div>

          {mode === 'live' && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#263442] flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#2E4156]" />
                <span>Live Sharing Duration (auto-expires)</span>
              </p>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { mins: 15, label: '15 minutes' },
                    { mins: 60, label: '1 hour' },
                    { mins: 480, label: '8 hours' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.mins}
                    type="button"
                    onClick={() => setDurationMinutes(opt.mins)}
                    className={`py-2 px-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                      durationMinutes === opt.mins
                        ? 'bg-[#1A2D42] text-white border-[#1A2D42]'
                        : 'bg-white border-[#C5CDD1] text-[#263442] hover:bg-[#D4D8DD]/40'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Explicit GPS or Map Picker */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={locating}
              onClick={handleUseBrowserGps}
              className="inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border border-[#C5CDD1] bg-[#D4D8DD]/45 text-xs font-semibold text-[#1A2D42] hover:bg-[#D4D8DD] cursor-pointer"
            >
              <Crosshair className="w-4 h-4" />
              <span>{locating ? 'Requesting GPS...' : 'Use Current GPS'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowMapPicker(true)}
              className="inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border border-[#1A2D42] bg-white text-xs font-semibold text-[#1A2D42] hover:bg-[#D4D8DD]/35 cursor-pointer"
            >
              <MapPin className="w-4 h-4" />
              <span>Pick Public Spot on India Map</span>
            </button>
          </div>

          {coords && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#1A2D42] truncate">{coords.label}</span>
                <span className="font-num text-[11px] text-[#64717D] shrink-0">
                  {coords.latitude.toFixed(4)}, {coords.longitude.toFixed(4)}
                </span>
              </div>
              <IndiaMiniMapPreview
                latitude={coords.latitude}
                longitude={coords.longitude}
                label={coords.label}
                heightClass="h-44"
              />
            </div>
          )}

          {error && (
            <p className="text-xs font-medium text-[#8B353B] bg-[#C86D72]/15 border border-[#C86D72]/40 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-[10px] bg-[#D4D8DD] text-xs font-semibold text-[#263442] hover:bg-[#C0C8CA] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!coords || submitting}
              onClick={() => void handleSend()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#1A2D42] text-white text-xs font-semibold hover:bg-[#2E4156] disabled:opacity-50 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>
                {submitting
                  ? 'Encrypting...'
                  : mode === 'live'
                    ? `Start ${durationMinutes >= 60 ? `${durationMinutes / 60}h` : '15m'} Live Share`
                    : 'Encrypt & Send Location'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {showMapPicker && (
        <LiveMapLocationPicker
          initialLat={coords?.latitude ?? null}
          initialLng={coords?.longitude ?? null}
          onConfirm={handleMapConfirm}
          onClose={() => setShowMapPicker(false)}
        />
      )}
    </div>
  );
}
