import React, { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, MessageCircle, Send } from 'lucide-react';
import { Modal } from './Modal';
import type { SharePayload } from '../utils/share';

interface ShareSheetModalProps {
  open: boolean;
  payload: SharePayload | null;
  onClose: () => void;
}

export const ShareSheetModal: React.FC<ShareSheetModalProps> = ({
  open,
  payload,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) setCopied(false);
  }, [open, payload?.url]);

  if (!payload) return null;

  const combinedText = [payload.title, payload.text, payload.url]
    .filter(Boolean)
    .join('\n');

  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(combinedText)}`;
  const telegramUrl = `https://t.me/share/url?url=${encodeURIComponent(
    payload.url
  )}&text=${encodeURIComponent(payload.title || payload.text)}`;
  const xUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(
    [payload.title, payload.text].filter(Boolean).join(' — ').slice(0, 220)
  )}&url=${encodeURIComponent(payload.url)}`;

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(payload.url);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Share with Campus"
      subtitle="Send via your favorite app or copy the direct link."
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4">
        <div className="rounded-2xl border border-[#E7E3DC] bg-[#F5F2EC] p-3.5 space-y-1">
          <p className="text-xs font-bold text-[#20211F] line-clamp-1">
            {payload.title}
          </p>
          {payload.text && (
            <p className="text-xs text-[#55544E] line-clamp-2">{payload.text}</p>
          )}
          <p className="text-[11px] font-mono text-[#77766F] truncate pt-0.5">
            {payload.url}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onClose}
            className="flex items-center gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-3 text-xs font-bold text-emerald-900 hover:bg-emerald-100 transition active:scale-95"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-600 text-white shrink-0">
              <MessageCircle className="h-4 w-4" />
            </span>
            <span>WhatsApp</span>
          </a>

          <a
            href={telegramUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onClose}
            className="flex items-center gap-2.5 rounded-2xl border border-sky-200 bg-sky-50/70 px-3.5 py-3 text-xs font-bold text-sky-900 hover:bg-sky-100 transition active:scale-95"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-500 text-white shrink-0">
              <Send className="h-4 w-4" />
            </span>
            <span>Telegram</span>
          </a>

          <a
            href={xUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onClose}
            className="flex items-center gap-2.5 rounded-2xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-3 text-xs font-bold text-[#20211F] hover:bg-[#EDE8DF] transition active:scale-95"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#20211F] text-white shrink-0">
              <ExternalLink className="h-4 w-4" />
            </span>
            <span>X / Twitter</span>
          </a>

          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-2.5 rounded-2xl border border-[#E7E3DC] bg-white px-3.5 py-3 text-xs font-bold text-[#20211F] hover:bg-[#F5F2EC] transition active:scale-95"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#526457] text-white shrink-0">
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            </span>
            <span>{copied ? 'Copied!' : 'Copy Link'}</span>
          </button>
        </div>
      </div>
    </Modal>
  );
};
