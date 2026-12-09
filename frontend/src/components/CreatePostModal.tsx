import React, { useEffect, useRef, useState } from 'react';
import { BarChart3, ChevronDown, Hash, ImagePlus, Plus, Trash2, VenetianMask, X } from 'lucide-react';
import type { CommunityPost, PostCategory, UserProfile } from '../types';
import { Modal } from './Modal';
import { IdentitySelectorPill } from '../features/anonymous-system/IdentityBadge';
import { CATEGORY_LABELS } from './PostCard';
import { cn } from '../utils/cn';

const CATEGORIES: PostCategory[] = [
  'campus_voice',
  'opinion',
  'confession',
  'experience',
  'poll',
];

const SAMPLE_CAMPUS_IMAGES = [
  {
    label: 'Campus Quad Sunset',
    url: 'https://images.unsplash.com/photo-1541339907198-e08756dedf3f?auto=format&fit=crop&w=1000&q=80',
  },
  {
    label: 'Study Desk',
    url: 'https://images.unsplash.com/photo-1522202176988-66273c2fd55f?auto=format&fit=crop&w=1000&q=80',
  },
];

interface CreatePostModalProps {
  open: boolean;
  onClose: () => void;
  user: UserProfile;
  initialCategory?: PostCategory;
  initialAnonymous?: boolean;
  initialWithPoll?: boolean;
  communityId?: string;
  communityName?: string;
  onPublish: (post: CommunityPost) => void;
}

