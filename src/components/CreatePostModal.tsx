import React, { useState } from 'react';
import { BarChart3, Eye, ImagePlus, Plus, Sparkles, Trash2 } from 'lucide-react';
import type { CommunityPost, PostCategory, UserProfile } from '../types';
import { Modal } from './Modal';
import { AnonymousModeToggle } from '../features/anonymous-system/IdentityBadge';
import { PostCard } from './PostCard';
import { cn } from '../utils/cn';

const CATEGORIES: PostCategory[] = [
  'General',
  'Campus Life',
  'Opinions',
  'Confessions',
  'Questions',
  'Events',
  'Achievements',
  'Random Talks',
  'Campus Stories',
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
  onPublish: (post: CommunityPost) => void;
}

export const CreatePostModal: React.FC<CreatePostModalProps> = ({
  open,
  onClose,
  user,
  initialCategory = 'Campus Life',
  initialAnonymous,
  initialWithPoll = false,
  onPublish,
}) => {
  const [category, setCategory] = useState<PostCategory>(initialCategory);
  const [isAnonymous, setIsAnonymous] = useState<boolean>(
    initialAnonymous ?? (initialCategory === 'Confessions' || user.defaultAnonymous)
  );
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [showImagePicker, setShowImagePicker] = useState(false);
  const [includePoll, setIncludePoll] = useState(initialWithPoll);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [showPreview, setShowPreview] = useState(false);

  // Sync defaults when modal opens with specific preset intent
  React.useEffect(() => {
    if (open) {
      setCategory(initialCategory);
      setIsAnonymous(
        initialAnonymous ?? (initialCategory === 'Confessions' || user.defaultAnonymous)
      );
      setIncludePoll(initialWithPoll);
      setShowPreview(false);
    }
  }, [open, initialCategory, initialAnonymous, initialWithPoll, user.defaultAnonymous]);

  const cleanTags = tagsInput
    .split(',')
    .map((t) => t.trim().replace(/^#/, ''))
    .filter(Boolean)
    .slice(0, 4);

  const validPollOptions = pollOptions.map((o) => o.trim()).filter(Boolean);

  const buildDraftPost = (): CommunityPost => ({
    id: `post-${Date.now()}`,
    isAnonymous,
    ...(isAnonymous
      ? {}
      : {
          author: {
            id: user.id,
            name: user.name,
            handle: user.handle,
            avatarColor: user.avatarColor,
            initials: user.initials,
            department: user.department,
            year: user.year,
            verified: true,
          },
        }),
    category,
    title: title.trim() || undefined,
    content: content.trim() || 'Your post content preview will appear here.',
    imageUrl: imageUrl.trim() || undefined,
    tags: cleanTags.length > 0 ? cleanTags : [category.replace(/\s+/g, '')],
    timestamp: 'Just now',
    createdAtMs: Date.now(),
    likes: 0,
    shares: 0,
    comments: [],
    isHotTake: category === 'Opinions',
    poll:
      includePoll && validPollOptions.length >= 2
        ? {
            question: pollQuestion.trim() || title.trim() || 'Campus Poll',
            endsIn: '24h left',
            options: validPollOptions.map((text, idx) => ({
              id: `opt-${idx}-${Date.now()}`,
              text,
              votes: 0,
            })),
          }
        : undefined,
  });

  const handlePublish = (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;
    onPublish(buildDraftPost());
    setTitle('');
    setContent('');
    setTagsInput('');
    setImageUrl('');
    setPollQuestion('');
    setPollOptions(['', '']);
    setIncludePoll(false);
    setShowImagePicker(false);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create on DLink"
      subtitle="Share with your campus publicly or switch to Anonymous Mode."
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4">
        {/* Top identity toggle — always clearly visible */}
        <AnonymousModeToggle
          isAnonymous={isAnonymous}
          onChange={setIsAnonymous}
          label="Posting as"
        />

        {/* Preview switch */}
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[#525260]">
            {showPreview ? 'Live Card Preview' : 'Compose Details'}
          </span>
          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition',
              showPreview
                ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                : 'border-[#E4E4EA] bg-white text-[#525260] hover:bg-slate-50'
            )}
          >
            <Eye className="h-3.5 w-3.5" />
            {showPreview ? 'Back to Editor' : 'Preview Post'}
          </button>
        </div>

        {showPreview ? (
          <div className="space-y-3">
            <PostCard
              post={buildDraftPost()}
              defaultAnonymous={isAnonymous}
              onToggleLike={() => {}}
              onToggleBookmark={() => {}}
              onShare={() => {}}
              onVotePoll={() => {}}
              onAddComment={() => {}}
              onAddReply={() => {}}
              onToggleCommentLike={() => {}}
              onReportPost={() => {}}
              previewMode
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowPreview(false)}
                className="rounded-xl border border-[#E4E4EA] px-4 py-2 text-xs font-semibold text-[#525260] hover:bg-slate-50"
              >
                Edit
              </button>
              <button
                type="button"
                disabled={!content.trim()}
                onClick={(e) => handlePublish(e as unknown as React.FormEvent)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Publish Now
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handlePublish} className="space-y-3.5">
            {/* Category pills */}
            <div>
              <label className="block text-xs font-semibold text-[#525260] mb-1.5">
                Category
              </label>
              <div className="flex flex-wrap gap-1.5">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setCategory(cat);
                      if (cat === 'Confessions') setIsAnonymous(true);
                    }}
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs font-medium transition',
                      category === cat
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-[#E4E4EA] bg-white text-[#525260] hover:border-indigo-300'
                    )}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Headline (optional)"
              className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-sm font-medium text-[#17171B] placeholder:text-[#7E7E8F] focus:border-indigo-400 focus:bg-white focus:outline-none"
            />

            <textarea
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={
                isAnonymous
                  ? 'Express yourself openly and respectfully. Your identity stays hidden...'
                  : "What's happening on campus today?"
              }
              className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2.5 text-sm text-[#17171B] placeholder:text-[#7E7E8F] focus:border-indigo-400 focus:bg-white focus:outline-none resize-none"
              required
            />

            <input
              type="text"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="Tags separated by commas (e.g. HostelLife, Midsems)"
              className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs text-[#17171B] placeholder:text-[#7E7E8F] focus:border-indigo-400 focus:bg-white focus:outline-none"
            />

            {/* Optional Image Panel */}
            {showImagePicker && (
              <div className="rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#17171B]">Attach Image</span>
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
                  placeholder="Paste image URL or pick a campus preset below..."
                  className="w-full rounded-lg border border-[#E4E4EA] bg-white px-3 py-1.5 text-xs focus:border-indigo-400 focus:outline-none"
                />
                <div className="flex flex-wrap gap-2">
                  {SAMPLE_CAMPUS_IMAGES.map((img) => (
                    <button
                      key={img.label}
                      type="button"
                      onClick={() => setImageUrl(img.url)}
                      className="rounded-lg border border-[#E4E4EA] bg-white px-2.5 py-1 text-[11px] font-medium text-[#525260] hover:border-indigo-300"
                    >
                      Use: {img.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Optional Poll Builder */}
            {includePoll && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-indigo-950">Interactive Poll</span>
                  <button
                    type="button"
                    onClick={() => setIncludePoll(false)}
                    className="text-[11px] font-medium text-rose-600 hover:underline"
                  >
                    Remove poll
                  </button>
                </div>
                <input
                  type="text"
                  value={pollQuestion}
                  onChange={(e) => setPollQuestion(e.target.value)}
                  placeholder="Poll question..."
                  className="w-full rounded-lg border border-[#E4E4EA] bg-white px-3 py-1.5 text-xs focus:border-indigo-400 focus:outline-none"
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
                        className="flex-1 rounded-lg border border-[#E4E4EA] bg-white px-3 py-1.5 text-xs focus:border-indigo-400 focus:outline-none"
                      />
                      {pollOptions.length > 2 && (
                        <button
                          type="button"
                          onClick={() =>
                            setPollOptions(pollOptions.filter((_, i) => i !== idx))
                          }
                          className="p-1.5 text-[#7E7E8F] hover:text-rose-600"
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
                    className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add option
                  </button>
                )}
              </div>
            )}

            {/* Attachments & Submit */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F0F0F5] pt-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowImagePicker((v) => !v)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition',
                    showImagePicker
                      ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                      : 'border-[#E4E4EA] text-[#525260] hover:bg-slate-50'
                  )}
                >
                  <ImagePlus className="h-3.5 w-3.5" /> Image
                </button>
                <button
                  type="button"
                  onClick={() => setIncludePoll((v) => !v)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition',
                    includePoll
                      ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                      : 'border-[#E4E4EA] text-[#525260] hover:bg-slate-50'
                  )}
                >
                  <BarChart3 className="h-3.5 w-3.5" /> Poll
                </button>
              </div>

              <button
                type="submit"
                disabled={!content.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-40 transition"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {isAnonymous ? 'Post Anonymously' : 'Publish Post'}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
};
