import React, { useState } from 'react';
import {
  BarChart3,
  Eye,
  ImagePlus,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Community,
  CommunityPost,
  PostCategory,
  UserProfile,
} from '../types';
import { Modal } from './Modal';
import { IdentitySelectorPill } from '../features/anonymous-system/IdentityBadge';
import { PostCard } from './PostCard';
import { cn } from '../utils/cn';
import { apiClient, isBackendConfigured } from '../services/api';
import { authStorage } from '../features/auth/mockAuth';

const CATEGORIES: { id: PostCategory; label: string }[] = [
  { id: 'campus_voice', label: 'Campus Voice' },
  { id: 'opinion', label: 'Opinion' },
  { id: 'question', label: 'Question' },
  { id: 'experience', label: 'Experience' },
  { id: 'confession', label: 'Confession' },
  { id: 'poll', label: 'Poll' },
];

const SAMPLE_CAMPUS_IMAGES = [
  {
    label: 'SRM AP Quad',
    url: 'https://images.unsplash.com/photo-1541339907198-e08756dedf3f?auto=format&fit=crop&w=1000&q=80',
  },
  {
    label: 'Study Group',
    url: 'https://images.unsplash.com/photo-1522202176988-66273c2fd55f?auto=format&fit=crop&w=1000&q=80',
  },
];

interface CreatePostModalProps {
  open: boolean;
  onClose: () => void;
  user: UserProfile;
  communities: Community[];
  initialCategory?: PostCategory;
  initialAnonymous?: boolean;
  initialWithPoll?: boolean;
  initialCommunityId?: string;
  onPublish: (post: CommunityPost) => void;
}

