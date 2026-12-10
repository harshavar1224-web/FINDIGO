import React, { useRef, useState } from 'react';
import { ImagePlus, RefreshCw, Trash2, UploadCloud } from 'lucide-react';
import { apiRequest } from '../../lib/api.ts';
import { useAuth } from '../../context/AuthContext.tsx';

interface ImageUploaderProps {
  value: string[];
  onChange: (urls: string[]) => void;
  maxFiles?: number;
}

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

async function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const result = String(reader.result);
      if (file.size <= 450 * 1024) {
        resolve(result);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxDim = 1280;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(result);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const outMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        resolve(canvas.toDataURL(outMime, 0.84));
      };
      img.onerror = () => resolve(result);
      img.src = result;
    };
    reader.readAsDataURL(file);
  });
}

export function ImageUploader({ value, onChange, maxFiles = 2 }: ImageUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const [replaceIndex, setReplaceIndex] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const { pushToast } = useAuth();

  const uploadSingleFile = async (file: File): Promise<string | null> => {
    if (!ALLOWED_TYPES.has(file.type.toLowerCase())) {
      pushToast('error', `${file.name}: Only JPG, JPEG, PNG, and WEBP images are allowed.`);
      return null;
    }
    if (file.size > 5 * 1024 * 1024) {
      pushToast('error', `${file.name} exceeds the 5 MB file size limit.`);
      return null;
    }
    const dataUrl = await compressImageToDataUrl(file);
    const res = await apiRequest<{ url: string }>('/api/uploads', {
      method: 'POST',
      body: JSON.stringify({ dataUrl }),
    });
    return res.url;
  };

  const processFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remainingSlots = maxFiles - value.length;
    if (remainingSlots <= 0) {
      pushToast('info', `Maximum of ${maxFiles} photographs reached.`);
      return;
    }

    const selected = Array.from(files).slice(0, remainingSlots);
    setUploading(true);
    setProgressPct(15);
    const nextUrls = [...value];

    for (let i = 0; i < selected.length; i++) {
      try {
        const uploadedUrl = await uploadSingleFile(selected[i]);
        if (uploadedUrl) nextUrls.push(uploadedUrl);
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Could not upload image.');
      } finally {
        setProgressPct(Math.round(((i + 1) / selected.length) * 100));
      }
    }

    onChange(nextUrls);
    setUploading(false);
    setProgressPct(0);
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleReplaceFile = async (files: FileList | null) => {
    if (!files || files.length === 0 || replaceIndex === null) return;
    setUploading(true);
    setProgressPct(35);
    try {
      const uploadedUrl = await uploadSingleFile(files[0]);
      if (uploadedUrl) {
        setProgressPct(100);
        const next = [...value];
        next[replaceIndex] = uploadedUrl;
        onChange(next);
      }
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Could not replace image.');
    } finally {
      setUploading(false);
      setProgressPct(0);
      setReplaceIndex(null);
      if (replaceInputRef.current) replaceInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void processFiles(e.dataTransfer.files);
        }}
        className={`rounded-[16px] border-2 border-dashed p-6 text-center transition-colors backdrop-blur-[16px] ${
          dragging
            ? 'border-[#1A2D42] bg-white/70'
            : 'border-[#C5CDD1] bg-white/48 hover:border-[#2E4156] hover:bg-white/60'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
          multiple
          className="hidden"
          onChange={(e) => void processFiles(e.target.files)}
        />
        <input
          ref={replaceInputRef}
          type="file"
          accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => void handleReplaceFile(e.target.files)}
        />
        <div className="mx-auto w-11 h-11 rounded-[12px] bg-white/85 border border-[#C5CDD1] flex items-center justify-center mb-3 shadow-xs">
          <UploadCloud className="w-5 h-5 text-[#1A2D42]" aria-hidden="true" />
        </div>
        <p className="text-sm font-semibold text-[#263442]">
          {uploading
            ? 'Optimizing and uploading photograph...'
            : 'Drag and drop item photographs here'}
        </p>
        <p className="mt-1 text-xs text-[#64717D]">
          Supports JPG, JPEG, PNG, and WEBP up to 5 MB ({value.length}/{maxFiles} uploaded)
        </p>

        {uploading && (
          <div className="mt-3 max-w-xs mx-auto">
            <div className="h-1.5 w-full rounded-full bg-[#D4D8DD] overflow-hidden">
              <div
                className="h-full bg-[#1A2D42] transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}

        <button
          type="button"
          disabled={uploading || value.length >= maxFiles}
          onClick={() => inputRef.current?.click()}
          className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-[12px] bg-[#1A2D42] text-white text-xs font-semibold hover:bg-[#2E4156] transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ImagePlus className="w-4 h-4" aria-hidden="true" />
          <span>Browse Files</span>
        </button>
      </div>

      {value.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {value.map((url, idx) => (
            <div
              key={`${url}-${idx}`}
              className="relative rounded-[14px] overflow-hidden border border-[#C5CDD1] bg-white shadow-xs"
            >
              <img
                src={url}
                alt={`Uploaded item preview ${idx + 1}`}
                className="w-full h-44 object-cover"
                referrerPolicy="no-referrer"
              />
              <div className="p-2.5 bg-white/90 border-t border-[#D4D8DD] flex items-center justify-between gap-2">
                <span className="font-num text-[11px] font-semibold text-[#64717D]">
                  Photo {idx + 1} of {maxFiles}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => {
                      setReplaceIndex(idx);
                      replaceInputRef.current?.click();
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] border border-[#C5CDD1] bg-white text-[11px] font-semibold text-[#263442] hover:bg-[#D4D8DD] cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" aria-hidden="true" />
                    <span>Replace</span>
                  </button>
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => onChange(value.filter((_, i) => i !== idx))}
                    aria-label={`Remove photograph ${idx + 1}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] border border-[#C86D72]/50 bg-white text-[11px] font-semibold text-[#8B353B] hover:bg-[#C86D72]/15 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                    <span>Remove</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
