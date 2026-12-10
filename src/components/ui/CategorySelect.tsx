import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Briefcase,
  Check,
  ChevronDown,
  FileText,
  Gem,
  KeyRound,
  Laptop,
  LayoutGrid,
  Package,
  Search,
  Shirt,
  Tag,
  Watch,
} from 'lucide-react';
import { ITEM_CATEGORIES, type ItemCategory } from '../../types/reclaim.ts';

interface CategorySelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  includeAllOption?: boolean;
  allLabel?: string;
  placeholder?: string;
  hasError?: boolean;
  ariaLabel?: string;
}

export function getCategoryIcon(category: string) {
  switch (category) {
    case 'Electronics':
      return Laptop;
    case 'Bags & Wallets':
      return Briefcase;
    case 'Documents':
      return FileText;
    case 'Clothing':
      return Shirt;
    case 'Accessories':
      return Watch;
    case 'Jewelry':
      return Gem;
    case 'Keys':
      return KeyRound;
    case 'Books':
      return BookOpen;
    case 'Personal Belongings':
      return Package;
    case 'all':
      return LayoutGrid;
    default:
      return Tag;
  }
}

export function CategorySelect({
  id,
  value,
  onChange,
  includeAllOption = false,
  allLabel = 'All Categories',
  placeholder = 'Select category...',
  hasError = false,
  ariaLabel,
}: CategorySelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const options = useMemo(() => {
    const base: Array<{ value: string; label: string }> = ITEM_CATEGORIES.map((cat: ItemCategory) => ({
      value: cat,
      label: cat,
    }));
    if (includeAllOption) {
      return [{ value: 'all', label: allLabel }, ...base];
    }
    return base;
  }, [includeAllOption, allLabel]);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => opt.label.toLowerCase().includes(q));
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    const t = setTimeout(() => searchInputRef.current?.focus(), 20);
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      clearTimeout(t);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [open]);

  const selectedOption = options.find((opt) => opt.value === value);
  const SelectedIcon = getCategoryIcon(value);

  const selectOption = (nextVal: string) => {
    onChange(nextVal);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      setQuery('');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % Math.max(1, filteredOptions.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filteredOptions.length === 0 ? 0 : (prev - 1 + filteredOptions.length) % filteredOptions.length
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredOptions[activeIndex];
      if (target) {
        selectOption(target.value);
      }
    }
  };

  return (
    <div ref={containerRef} className="relative" onKeyDown={handleKeyDown}>
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
        className={`glass-input w-full px-3.5 py-2.5 text-sm flex items-center justify-between gap-2 text-left cursor-pointer ${
          hasError ? 'glass-input-error' : ''
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <SelectedIcon className="w-4 h-4 text-[#2E4156] shrink-0" aria-hidden="true" />
          <span className={`truncate ${selectedOption ? 'text-[#263442] font-medium' : 'text-[#64717D]'}`}>
            {selectedOption ? selectedOption.label : placeholder}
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
          className="glass-dropdown-panel absolute left-0 right-0 mt-2 z-50 overflow-hidden animate-[fadeIn_140ms_ease-out]"
          role="listbox"
          aria-label="Item categories"
        >
          <div className="p-2 border-b border-[#C5CDD1]/70">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-[#64717D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                placeholder="Search category..."
                aria-label="Search categories"
                className="w-full pl-8 pr-3 py-1.5 rounded-[10px] bg-white/75 border border-[#C5CDD1] text-xs text-[#263442] placeholder-[#64717D] focus:outline-none focus:border-[#2E4156]"
              />
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
            {filteredOptions.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-[#64717D]">
                No matching categories found.
              </div>
            ) : (
              filteredOptions.map((opt, idx) => {
                const Icon = getCategoryIcon(opt.value);
                const isSelected = opt.value === value;
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => selectOption(opt.value)}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-[10px] text-xs transition-colors text-left cursor-pointer ${
                      isSelected
                        ? 'bg-[#1A2D42] text-white font-semibold'
                        : isActive
                          ? 'bg-[#2E4156]/12 text-[#1A2D42] font-medium'
                          : 'text-[#263442] hover:bg-[#2E4156]/10'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${isSelected ? 'text-white' : 'text-[#2E4156]'}`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{opt.label}</span>
                    </span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-white shrink-0" aria-hidden="true" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
