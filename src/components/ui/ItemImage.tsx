import { useState } from 'react';
import { PackageSearch } from 'lucide-react';

interface ItemImageProps {
  src?: string | null;
  alt: string;
  category?: string;
  className?: string;
  compact?: boolean;
}

export function ItemImage({ src, alt, category, className = 'w-full h-48', compact = false }: ItemImageProps) {
  const [errored, setErrored] = useState(false);

  if (src === 'svg:college-id') {
    return (
      <div
        className={`${className} bg-[#D4D8DD] border border-[#C5CDD1] flex items-center justify-center p-4 overflow-hidden select-none`}
        aria-label={alt}
      >
        <svg viewBox="0 0 320 200" className="w-full h-full max-w-[260px]" role="img" aria-label="Student Identity Card illustration">
          <rect x="8" y="8" width="304" height="184" rx="14" fill="#FFFFFF" stroke="#C5CDD1" strokeWidth="2" />
          <rect x="8" y="8" width="304" height="44" rx="14" fill="#1A2D42" />
          <rect x="8" y="38" width="304" height="14" fill="#1A2D42" />
          <text x="26" y="35" fill="#FFFFFF" fontSize="13" fontWeight="700" fontFamily="Manrope, sans-serif">
            UNIVERSITY REGISTRAR ID
          </text>
          <circle cx="282" cy="30" r="8" fill="#638AAE" fillOpacity="0.35" stroke="#AAB7B7" strokeWidth="1.5" />
          <rect x="26" y="72" width="64" height="76" rx="8" fill="#D4D8DD" stroke="#C5CDD1" strokeWidth="1.5" />
          <circle cx="58" cy="98" r="14" fill="#2E4156" />
          <path d="M36 138 C36 122 80 122 80 138" fill="#2E4156" />
          <rect x="108" y="76" width="136" height="11" rx="3" fill="#C0C8CA" />
          <rect x="108" y="96" width="96" height="8" rx="3" fill="#D4D8DD" />
          <text x="108" y="126" fill="#263442" fontSize="11" fontFamily="DM Sans, sans-serif">
            ID: ****-8842
          </text>
          <text x="108" y="144" fill="#2E4156" fontSize="10" fontWeight="600" fontFamily="DM Sans, sans-serif">
            HOLDING: SECURITY DESK
          </text>
          <rect x="26" y="164" width="268" height="10" rx="2" fill="#D4D8DD" />
        </svg>
      </div>
    );
  }

  if (!src || errored) {
    return (
      <div
        className={`${className} bg-[#D4D8DD]/70 border border-[#C5CDD1] flex flex-col items-center justify-center ${
          compact ? 'p-2' : 'gap-2 p-4'
        } text-center`}
      >
        <PackageSearch className={`${compact ? 'w-6 h-6' : 'w-7 h-7'} text-[#2E4156]`} aria-hidden="true" />
        {!compact && <span className="text-xs text-[#263442] font-medium line-clamp-1">{alt}</span>}
        {!compact && category && <span className="text-[11px] text-[#64717D]">{category}</span>}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setErrored(true)}
      className={`${className} object-cover bg-[#D4D8DD]`}
    />
  );
}
