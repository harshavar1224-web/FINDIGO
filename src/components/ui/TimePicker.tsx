import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Clock, Minus, Plus } from 'lucide-react';

interface TimePickerProps {
  id?: string;
  value: string;
  onChange: (formattedTime: string) => void;
  hasError?: boolean;
}

const HOURS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];
const MINUTES_PRESET = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'];

function parseFormattedTime(raw: string): { hour: number; minute: number; period: 'AM' | 'PM' } {
  const match12 = raw.match(/^\s*(\d{1,2}):(\d{2})\s*(AM|PM)\s*$/i);
  if (match12) {
    const h = Math.min(12, Math.max(1, Number(match12[1])));
    const m = Math.min(59, Math.max(0, Number(match12[2])));
    const p = match12[3].toUpperCase() === 'AM' ? 'AM' : 'PM';
    return { hour: h, minute: m, period: p };
  }
  const match24 = raw.match(/^\s*(\d{1,2}):(\d{2})\s*$/);
  if (match24) {
    const h24 = Math.min(23, Math.max(0, Number(match24[1])));
    const m = Math.min(59, Math.max(0, Number(match24[2])));
    const period: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
    const hour = h24 % 12 === 0 ? 12 : h24 % 12;
    return { hour, minute: m, period };
  }
  return { hour: 2, minute: 30, period: 'PM' };
}

function formatTime(hour: number, minute: number, period: 'AM' | 'PM'): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${period}`;
}

export function TimePicker({ id, value, onChange, hasError = false }: TimePickerProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const parsed = parseFormattedTime(value);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const updateParts = (next: Partial<{ hour: number; minute: number; period: 'AM' | 'PM' }>) => {
    const h = next.hour ?? parsed.hour;
    const m = next.minute ?? parsed.minute;
    const p = next.period ?? parsed.period;
    onChange(formatTime(h, m, p));
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`glass-input w-full px-3.5 py-2.5 text-sm flex items-center justify-between gap-2 text-left cursor-pointer ${
          hasError ? 'glass-input-error' : ''
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <Clock className="w-4 h-4 text-[#2E4156] shrink-0" aria-hidden="true" />
          <span className="font-num font-medium text-[#263442] tabular-nums">
            {value || formatTime(parsed.hour, parsed.minute, parsed.period)}
          </span>
        </span>
        <ChevronDown
          className={`w-4 h-4 text-[#64717D] shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose approximate lost time"
          className="glass-dropdown-panel absolute left-0 right-0 sm:w-80 mt-2 p-4 z-50 space-y-4"
        >
          {/* Clock Readout + AM/PM Switch */}
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#C5CDD1]/70">
            <div className="flex items-baseline gap-1 font-num text-xl font-bold text-[#1A2D42] tabular-nums">
              <span>{String(parsed.hour).padStart(2, '0')}</span>
              <span className="text-[#64717D]">:</span>
              <span>{String(parsed.minute).padStart(2, '0')}</span>
              <span className="ml-1.5 text-xs font-semibold text-[#2E4156]">{parsed.period}</span>
            </div>

            <div className="flex items-center gap-1 p-1 rounded-[10px] bg-[#D4D8DD]/75 border border-[#C5CDD1]">
              {(['AM', 'PM'] as const).map((period) => (
                <button
                  key={period}
                  type="button"
                  onClick={() => updateParts({ period })}
                  className={`px-2.5 py-1 rounded-[8px] text-xs font-semibold transition-colors cursor-pointer ${
                    parsed.period === period
                      ? 'bg-[#1A2D42] text-white'
                      : 'text-[#64717D] hover:text-[#263442]'
                  }`}
                >
                  {period}
                </button>
              ))}
            </div>
          </div>

          {/* Hour Dial Grid */}
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64717D] mb-1.5">
              Hour
            </p>
            <div className="grid grid-cols-6 gap-1.5">
              {HOURS.map((hStr) => {
                const h = Number(hStr);
                const selected = parsed.hour === h;
                return (
                  <button
                    key={hStr}
                    type="button"
                    onClick={() => updateParts({ hour: h })}
                    className={`py-1.5 rounded-[9px] font-num text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#1A2D42] text-white'
                        : 'bg-white/75 border border-[#C5CDD1]/80 text-[#263442] hover:bg-[#2E4156]/10'
                    }`}
                  >
                    {hStr}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Minute Quick Grid + Fine Stepper */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#64717D]">
                Minute
              </p>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Decrease minute"
                  onClick={() => updateParts({ minute: (parsed.minute + 59) % 60 })}
                  className="p-1 rounded-[7px] bg-white/80 border border-[#C5CDD1] text-[#263442] hover:bg-[#D4D8DD] cursor-pointer"
                >
                  <Minus className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  aria-label="Increase minute"
                  onClick={() => updateParts({ minute: (parsed.minute + 1) % 60 })}
                  className="p-1 rounded-[7px] bg-white/80 border border-[#C5CDD1] text-[#263442] hover:bg-[#D4D8DD] cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-6 gap-1.5">
              {MINUTES_PRESET.map((mStr) => {
                const m = Number(mStr);
                const selected = parsed.minute === m;
                return (
                  <button
                    key={mStr}
                    type="button"
                    onClick={() => updateParts({ minute: m })}
                    className={`py-1.5 rounded-[9px] font-num text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#2E4156] text-white'
                        : 'bg-white/75 border border-[#C5CDD1]/80 text-[#263442] hover:bg-[#2E4156]/10'
                    }`}
                  >
                    :{mStr}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-1 flex justify-end">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="px-4 py-1.5 rounded-[10px] bg-[#1A2D42] text-white text-xs font-semibold hover:bg-[#2E4156] cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
