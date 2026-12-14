import React, { useState } from 'react';
import {
  Eye,
  ImagePlus,
  Sparkles,
  VenetianMask,
  X,
} from 'lucide-react';
import type {
  Community,
  CommunityPost,
  PostCategory,
  UserProfile,
} from '../types';
import { Modal } from './Modal';
import { PostCard } from './PostCard';
import { cn } from '../utils/cn';
import { apiClient, isBackendConfigured } from '../services/api';
import { authStorage } from '../features/auth/mockAuth';

const CATEGORIES: { id: PostCategory; label: string }[] = [
  { id: 'opinion', label: 'Opinion' },
  { id: 'confession', label: 'Confession' },
];

const QUICK_HASHTAGS = [
  'CampusLife',
  'HostelVibes',
  'Canteen',
  'Exams',
  'Clubs',
  'SRMAP',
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
  initialCategory = 'opinion',
  initialAnonymous,
  initialCommunityId,
  onPublish,
}) => {
  const normalizedInitialCategory: PostCategory =
    initialCategory === 'confession' ? 'confession' : 'opinion';

  const [category, setCategory] = useState<PostCategory>(normalizedInitialCategory);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadingImages, setUploadingImages] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isAnonymous, setIsAnonymous] = useState<boolean>(
    initialAnonymous ?? (normalizedInitialCategory === 'confession' || user.defaultAnonymous)
  );
  const [communityId, setCommunityId] = useState<string>(initialCommunityId ?? '');
  const [content, setContent] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [customTagInput, setCustomTagInput] = useState('');
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [showImagePicker, setShowImagePicker] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  React.useEffect(() => {
    if (open) {
      const nextCat: PostCategory =
        initialCategory === 'confession' ? 'confession' : 'opinion';
      setCategory(nextCat);
      setIsAnonymous(
        initialAnonymous ?? (nextCat === 'confession' || user.defaultAnonymous)
      );
      setCommunityId(initialCommunityId ?? '');
      setShowPreview(false);
      setUploadError(null);
    }
  }, [
    open,
    initialCategory,
    initialAnonymous,
    initialCommunityId,
    user.defaultAnonymous,
  ]);

  const selectedCommunity = communities.find((c) => c.id === communityId);

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) => {
      const exists = prev.some((t) => t.toLowerCase() === tag.toLowerCase());
      if (exists) {
        return prev.filter((t) => t.toLowerCase() !== tag.toLowerCase());
      }
      if (prev.length >= 4) return prev;
      return [...prev, tag];
    });
  };

  const handleAddCustomTag = () => {
    const cleaned = customTagInput.trim().replace(/^#/, '');
    if (!cleaned || selectedTags.length >= 4) return;
    if (!selectedTags.some((t) => t.toLowerCase() === cleaned.toLowerCase())) {
      setSelectedTags((prev) => [...prev, cleaned]);
    }
    setCustomTagInput('');
  };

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

  const buildDraftPost = (): CommunityPost => ({
    id: `post-${Date.now()}`,
    communityId: communityId || undefined,
    communityName: selectedCommunity?.name,
    category,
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
    content: content.trim() || 'Your post preview will appear here.',
    imageUrl: imageUrls[0],
    imageUrls: imageUrls.length > 0 ? imageUrls : undefined,
    tags: selectedTags.length > 0 ? selectedTags : ['SRMAP'],
    timestamp: 'Just now',
    createdAtMs: Date.now(),
    likes: 0,
    reactions: {},
    shares: 0,
    comments: [],
    moderationStatus: 'published',
    reportedBy: [],
  });

  const handlePublish = (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim() || isSubmitting) return;
    setIsSubmitting(true);
    try {
      onPublish(buildDraftPost());
      setContent('');
      setSelectedTags([]);
      setCustomTagInput('');
      setImageUrls([]);
      setShowImagePicker(false);
      onClose();
    } finally {
      setIsSubmitting(false);
    }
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
        {/* Prominent Post Anonymously Toggle + Preview Switch */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E7E3DC] bg-[#F5F2EC] p-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={cn(
                'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition',
                isAnonymous
                  ? 'bg-[#20211F] text-white'
                  : 'bg-white text-[#526457] border border-[#E7E3DC]'
              )}
            >
              <VenetianMask className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#20211F]">Post Anonymously</p>
              <p className="text-[11px] text-[#55544E] truncate">
                {isAnonymous
                  ? 'Posting as Anonymous Student'
                  : `Posting as ${user.displayName}`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              role="switch"
              aria-checked={isAnonymous}
              aria-label="Post Anonymously"
              onClick={() => setIsAnonymous((v) => !v)}
              className={cn(
                'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200',
                isAnonymous ? 'bg-[#20211F]' : 'bg-[#D4CFC5]'
              )}
            >
              <span
                className={cn(
                  'pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition duration-200',
                  isAnonymous ? 'translate-x-5' : 'translate-x-0'
                )}
              />
            </button>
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
              <span className="hidden sm:inline">
                {showPreview ? 'Editor' : 'Preview'}
              </span>
            </button>
          </div>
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

            {/* Strictly 2 Post Type Pills: Opinion | Confession */}
            <div className="flex flex-wrap gap-2">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setCategory(cat.id);
                    if (cat.id === 'confession') {
                      setIsAnonymous(true);
                    }
                  }}
                  className={cn(
                    'rounded-full border px-4 py-1.5 text-xs font-semibold transition',
                    category === cat.id
                      ? 'border-[#20211F] bg-[#20211F] text-white'
                      : 'border-[#E7E3DC] bg-white text-[#55544E] hover:border-[#20211F]/40'
                  )}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {/* Single Clean Textarea */}
            <textarea
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={
                category === 'confession'
                  ? 'Write your confession anonymously...'
                  : 'Share your opinion with SRM AP...'
              }
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2.5 text-sm text-[#20211F] placeholder:text-[#77766F] focus:border-[#526457] focus:bg-white focus:outline-none resize-none"
              required
            />

            {/* Compact Clickable Tag Chips + Inline Custom Tag Input */}
            <div className="flex flex-wrap items-center gap-1.5">
              {QUICK_HASHTAGS.map((tag) => {
                const active = selectedTags.some(
                  (t) => t.toLowerCase() === tag.toLowerCase()
                );
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className={cn(
                      'rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
                      active
                        ? 'border-[#20211F] bg-[#20211F] text-white'
                        : 'border-[#E7E3DC] bg-white text-[#55544E] hover:bg-[#F5F2EC]'
                    )}
                  >
                    #{tag}
                  </button>
                );
              })}

              {selectedTags
                .filter(
                  (t) =>
                    !QUICK_HASHTAGS.some(
                      (q) => q.toLowerCase() === t.toLowerCase()
                    )
                )
                .map((custom) => (
                  <button
                    key={custom}
                    type="button"
                    onClick={() => toggleTag(custom)}
                    className="inline-flex items-center gap-1 rounded-full border border-[#20211F] bg-[#20211F] px-2.5 py-1 text-[11px] font-medium text-white"
                  >
                    #{custom}
                    <X className="h-3 w-3" />
                  </button>
                ))}

              <input
                type="text"
                value={customTagInput}
                onChange={(e) => setCustomTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') {
                    e.preventDefault();
                    handleAddCustomTag();
                  }
                }}
                onBlur={handleAddCustomTag}
                placeholder="+ custom tag"
                className="w-24 rounded-full border border-dashed border-[#D4CFC5] bg-[#F5F2EC] px-2.5 py-1 text-[11px] text-[#20211F] placeholder:text-[#77766F] focus:border-[#526457] focus:bg-white focus:outline-none"
              />
            </div>

            {/* Compact Device Photo Upload Strip (Toggled by Images button) */}
            {showImagePicker && (
              <div className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#20211F]">
                    Photos ({imageUrls.length}/4)
                  </span>
                  <label className="cursor-pointer rounded-lg bg-[#526457] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#435348]">
                    Choose from Device
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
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
                      <div
                        key={idx}
                        className="relative rounded-lg overflow-hidden border border-[#E7E3DC]"
                      >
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

            {/* Bottom Bar: ONLY Images on bottom-left & Publish on bottom-right */}
            <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setShowImagePicker((v) => !v)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition',
                  showImagePicker || imageUrls.length > 0
                    ? 'border-[#526457] bg-[#EDF1EE] text-[#526457]'
                    : 'border-[#E7E3DC] text-[#55544E] hover:bg-slate-50'
                )}
              >
                <ImagePlus className="h-3.5 w-3.5" />
                Images{imageUrls.length > 0 ? ` (${imageUrls.length})` : ''}
              </button>

              <button
                type="submit"
                disabled={!content.trim() || isSubmitting}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#526457] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#435348] disabled:opacity-40 transition"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {isSubmitting
                  ? 'Publishing...'
                  : isAnonymous
                    ? 'Post Anonymously'
                    : 'Publish'}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
};
