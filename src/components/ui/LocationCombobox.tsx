import { useEffect, useMemo, useRef, useState } from 'react';
import { MapPin } from 'lucide-react';

interface LocationComboboxProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hasError?: boolean;
}

const SUGGESTED_LOCATIONS = [
  'Indiranagar 100 Feet Road, Bengaluru, Karnataka',
  'MG Road Metro Station Concourse, Bengaluru, Karnataka',
  'Tirupati Central Railway Station, Tirupati, Andhra Pradesh',
  'HITEC City Cyber Towers Plaza, Hyderabad, Telangana',
  'T. Nagar Pondy Bazaar, Chennai, Tamil Nadu',
  'Connaught Place Block B, New Delhi, Delhi',
  'Bandra-Kurla Complex Promenade, Mumbai, Maharashtra',
  'Shivajinagar Transit Hub, Pune, Maharashtra',
  'Anna University Central Library, Chennai, Tamil Nadu',
  'IISc Main Campus Auditorium, Bengaluru, Karnataka',
];

export function LocationCombobox({
  id,
  value,
  onChange,
  placeholder = 'e.g. Indiranagar Metro, Bengaluru or Central Bus Stand, Tirupati',
  hasError = false,
}: LocationComboboxProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const suggestions = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (!q) return SUGGESTED_LOCATIONS;
    return SUGGESTED_LOCATIONS.filter((loc) => loc.toLowerCase().includes(q));
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <MapPin
          className="w-4 h-4 text-[#2E4156] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none z-10"
          aria-hidden="true"
        />
        <input
          id={id}
          type="text"
          value={value}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
          placeholder={placeholder}
          autoComplete="off"
          className={`glass-input w-full pl-10 pr-3.5 py-2.5 text-sm ${
            hasError ? 'glass-input-error' : ''
          }`}
        />
      </div>

      {open && suggestions.length > 0 && (
        <div className="glass-dropdown-panel absolute left-0 right-0 mt-1.5 z-40 max-h-52 overflow-y-auto p-1.5 space-y-0.5">
          <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64717D]">
            Common General Areas (never private home address)
          </p>
          {suggestions.map((loc) => (
            <button
              key={loc}
              type="button"
              onClick={() => {
                onChange(loc);
                setOpen(false);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-[10px] text-xs text-[#263442] hover:bg-[#2E4156]/12 text-left cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5 text-[#2E4156] shrink-0" aria-hidden="true" />
              <span className="truncate">{loc}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
