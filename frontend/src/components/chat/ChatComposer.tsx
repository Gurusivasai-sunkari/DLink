import { useSessionUploads } from '../../hooks/useSessionUploads';
import React, { useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ImagePlus, Loader2, Paperclip, RotateCcw, Send, X } from 'lucide-react';
import type { CommunityMessage, MediaAttachmentItem } from '../../types';
import { ApiError, apiClient, isBackendConfigured } from '../../services/api';
import { authStorage } from '../../features/auth/mockAuth';
import { compressImageToWebP, IMAGE_COMPRESS_PRESETS } from '../../utils/imageCompress';
import { IdentitySelectorPill } from '../../features/anonymous-system/IdentityBadge';
import type { PendingAttachmentItem } from '../media/MediaAttachmentPicker';

interface ChatComposerProps {
  communityId: string;
  communityName: string;
  userDisplayName: string;
  defaultAnonymous: boolean;
  disabled?: boolean;
  replyTarget?: CommunityMessage['replyTo'];
  onClearReply: () => void;
  onSend: (
    communityId: string,
    text: string,
    isAnonymous: boolean,
    replyTo?: CommunityMessage['replyTo'],
    fileName?: string,
    imageUrl?: string,
    mediaIds?: string[],
    attachments?: MediaAttachmentItem[]
  ) => void;
}

const MAX_CHAT_IMAGES = 4;

