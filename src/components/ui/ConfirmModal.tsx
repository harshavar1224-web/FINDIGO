import { useEffect } from 'react';
import { ItemImage } from './ItemImage.tsx';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  loading?: boolean;
  itemPreview?: {
    name: string;
    imageUrl?: string | null;
    category?: string;
  };
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'primary',
  loading = false,
  itemPreview,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A2D42]/65 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <div className="w-full max-w-md rounded-[20px] bg-white border border-[#C5CDD1] p-6 shadow-2xl">
        <h3 id="confirm-modal-title" className="text-lg font-display font-bold text-[#263442]">
          {title}
        </h3>

        {itemPreview && (
          <div className="mt-4 flex items-center gap-3.5 p-3 rounded-[12px] bg-[#D4D8DD]/45 border border-[#C5CDD1]">
            <ItemImage
              src={itemPreview.imageUrl}
              alt={itemPreview.name}
              category={itemPreview.category}
              compact
              className="w-16 h-16 rounded-[10px] shrink-0"
            />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#263442] truncate">{itemPreview.name}</p>
              {itemPreview.category && (
                <p className="text-xs text-[#64717D] mt-0.5">{itemPreview.category}</p>
              )}
            </div>
          </div>
        )}

        <p className="mt-3 text-sm text-[#64717D] leading-relaxed">{description}</p>

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="px-4 py-2.5 text-sm font-medium text-[#263442] bg-[#D4D8DD] hover:bg-[#C0C8CA] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            className={`px-4 py-2.5 text-sm font-semibold rounded-[10px] transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
              tone === 'danger'
                ? 'bg-[#C86D72] text-white hover:bg-[#b55b60]'
                : 'bg-[#1A2D42] text-white hover:bg-[#2E4156]'
            }`}
          >
            {loading ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