export const CreatePostModal: React.FC<CreatePostModalProps> = ({
  open,
  onClose,
  user,
  initialCategory = 'campus_voice',
  initialAnonymous,
  initialWithPoll = false,
  communityId,
  communityName,
  onPublish,
}) => {
  const [category, setCategory] = useState<PostCategory>(initialCategory);
  const [isAnonymous, setIsAnonymous] = useState<boolean>(
    initialAnonymous ?? (initialCategory === 'confession' || user.defaultAnonymous)
  );
  const [showHeadline, setShowHeadline] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [showTags, setShowTags] = useState(false);
  const [tagsInput, setTagsInput] = useState('');
  const [showImagePicker, setShowImagePicker] = useState(false);
  const [imageUrl, setImageUrl] = useState('');
  const [includePoll, setIncludePoll] = useState(initialWithPoll);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) {
      setCategory(initialCategory);
      setIsAnonymous(
        initialAnonymous ?? (initialCategory === 'confession' || user.defaultAnonymous)
      );
      setIncludePoll(initialWithPoll || initialCategory === 'poll');
    }
  }, [open, initialCategory, initialAnonymous, initialWithPoll, user.defaultAnonymous]);

  // Auto-expand borderless textarea cleanly as the student types
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(108, el.scrollHeight)}px`;
  }, [content, open]);

  const cleanTags = tagsInput
    .split(',')
    .map((t) => t.trim().replace(/^#/, ''))
    .filter(Boolean)
    .slice(0, 4);

  const validPollOptions = pollOptions.map((o) => o.trim()).filter(Boolean);

  const handlePublish = (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;

    const newPost: CommunityPost = {
      id: `post-${Date.now()}`,
      ...(communityId ? { communityId } : {}),
      category,
      isAnonymous,
      realAuthorId: user.id,
      ...(isAnonymous
        ? {}
        : {
            author: {
              id: user.id,
              name: user.displayName,
              handle: user.handle,
              avatarColor: user.avatarColor,
              initials: user.initials,
              department: user.department,
              year: user.year,
              verified: true,
            },
          }),
      title: showHeadline && title.trim() ? title.trim() : undefined,
      content: content.trim(),
      imageUrl: imageUrl.trim() || undefined,
      tags:
        cleanTags.length > 0
          ? cleanTags
          : [CATEGORY_LABELS[category].replace(/\s+/g, '')],
      timestamp: 'Just now',
      createdAtMs: Date.now(),
      likes: 0,
      shares: 0,
      comments: [],
      moderationStatus: 'published',
      reportedBy: [],
      poll:
        includePoll && validPollOptions.length >= 2
          ? {
              question:
                pollQuestion.trim() ||
                (showHeadline ? title.trim() : '') ||
                'Campus Poll',
              endsIn: '24h left',
              options: validPollOptions.map((text, idx) => ({
                id: `opt-${idx}-${Date.now()}`,
                text,
                votes: 0,
              })),
            }
          : undefined,
    };

    onPublish(newPost);
    setTitle('');
    setShowHeadline(false);
    setContent('');
    setTagsInput('');
    setShowTags(false);
    setImageUrl('');
    setShowImagePicker(false);
    setPollQuestion('');
    setPollOptions(['', '']);
    setIncludePoll(false);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={communityName ? `New post in ${communityName}` : 'New Post'}
      maxWidthClass="max-w-lg"
      hideHeader
      bodyClassName="p-0"
    >
      <form onSubmit={handlePublish} className="flex flex-col">
        {/* Clean Sheet Header: Cancel on Left, Publish Pill on Right */}
        <div className="flex items-center justify-between border-b border-slate-200/80 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-sm font-medium text-[#64748B] hover:text-[#0F172A] transition"
          >
            Cancel
          </button>

          <span className="font-display text-sm font-bold tracking-tight text-[#0F172A]">
            {communityName ? communityName : 'New Post'}
          </span>

          <button
            type="submit"
            disabled={!content.trim()}
            className="rounded-full bg-[#1E3A8A] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-40 transition"
          >
            Publish
          </button>
        </div>

        {/* Composer Body */}
        <div className="p-4 space-y-3">
          {/* Author Row: Avatar + Identity Selector Pill + Compact Category Dropdown Pill */}
          <div className="flex items-start gap-3">
            <div className="pt-0.5 shrink-0">
              {isAnonymous ? (
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-900 text-blue-100">
                  <VenetianMask className="h-4 w-4" />
                </span>
              ) : (
                <span
                  className={cn(
                    'flex h-9 w-9 items-center justify-center rounded-full font-display text-xs font-bold',
                    user.avatarColor
                  )}
                >
                  {user.initials}
                </span>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <IdentitySelectorPill
                  displayName={user.displayName}
                  isAnonymous={isAnonymous}
                  onChange={setIsAnonymous}
                />

                {/* Compact Category Dropdown Pill */}
                <div className="relative inline-flex items-center">
                  <select
                    aria-label="Post category"
                    value={category}
                    onChange={(e) => {
                      const nextCat = e.target.value as PostCategory;
                      setCategory(nextCat);
                      if (nextCat === 'confession') setIsAnonymous(true);
                      if (nextCat === 'poll') setIncludePoll(true);
                    }}
                    className="appearance-none rounded-full border border-blue-200/80 bg-[#EFF6FF] pl-3 pr-7 py-1.5 text-xs font-semibold text-[#1E3A8A] focus:outline-none focus:ring-2 focus:ring-[#1E3A8A]/20 cursor-pointer"
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 h-3 w-3 text-[#1E3A8A]" />
                </div>
              </div>

              {/* Optional Subtle Headline Toggle / Input */}
              {showHeadline ? (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Add a headline..."
                    className="flex-1 bg-transparent text-sm font-bold tracking-tight text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setShowHeadline(false);
                      setTitle('');
                    }}
                    className="rounded p-1 text-[#94A3B8] hover:text-[#0F172A]"
                    aria-label="Remove headline"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowHeadline(true)}
                  className="text-[11px] font-medium text-[#64748B] hover:text-[#1E3A8A] transition"
                >
                  + Add headline
                </button>
              )}

              {/* Borderless Auto-Expanding Textarea */}
              <textarea
                ref={textareaRef}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="What's on your mind?"
                className="w-full resize-none border-0 bg-transparent p-0 text-sm leading-relaxed text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:ring-0"
                required
              />

              {/* Inline Image Attachment (Only when toggled) */}
              {showImagePicker && (
                <div className="rounded-xl border border-slate-200/80 bg-[#F8FAFC] p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-[#475569]">
                      Attach Image
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowImagePicker(false);
                        setImageUrl('');
                      }}
                      className="text-[11px] font-medium text-rose-600 hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                  <input
                    type="url"
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    placeholder="Paste image URL or select a campus preset..."
                    className="w-full rounded-lg border border-slate-200/80 bg-white px-3 py-1.5 text-xs focus:border-[#1E3A8A] focus:outline-none"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {SAMPLE_CAMPUS_IMAGES.map((img) => (
                      <button
                        key={img.label}
                        type="button"
                        onClick={() => setImageUrl(img.url)}
                        className="rounded-full border border-slate-200/80 bg-white px-2.5 py-1 text-[11px] font-medium text-[#475569] hover:border-[#1E3A8A]"
                      >
                        {img.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Inline Poll Builder (Only when Poll is toggled) */}
              {includePoll && (
                <div className="rounded-xl border border-blue-200/80 bg-[#EFF6FF]/60 p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-[#1E3A8A]">
                      Poll Options
                    </span>
                    <button
                      type="button"
                      onClick={() => setIncludePoll(false)}
                      className="text-[11px] font-medium text-rose-600 hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                  <input
                    type="text"
                    value={pollQuestion}
                    onChange={(e) => setPollQuestion(e.target.value)}
                    placeholder="Poll question..."
                    className="w-full rounded-lg border border-slate-200/80 bg-white px-3 py-1.5 text-xs focus:border-[#1E3A8A] focus:outline-none"
                  />
                  <div className="space-y-1.5">
                    {pollOptions.map((opt, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={opt}
                          onChange={(e) => {
                            const next = [...pollOptions];
                            next[idx] = e.target.value;
                            setPollOptions(next);
                          }}
                          placeholder={`Option ${idx + 1}`}
                          className="flex-1 rounded-lg border border-slate-200/80 bg-white px-3 py-1.5 text-xs focus:border-[#1E3A8A] focus:outline-none"
                        />
                        {pollOptions.length > 2 && (
                          <button
                            type="button"
                            onClick={() =>
                              setPollOptions(pollOptions.filter((_, i) => i !== idx))
                            }
                            className="p-1 text-[#64748B] hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  {pollOptions.length < 4 && (
                    <button
                      type="button"
                      onClick={() => setPollOptions([...pollOptions, ''])}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1E3A8A] hover:underline"
                    >
                      <Plus className="h-3 w-3" /> Add option
                    </button>
                  )}
                </div>
              )}

              {/* Inline Tags Input (Only when #Tag is toggled) */}
              {showTags && (
                <div className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-3 py-2">
                  <Hash className="h-3.5 w-3.5 text-[#64748B] shrink-0" />
                  <input
                    type="text"
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                    placeholder="Tags separated by commas (e.g. HostelLife, Midsems)"
                    className="flex-1 bg-transparent text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none"
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Clean Bottom Attachment Toolbar */}
        <div className="flex items-center gap-1 border-t border-slate-100 bg-[#F8FAFC]/70 px-4 py-2.5">
          <button
            type="button"
            onClick={() => setShowImagePicker((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
              showImagePicker
                ? 'bg-[#EFF6FF] text-[#1E3A8A]'
                : 'text-[#64748B] hover:bg-white hover:text-[#0F172A]'
            )}
          >
            <ImagePlus className="h-4 w-4" />
            Image
          </button>

          <button
            type="button"
            onClick={() => setIncludePoll((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
              includePoll
                ? 'bg-[#EFF6FF] text-[#1E3A8A]'
                : 'text-[#64748B] hover:bg-white hover:text-[#0F172A]'
            )}
          >
            <BarChart3 className="h-4 w-4" />
            Poll
          </button>

          <button
            type="button"
            onClick={() => setShowTags((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
              showTags
                ? 'bg-[#EFF6FF] text-[#1E3A8A]'
                : 'text-[#64748B] hover:bg-white hover:text-[#0F172A]'
            )}
          >
            <Hash className="h-4 w-4" />
            Tag
          </button>
        </div>
      </form>
    </Modal>
  );
};