export const CreatePostModal: React.FC<CreatePostModalProps> = ({
  open,
  onClose,
  user,
  communities,
  initialCategory = 'campus_voice',
  initialAnonymous,
  initialWithPoll = false,
  initialCommunityId,
  onPublish,
}) => {
  const [category, setCategory] = useState<PostCategory>(initialCategory);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadingImages, setUploadingImages] = useState(false);
  const [isAnonymous, setIsAnonymous] = useState<boolean>(
    initialAnonymous ?? (initialCategory === 'confession' || user.defaultAnonymous)
  );
  const [communityId, setCommunityId] = useState<string>(initialCommunityId ?? '');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [showImagePicker, setShowImagePicker] = useState(false);
  const [includePoll, setIncludePoll] = useState(initialWithPoll);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [showPreview, setShowPreview] = useState(false);

  React.useEffect(() => {
    if (open) {
      setCategory(initialCategory);
      setIsAnonymous(
        initialAnonymous ?? (initialCategory === 'confession' || user.defaultAnonymous)
      );
      setCommunityId(initialCommunityId ?? '');
      setIncludePoll(initialWithPoll || initialCategory === 'poll');
      setShowPreview(false);
    }
  }, [
    open,
    initialCategory,
    initialAnonymous,
    initialWithPoll,
    initialCommunityId,
    user.defaultAnonymous,
  ]);

  const selectedCommunity = communities.find((c) => c.id === communityId);

  const cleanTags = tagsInput
    .split(',')
    .map((t) => t.trim().replace(/^#/, ''))
    .filter(Boolean)
    .slice(0, 4);

  const validPollOptions = pollOptions.map((o) => o.trim()).filter(Boolean);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).slice(0, 4 - imageUrls.length);
    e.target.value = '';
    setUploadError(null);
    if (isBackendConfigured() && authStorage.getToken()) {
      setUploadingImages(true);
      try {
        for (const file of files) {
          try {
            const res = await apiClient.uploadFileDirectToR2(file, 'post_image');
            const url = res.media.variants?.feedUrl || res.media.publicUrl;
            if (url) {
              setImageUrls((prev) => [...prev, url].slice(0, 4));
            }
          } catch (err) {
            setUploadError(
              err instanceof Error
                ? err.message
                : 'Image upload failed. Please wait a moment and try again.'
            );
            break;
          }
        }
      } finally {
        setUploadingImages(false);
      }
      return;
    }
    files.forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setImageUrls((prev) => [...prev, reader.result as string].slice(0, 4));
        }
      };
      reader.readAsDataURL(file);
    });
  };

  const addImageUrl = () => {
    const trimmed = imageUrlInput.trim();
    if (!trimmed || imageUrls.length >= 4) return;
    setImageUrls((prev) => [...prev, trimmed]);
    setImageUrlInput('');
  };

  const buildDraftPost = (): CommunityPost => ({
    id: `post-${Date.now()}`,
    communityId: communityId || undefined,
    communityName: selectedCommunity?.name,
    category: includePoll && validPollOptions.length >= 2 ? 'poll' : category,
    isAnonymous,
    realAuthorId: user.id,
    isOwnPost: true,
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
    title: title.trim() || undefined,
    content: content.trim() || 'Your post preview will appear here.',
    imageUrl: imageUrls[0],
    imageUrls: imageUrls.length > 0 ? imageUrls : undefined,
    tags: cleanTags.length > 0 ? cleanTags : ['SRMAP'],
    timestamp: 'Just now',
    createdAtMs: Date.now(),
    likes: 0,
    reactions: {},
    shares: 0,
    comments: [],
    moderationStatus: 'published',
    reportedBy: [],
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
    setImageUrls([]);
    setImageUrlInput('');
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
      title="Create Post"
      subtitle="Share with SRM AP publicly or switch to Anonymous Mode."
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <IdentitySelectorPill
            displayName={user.displayName}
            isAnonymous={isAnonymous}
            onChange={setIsAnonymous}
          />
          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition',
              showPreview
                ? 'border-[#526457] bg-[#EDF1EE] text-[#526457]'
                : 'border-[#E7E3DC] bg-white text-[#55544E] hover:bg-slate-50'
            )}
          >
            <Eye className="h-3.5 w-3.5" />
            {showPreview ? 'Back to Editor' : 'Preview'}
          </button>
        </div>

        {showPreview ? (
          <div className="space-y-3">
            <PostCard
              post={buildDraftPost()}
              currentUserId={user.id}
              currentUserDisplayName={user.displayName}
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
                className="rounded-xl border border-[#E7E3DC] px-4 py-2 text-xs font-semibold text-[#55544E]"
              >
                Edit
              </button>
              <button
                type="button"
                disabled={!content.trim()}
                onClick={(e) => handlePublish(e as unknown as React.FormEvent)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#526457] px-4 py-2 text-xs font-semibold text-white hover:bg-[#435348] disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Publish Now
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handlePublish} className="space-y-3.5">
            {/* Community Selector */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#77766F] mb-1">
                Post to Community
              </label>
              <select
                value={communityId}
                onChange={(e) => setCommunityId(e.target.value)}
                className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs font-medium text-[#20211F] focus:border-[#526457] focus:bg-white focus:outline-none"
              >
                <option value="">General SRM AP Feed</option>
                {communities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Category pills */}
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setCategory(cat.id);
                    if (cat.id === 'confession') setIsAnonymous(true);
                    if (cat.id === 'poll') setIncludePoll(true);
                  }}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs font-medium transition',
                    category === cat.id
                      ? 'border-[#526457] bg-[#526457] text-white'
                      : 'border-[#E7E3DC] bg-white text-[#55544E] hover:border-[#526457]/40'
                  )}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Headline (optional)"
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-sm font-medium text-[#20211F] placeholder:text-[#77766F] focus:border-[#526457] focus:bg-white focus:outline-none"
            />

            <textarea
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={
                isAnonymous
                  ? 'Express yourself openly and respectfully. Your identity stays hidden from students...'
                  : "What's happening at SRM AP today?"
              }
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2.5 text-sm text-[#20211F] placeholder:text-[#77766F] focus:border-[#526457] focus:bg-white focus:outline-none resize-none"
              required
            />

            <input
              type="text"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="Tags (comma separated, e.g. HostelLife, Midsems)"
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-xs text-[#20211F] placeholder:text-[#77766F] focus:border-[#526457] focus:bg-white focus:outline-none"
            />

            {/* Multi-Image Attachment Panel */}
            {showImagePicker && (
              <div className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#20211F]">
                    Images ({imageUrls.length}/4)
                  </span>
                  <label className="cursor-pointer rounded-lg bg-[#526457] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#435348]">
                    Upload from Device
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>

                <div className="flex gap-1.5">
                  <input
                    type="url"
                    value={imageUrlInput}
                    onChange={(e) => setImageUrlInput(e.target.value)}
                    placeholder="Or paste an image URL..."
                    className="flex-1 rounded-lg border border-[#E7E3DC] bg-white px-3 py-1.5 text-xs focus:border-[#526457] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={addImageUrl}
                    className="rounded-lg border border-[#E7E3DC] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#526457]"
                  >
                    Add
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {SAMPLE_CAMPUS_IMAGES.map((img) => (
                    <button
                      key={img.label}
                      type="button"
                      onClick={() =>
                        imageUrls.length < 4 && setImageUrls((prev) => [...prev, img.url])
                      }
                      className="rounded-lg border border-[#E7E3DC] bg-white px-2.5 py-1 text-[11px] font-medium text-[#55544E] hover:border-[#526457]/40"
                    >
                      + {img.label}
                    </button>
                  ))}
                </div>

                {uploadingImages && (
                  <p className="text-[11px] font-medium text-[#526457]">
                    Uploading and optimizing image...
                  </p>
                )}

                {uploadError && (
                  <p className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700">
                    {uploadError}
                  </p>
                )}

                {imageUrls.length > 0 && (
                  <div className="grid grid-cols-4 gap-2 pt-1">
                    {imageUrls.map((url, idx) => (
                      <div key={idx} className="relative rounded-lg overflow-hidden border border-[#E7E3DC]">
                        <img src={url} alt="" className="h-16 w-full object-cover" />
                        <button
                          type="button"
                          onClick={() =>
                            setImageUrls((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="absolute top-1 right-1 rounded-full bg-slate-900/75 p-0.5 text-white"
                          aria-label="Remove image"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Poll Builder */}
            {includePoll && (
              <div className="rounded-xl border border-blue-200 bg-[#EDF1EE]/50 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#20211F]">Interactive Poll</span>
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
                  className="w-full rounded-lg border border-[#E7E3DC] bg-white px-3 py-1.5 text-xs focus:border-[#526457] focus:outline-none"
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
                        className="flex-1 rounded-lg border border-[#E7E3DC] bg-white px-3 py-1.5 text-xs focus:border-[#526457] focus:outline-none"
                      />
                      {pollOptions.length > 2 && (
                        <button
                          type="button"
                          onClick={() =>
                            setPollOptions(pollOptions.filter((_, i) => i !== idx))
                          }
                          className="p-1.5 text-[#77766F] hover:text-rose-600"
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
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#526457] hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add option
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowImagePicker((v) => !v)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition',
                    showImagePicker
                      ? 'border-[#526457] bg-[#EDF1EE] text-[#526457]'
                      : 'border-[#E7E3DC] text-[#55544E] hover:bg-slate-50'
                  )}
                >
                  <ImagePlus className="h-3.5 w-3.5" /> Images
                </button>
                <button
                  type="button"
                  onClick={() => setIncludePoll((v) => !v)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition',
                    includePoll
                      ? 'border-[#526457] bg-[#EDF1EE] text-[#526457]'
                      : 'border-[#E7E3DC] text-[#55544E] hover:bg-slate-50'
                  )}
                >
                  <BarChart3 className="h-3.5 w-3.5" /> Poll
                </button>
              </div>

              <button
                type="submit"
                disabled={!content.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#526457] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#435348] disabled:opacity-40 transition"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {isAnonymous ? 'Post Anonymously' : 'Publish'}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
};