const ChatComposerInner: React.FC<ChatComposerProps> = ({
  communityId,
  communityName,
  userDisplayName,
  defaultAnonymous,
  disabled = false,
  replyTarget,
  onClearReply,
  onSend,
}) => {
  const [chatText, setChatText] = useState('');
  const [chatAnon, setChatAnon] = useState(defaultAnonymous);
  const [attachedFile, setAttachedFile] = useState('');
  const [pendingImages, setPendingImages] = useState<PendingAttachmentItem[]>([]);
  const uploads = useSessionUploads();
  const registerPreview = (file: File) => {
    const url = URL.createObjectURL(file);
    uploads.previews.add(url);
    return url;
  };
  const imageInputRef = useRef<HTMLInputElement>(null);
  const prefersReducedMotion = useReducedMotion();

  const isUploadingImages = pendingImages.some(
    (it) => it.status === 'compressing' || it.status === 'uploading'
  );
  const hasImageError = pendingImages.some((it) => it.status === 'error');
  const readyImages = pendingImages.filter((it) => it.status === 'done');

  const uploadSingleImage = async (item: PendingAttachmentItem) => {
    const controller = new AbortController();
    uploads.controllers.add(controller);
    setPendingImages((prev) =>
      prev.map((x) =>
        x.localId === item.localId
          ? { ...x, status: 'compressing', progress: 0, error: undefined, abortController: controller }
          : x
      )
    );

    try {
      const reusableMediaId = item.mediaId;
      const processed =
        reusableMediaId || !(item.file.type.startsWith('image/') || /\.(heic|heif)$/i.test(item.file.name))
          ? item.file
          : await compressImageToWebP(item.file, IMAGE_COMPRESS_PRESETS.chat_attachment);

      if (controller.signal.aborted) return;

      if (isBackendConfigured() && authStorage.getToken()) {
        setPendingImages((prev) =>
          prev.map((x) =>
            x.localId === item.localId ? { ...x, status: 'uploading', progress: reusableMediaId ? 100 : 5 } : x
          )
        );
        const res = await apiClient.uploadFileDirectToR2(processed, 'chat_attachment', {
          signal: controller.signal,
          existingMediaId: reusableMediaId,
          onProgress: (pct) => {
            setPendingImages((prev) =>
              prev.map((x) => (x.localId === item.localId ? { ...x, progress: pct } : x))
            );
          },
        });
        const resolvedUrl =
          res.media.variants?.feedUrl || res.media.accessUrl || res.media.publicUrl || '';
        setPendingImages((prev) =>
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
        setPendingImages((prev) =>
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
        setPendingImages((prev) => prev.filter((x) => x.localId !== item.localId));
        return;
      }
      const msg = err instanceof Error ? err.message : 'Upload failed.';
      const reusableId = err instanceof ApiError && err.mediaReusable ? err.mediaId : undefined;
      setPendingImages((prev) =>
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

  const handleChatImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const remaining = Math.max(0, MAX_CHAT_IMAGES - pendingImages.length);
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

    setPendingImages((prev) => [...prev, ...newItems].slice(0, MAX_CHAT_IMAGES));
    newItems.forEach((it) => {
      void uploadSingleImage(it);
    });
  };

  const handleRemoveImage = (item: PendingAttachmentItem) => {
    item.abortController?.abort();
    if (item.previewUrl && uploads.previews.delete(item.previewUrl)) URL.revokeObjectURL(item.previewUrl);
    if (item.mediaId && isBackendConfigured() && authStorage.getToken()) {
      void apiClient.deleteMedia(item.mediaId).catch(() => {});
    }
    setPendingImages((prev) => prev.filter((x) => x.localId !== item.localId));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (disabled || isUploadingImages || hasImageError) return;
    if (!chatText.trim() && !attachedFile && readyImages.length === 0) return;

    const mediaIds = readyImages
      .map((it) => it.mediaId)
      .filter((id): id is string => Boolean(id));
    const attachments: MediaAttachmentItem[] = readyImages
      .filter((it) => Boolean(it.url))
      .map((it, idx) => ({
        id: it.mediaId || `${it.localId}-${idx}`,
        mediaId: it.mediaId || it.localId,
        kind: 'image',
        mimeType: it.file.type || 'image/webp',
        sizeBytes: it.file.size,
        url: it.url || null,
        originalUrl: it.url || null,
      }));
    const firstImageUrl = readyImages.find((it) => Boolean(it.url))?.url;

    onSend(
      communityId,
      chatText.trim() || (attachedFile ? `Shared ${attachedFile}` : 'Shared an image'),
      chatAnon,
      replyTarget,
      attachedFile || undefined,
      firstImageUrl || undefined,
      mediaIds.length > 0 ? mediaIds : undefined,
      attachments.length > 0 ? attachments : undefined
    );

    pendingImages.forEach((it) => {
      if (it.previewUrl && uploads.previews.delete(it.previewUrl)) URL.revokeObjectURL(it.previewUrl);
    });
    setChatText('');
    onClearReply();
    setAttachedFile('');
    setPendingImages([]);
  };

  const firstError = pendingImages.find((x) => x.status === 'error' && x.error)?.error;

  const animProps = prefersReducedMotion
    ? {}
    : {
        initial: { opacity: 0, y: 6 },
        animate: { opacity: 1, y: 0 },
        exit: { opacity: 0, y: 6 },
        transition: { duration: 0.16, ease: [0.22, 1, 0.36, 1] as const },
      };

  return (
    <form
      onSubmit={handleSubmit}
      className="shrink-0 space-y-2 rounded-[28px] border border-black/10 bg-white/75 px-3 py-2 shadow-[0_8px_32px_rgba(0,0,0,0.08)] backdrop-blur-xl transition-all duration-200"
    >
      <AnimatePresence initial={false}>
        {replyTarget && (
          <motion.div
            key="reply-preview"
            {...animProps}
            className="flex items-center justify-between gap-2 rounded-xl border border-blue-200 bg-[#EDF1EE] px-3 py-1.5 text-[11px] text-[#526457]"
          >
            <span className="truncate">
              Replying to <strong>{replyTarget.authorLabel}</strong>: {replyTarget.text}
            </span>
            <button
              type="button"
              onClick={onClearReply}
              className="shrink-0 font-semibold hover:underline"
            >
              Cancel
            </button>
          </motion.div>
        )}

        {firstError && (
          <motion.div
            key="upload-error"
            {...animProps}
            className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] text-rose-700"
          >
            {firstError}
          </motion.div>
        )}

        {(attachedFile || pendingImages.length > 0) && (
          <motion.div
            key="attachments"
            {...animProps}
            className="space-y-2"
          >
            {attachedFile && (
              <div className="flex flex-wrap gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E3DC] bg-[#F5F2EC] px-2.5 py-1 font-medium">
                  <Paperclip className="h-3 w-3 text-[#526457]" />
                  {attachedFile}
                  <button
                    type="button"
                    onClick={() => setAttachedFile('')}
                    className="ml-1 font-bold text-rose-600 cursor-pointer"
                    aria-label="Remove file"
                  >
                    ×
                  </button>
                </span>
              </div>
            )}
            {pendingImages.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {pendingImages.map((it) => (
                  <div
                    key={it.localId}
                    className="relative h-16 w-16 overflow-hidden rounded-xl border border-[#E7E3DC] bg-[#F5F2EC]"
                  >
                    {it.previewUrl ? (
                      <img
                        src={it.previewUrl}
                        alt={it.file.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center p-1 text-center text-[10px] text-[#55544E] break-all">
                        {it.file.name}
                      </div>
                    )}

                    {(it.status === 'compressing' || it.status === 'uploading') && (
                      <div className="absolute inset-0 flex flex-col justify-end bg-black/35">
                        <div className="bg-black/70 px-1 py-0.5">
                          <div className="h-1 w-full overflow-hidden rounded bg-white/25">
                            <div
                              className="h-full bg-emerald-400 transition-all"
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
                          onClick={() => void uploadSingleImage(it)}
                          className="flex items-center gap-0.5 rounded bg-white/20 px-1.5 py-0.5 text-[10px] text-white hover:bg-white/30 cursor-pointer"
                        >
                          <RotateCcw className="h-2.5 w-2.5" />
                          Retry
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => handleRemoveImage(it)}
                      aria-label="Remove image"
                      className="absolute top-1 right-1 rounded-full bg-black/70 p-0.5 text-white hover:bg-black cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                <span className="text-[11px] font-medium text-[#77766F] tabular-nums">
                  {pendingImages.length}/{MAX_CHAT_IMAGES}
                </span>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex items-center gap-2">
        <input
          type="text"
          value={chatText}
          onChange={(e) => setChatText(e.target.value)}
          disabled={disabled}
          placeholder={disabled ? 'Account suspended' : `Message ${communityName}...`}
          className="min-w-0 flex-1 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-xs sm:text-sm text-[#20211F] placeholder:text-[#77766F] focus:border-[#526457] focus:bg-white focus:outline-none disabled:opacity-50"
        />
        <button
          type="button"
          onClick={() => imageInputRef.current?.click()}
          disabled={disabled || pendingImages.length >= MAX_CHAT_IMAGES}
          className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#E7E3DC] text-[#77766F] transition hover:bg-slate-50 hover:text-[#526457] disabled:opacity-40"
          title={`Attach image (${pendingImages.length}/${MAX_CHAT_IMAGES})`}
          aria-label="Attach image"
        >
          <ImagePlus className="h-4 w-4" />
        </button>
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          multiple
          disabled={disabled || pendingImages.length >= MAX_CHAT_IMAGES}
          onChange={handleChatImageUpload}
          className="hidden"
        />
        <label
          className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#E7E3DC] text-[#77766F] transition hover:bg-slate-50 hover:text-[#526457]"
          title="Attach file"
        >
          <Paperclip className="h-4 w-4" />
          <input
            type="file"
            disabled={disabled}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) setAttachedFile(f.name);
              e.target.value = '';
            }}
            className="hidden"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <IdentitySelectorPill
          displayName={userDisplayName}
          isAnonymous={chatAnon}
          onChange={setChatAnon}
        />
        <button
          type="submit"
          disabled={
            disabled ||
            isUploadingImages ||
            hasImageError ||
            (!chatText.trim() && !attachedFile && readyImages.length === 0)
          }
          className="inline-flex items-center gap-1.5 rounded-full bg-[#3F4E42] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-[#324035] disabled:opacity-40 cursor-pointer"
        >
          <Send className="h-3.5 w-3.5" />
          Send
        </button>
      </div>
    </form>
  );
};

export const ChatComposer = React.memo(ChatComposerInner);
