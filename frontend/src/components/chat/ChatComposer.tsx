import React, { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ImagePlus, Paperclip, Send } from 'lucide-react';
import type { CommunityMessage } from '../../types';
import { apiClient, isBackendConfigured } from '../../services/api';
import { authStorage } from '../../features/auth/mockAuth';
import { compressImageToWebP } from '../../utils/imageCompress';
import { IdentitySelectorPill } from '../../features/anonymous-system/IdentityBadge';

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
    mediaIds?: string[]
  ) => void;
}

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
  const [attachedImage, setAttachedImage] = useState('');
  const [attachedMediaIds, setAttachedMediaIds] = useState<string[]>([]);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [chatUploadError, setChatUploadError] = useState<string | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const handleChatImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).slice(0, 4 - attachedMediaIds.length);
    e.target.value = '';
    if (!files.length) return;
    setChatUploadError(null);
    if (isBackendConfigured() && authStorage.getToken()) {
      setUploadingImage(true);
      try {
        for (const file of files) {
          const compressed = await compressImageToWebP(file, {
            maxDimension: 2048,
            quality: 0.82,
          });
          const res = await apiClient.uploadFileDirectToR2(compressed, 'chat_attachment');
          if (!attachedImage) {
            setAttachedImage(res.media.accessUrl || res.media.publicUrl || '');
          }
          setAttachedMediaIds((prev) => [...prev, res.media.id].slice(0, 4));
        }
      } catch (err) {
        setChatUploadError(
          err instanceof Error
            ? err.message
            : 'Image upload failed. Please wait a moment and try again.'
        );
      } finally {
        setUploadingImage(false);
      }
      return;
    }
    const compressed = await compressImageToWebP(files[0], {
      maxDimension: 2048,
      quality: 0.82,
    });
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setAttachedImage(reader.result);
    };
    reader.readAsDataURL(compressed);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (disabled || uploadingImage) return;
    if (!chatText.trim() && !attachedFile && !attachedImage) return;
    onSend(
      communityId,
      chatText.trim() || (attachedFile ? `Shared ${attachedFile}` : 'Shared an image'),
      chatAnon,
      replyTarget,
      attachedFile || undefined,
      attachedImage || undefined,
      attachedMediaIds.length > 0 ? attachedMediaIds : undefined
    );
    setChatText('');
    onClearReply();
    setAttachedFile('');
    setAttachedImage('');
    setAttachedMediaIds([]);
    setChatUploadError(null);
  };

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
      className="shrink-0 space-y-2 border-t border-[#E7E3DC] bg-white px-3.5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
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

        {chatUploadError && (
          <motion.div
            key="upload-error"
            {...animProps}
            className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] text-rose-700"
          >
            {chatUploadError}
          </motion.div>
        )}

        {(attachedFile || attachedImage || uploadingImage) && (
          <motion.div
            key="attachments"
            {...animProps}
            className="flex flex-wrap gap-2 text-[11px]"
          >
            {uploadingImage && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E3DC] bg-[#F5F2EC] px-2.5 py-1 font-medium text-[#526457]">
                Uploading image...
              </span>
            )}
            {attachedFile && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E3DC] bg-[#F5F2EC] px-2.5 py-1 font-medium">
                <Paperclip className="h-3 w-3 text-[#526457]" />
                {attachedFile}
                <button
                  type="button"
                  onClick={() => setAttachedFile('')}
                  className="ml-1 font-bold text-rose-600"
                  aria-label="Remove file"
                >
                  ×
                </button>
              </span>
            )}
            {attachedImage && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E3DC] bg-[#F5F2EC] px-2.5 py-1 font-medium">
                <ImagePlus className="h-3 w-3 text-[#526457]" />
                {attachedMediaIds.length > 1
                  ? `${attachedMediaIds.length} images attached`
                  : 'Image attached'}
                <button
                  type="button"
                  onClick={() => {
                    setAttachedImage('');
                    setAttachedMediaIds([]);
                  }}
                  className="ml-1 font-bold text-rose-600"
                  aria-label="Remove image"
                >
                  ×
                </button>
              </span>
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
        <label
          className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#E7E3DC] text-[#77766F] transition hover:bg-slate-50 hover:text-[#526457]"
          title="Attach image"
        >
          <ImagePlus className="h-4 w-4" />
          <input
            type="file"
            accept="image/*"
            multiple
            disabled={disabled || uploadingImage || attachedMediaIds.length >= 4}
            onChange={handleChatImageUpload}
            className="hidden"
          />
        </label>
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
          disabled={disabled || uploadingImage || (!chatText.trim() && !attachedFile && !attachedImage)}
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
