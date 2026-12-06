import React, { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import type { CommunityPost } from '../types';
import { Modal } from './Modal';
import { cn } from '../utils/cn';

const REPORT_REASONS = [
  'Harassment, bullying, or targeted hostility',
  'Doxxing or sharing private student details',
  'Spam, scam, or unauthorized promotion',
  'Hate speech or threatening content',
  'Misinformation or academic dishonesty',
];

interface ReportModalProps {
  post: CommunityPost | null;
  onClose: () => void;
  onSubmitReport: (post: CommunityPost, reason: string) => void;
}

export const ReportModal: React.FC<ReportModalProps> = ({
  post,
  onClose,
  onSubmitReport,
}) => {
  const [selectedReason, setSelectedReason] = useState(REPORT_REASONS[0]);
  const [notes, setNotes] = useState('');

  if (!post) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const combined = notes.trim()
      ? `${selectedReason} — ${notes.trim()}`
      : selectedReason;
    onSubmitReport(post, combined);
    setNotes('');
    onClose();
  };

  return (
    <Modal
      open={Boolean(post)}
      onClose={onClose}
      title="Report Content to Campus Moderation"
      subtitle="Anonymous mode never excuses harassment, threats, or doxxing."
    >
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 flex gap-2.5 text-xs text-amber-900">
          <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
          <p>
            Reports go straight to the authorized Campus Moderation Queue. Other
            students cannot see who reported or discover anonymous authors.
          </p>
        </div>

        <div className="space-y-1.5">
          {REPORT_REASONS.map((reason) => (
            <button
              key={reason}
              type="button"
              onClick={() => setSelectedReason(reason)}
              className={cn(
                'w-full rounded-xl border px-3.5 py-2.5 text-left text-xs font-medium transition',
                selectedReason === reason
                  ? 'border-indigo-500 bg-indigo-50 text-indigo-950'
                  : 'border-[#E4E4EA] bg-white text-[#525260] hover:bg-slate-50'
              )}
            >
              {reason}
            </button>
          ))}
        </div>

        <textarea
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Optional context for moderators..."
          className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none resize-none"
        />

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#E4E4EA] px-4 py-2 text-xs font-semibold text-[#525260] hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 transition"
          >
            Submit Report
          </button>
        </div>
      </form>
    </Modal>
  );
};
