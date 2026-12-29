import { useSessionUploads } from '../../hooks/useSessionUploads';
import React, { useRef } from 'react';
import { ImagePlus, Loader2, RotateCcw, X } from 'lucide-react';
import { ApiError, apiClient, isBackendConfigured } from '../../services/api';
import { authStorage } from '../../features/auth/mockAuth';
import { compressImageToWebP, IMAGE_COMPRESS_PRESETS } from '../../utils/imageCompress';

export type UploadPurpose =
  | 'post_image'
  | 'reply_image'
  | 'chat_attachment'
  | 'study_note'
  | 'fun_zone'
  | 'campus_shot';

export interface PendingAttachmentItem {
  localId: string;
  file: File;
  previewUrl: string;
  status: 'compressing' | 'uploading' | 'done' | 'error';
  progress: number;
  error?: string;
  mediaId?: string;
  url?: string;
  abortController?: AbortController;
}

interface MediaAttachmentPickerProps {
  items: PendingAttachmentItem[];
  onChange: React.Dispatch<React.SetStateAction<PendingAttachmentItem[]>>;
  purpose: UploadPurpose;
  maxItems?: number;
  accept?: string;
  disabled?: boolean;
  compact?: boolean;
  label?: string;
}

export const MediaAttachmentPicker: React.FC<MediaAttachmentPickerProps> = ({
  items,
  onChange,
  purpose,
  maxItems = 4,
  accept = 'image/jpeg,image/png,image/webp',
  disabled = false,
  compact = false,
  label = 'Add image',
}) => {
  const uploads = useSessionUploads();
  const registerPreview = (file: File) => {
    const url = URL.createObjectURL(file);
    uploads.previews.add(url);
    return url;
  };
  const inputRef = useRef<HTMLInputElement>(null);

  const uploadSingle = async (item: PendingAttachmentItem) => {
    const controller = new AbortController();
    uploads.controllers.add(controller);
    onChange((prev) =>
      prev.map((x) =>
        x.localId === item.localId
          ? { ...x, status: 'compressing', progress: 0, error: undefined, abortController: controller }
          : x
      )
    );

    try {
      const preset = IMAGE_COMPRESS_PRESETS[purpose] ?? IMAGE_COMPRESS_PRESETS.post_image;
      const reusableMediaId = item.mediaId;
      const processed =
        reusableMediaId || !(item.file.type.startsWith('image/') || /\.(heic|heif)$/i.test(item.file.name))
          ? item.file
          : await compressImageToWebP(item.file, preset);

      if (controller.signal.aborted) return;

      if (isBackendConfigured() && authStorage.getToken()) {
        onChange((prev) =>
          prev.map((x) =>
            x.localId === item.localId ? { ...x, status: 'uploading', progress: reusableMediaId ? 100 : 5 } : x
          )
        );
        const res = await apiClient.uploadFileDirectToR2(processed, purpose, {
          signal: controller.signal,
          existingMediaId: reusableMediaId,
          onProgress: (pct) => {
            onChange((prev) =>
              prev.map((x) => (x.localId === item.localId ? { ...x, progress: pct } : x))
            );
          },
        });
        const resolvedUrl =
          res.media.variants?.feedUrl || res.media.accessUrl || res.media.publicUrl || '';
        onChange((prev) =>
          prev.map((x) =>
            x.localId === item.localId
              ? {
                  ...x,
                  status: 'done',
                  progress: 100,
                  mediaId: res.media.id,
                  url: resolvedUrl,
                  abortController: undefined,
                }
              : x
          )
        );
      } else {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
          reader.onerror = () => reject(new Error('Failed to read file.'));
          reader.readAsDataURL(processed);
        });
        onChange((prev) =>
          prev.map((x) =>
            x.localId === item.localId
              ? { ...x, status: 'done', progress: 100, url: dataUrl, abortController: undefined }
              : x
          )
        );
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof DOMException && err.name === 'AbortError') {
        onChange((prev) => prev.filter((x) => x.localId !== item.localId));
        return;
      }
      const msg = err instanceof Error ? err.message : 'Upload failed.';
      const reusableId = err instanceof ApiError && err.mediaReusable ? err.mediaId : undefined;
      onChange((prev) =>
        prev.map((x) =>
          x.localId === item.localId
            ? { ...x, status: 'error', error: msg, mediaId: reusableId, abortController: undefined }
            : x
        )
      );
    } finally {
      uploads.controllers.delete(controller);
    }
  };

  const handleSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const remaining = Math.max(0, maxItems - items.length);
    const files = Array.from(e.target.files ?? []).slice(0, remaining);
    e.target.value = '';
    if (!files.length) return;

    const newItems: PendingAttachmentItem[] = files.map((file) => ({
      localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      previewUrl: (file.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp)$/i.test(file.name)) ? registerPreview(file) : '',
      status: 'compressing',
      progress: 0,
    }));

    onChange((prev) => [...prev, ...newItems].slice(0, maxItems));
    newItems.forEach((it) => {
      void uploadSingle(it);
    });
  };

  const handleRemove = (item: PendingAttachmentItem) => {
    item.abortController?.abort();
    if (item.previewUrl && uploads.previews.delete(item.previewUrl)) URL.revokeObjectURL(item.previewUrl);
    if (item.mediaId && isBackendConfigured() && authStorage.getToken()) {
      void apiClient.deleteMedia(item.mediaId).catch(() => {});
    }
    onChange((prev) => prev.filter((x) => x.localId !== item.localId));
  };

  return (
    <div className="space-y-2">
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={maxItems > 1}
        className="hidden"
        onChange={handleSelect}
        disabled={disabled || items.length >= maxItems}
      />

      {items.length < maxItems && (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={disabled}
          className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50 ${
            compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-1.5 text-xs font-medium'
          }`}
        >
          <ImagePlus className="h-3.5 w-3.5" />
          <span>{label}</span>
          <span className="text-[11px] text-slate-400">
            ({items.length}/{maxItems})
          </span>
        </button>
      )}

      {items.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {items.map((it) => (
            <div
              key={it.localId}
              className={`relative ${
                compact ? 'w-16 h-16' : 'w-20 h-20'
              } rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900`}
            >
              {it.previewUrl ? (
                <img
                  src={it.previewUrl}
                  alt={it.file.name}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center p-1 text-center text-[10px] text-slate-600 dark:text-slate-300 break-all">
                  {it.file.name}
                </div>
              )}

              {(it.status === 'compressing' || it.status === 'uploading') && (
                <div className="absolute inset-0 flex flex-col justify-end bg-black/35">
                  <div className="bg-black/70 px-1 py-0.5">
                    <div className="h-1 w-full rounded bg-white/25 overflow-hidden">
                      <div
                        className="h-full bg-indigo-400 transition-all"
                        style={{ width: `${Math.max(it.progress, 8)}%` }}
                      />
                    </div>
                    <div className="mt-0.5 flex items-center justify-center gap-0.5 text-[9px] text-white">
                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      <span>{it.status === 'compressing' ? 'Uploading…' : `${it.progress}%`}</span>
                    </div>
                  </div>
                </div>
              )}

              {it.status === 'error' && (
                <div
                  title={it.error}
                  className="absolute inset-0 flex flex-col items-center justify-center bg-rose-950/80 p-1 text-center"
                >
                  <button
                    type="button"
                    onClick={() => void uploadSingle(it)}
                    className="rounded bg-white/20 px-1.5 py-0.5 text-[10px] text-white hover:bg-white/30 flex items-center gap-0.5"
                  >
                    <RotateCcw className="h-2.5 w-2.5" />
                    Retry
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => handleRemove(it)}
                aria-label="Remove attachment"
                className="absolute top-1 right-1 rounded-full bg-black/70 p-0.5 text-white hover:bg-black"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {items.some((x) => x.status === 'error' && x.error) && (
        <p className="text-xs text-rose-500">
          {items.find((x) => x.status === 'error')?.error}
        </p>
      )}
    </div>
  );
};
