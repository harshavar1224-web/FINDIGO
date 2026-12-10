import type { LucideIcon } from 'lucide-react';
import { SearchX } from 'lucide-react';

interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({
  icon: Icon = SearchX,
  title,
  description,
  actionLabel,
  onAction,
}: EmptyStateProps) {
  return (
    <div className="rounded-2xl border border-[#C5CDD1] bg-white px-6 py-12 text-center flex flex-col items-center shadow-[0_1px_3px_rgba(26,45,66,0.06)]">
      <div className="w-12 h-12 rounded-[12px] bg-[#D4D8DD]/60 border border-[#C5CDD1] flex items-center justify-center mb-4">
        <Icon className="w-5 h-5 text-[#1A2D42]" aria-hidden="true" />
      </div>
      <h3 className="text-base font-display font-bold text-[#263442]">{title}</h3>
      <p className="mt-1.5 text-sm text-[#64717D] max-w-md leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-5 px-4 py-2.5 rounded-[10px] bg-[#1A2D42] text-white text-sm font-semibold hover:bg-[#2E4156] transition-colors whitespace-nowrap shrink-0"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
