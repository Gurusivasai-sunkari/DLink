import React, { useEffect, useRef, useState } from 'react';
import {
  Eye,
  ImagePlus,
  Lock,
  RotateCw,
  Sparkles,
  VenetianMask,
  X,
} from 'lucide-react';
import type {
  Community,
  CommunityPost,
  OfficialHashtag,
  PostCategory,
  UserProfile,
} from '../types';
import { Modal } from './Modal';
import { PostCard } from './PostCard';
import GlassSelect from './ui/GlassSelect';
import { cn } from '../utils/cn';
import { apiClient, isBackendConfigured } from '../services/api';
import { authStorage } from '../features/auth/mockAuth';
import { compressImageToWebP, IMAGE_COMPRESS_PRESETS } from '../utils/imageCompress';
import { realtimeClient } from '../services/realtime';
import {
  CreatePostSubmitCoordinator,
  CreatePostUploadController,
  getVerifiedMediaIds,
  hasActivePostUploads,
  hasFailedPostUploads,
  validateCreatePostPublish,
  type PostAttachmentItem,
} from '../services/createPostUploads';

const CATEGORIES: { id: PostCategory; label: string }[] = [
  { id: 'opinion', label: 'Opinion' },
  { id: 'confession', label: 'Confession' },
];

const MAX_POST_TAGS = 6;

interface CreatePostModalProps {
  open: boolean;
  onClose: () => void;
  user: UserProfile;
  communities: Community[];
  initialCategory?: PostCategory;
  initialAnonymous?: boolean;
  initialWithPoll?: boolean;
  initialCommunityId?: string;
  onPublish: (post: CommunityPost) => Promise<void> | void;
}

function normalizeInitialCategory(cat?: PostCategory): PostCategory {
  if (cat === 'confession') return 'confession';
  return 'opinion';
}

export const CreatePostModal: React.FC<CreatePostModalProps> = ({
  open,
  onClose,
  user,
  communities,
  initialCategory,
  initialAnonymous,
  initialCommunityId,
  onPublish,
}) => {
  const normalizedInitialCategory = normalizeInitialCategory(initialCategory);
  const hideCategorySwitcher =
    initialCategory === 'opinion' || initialCategory === 'confession';

  const [category, setCategory] = useState<PostCategory>(normalizedInitialCategory);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isAnonymous, setIsAnonymous] = useState<boolean>(
    normalizedInitialCategory === 'confession'
      ? true
      : (initialAnonymous ?? user.defaultAnonymous)
  );
  const [communityId, setCommunityId] = useState<string>(
    normalizedInitialCategory === 'confession' ? '' : (initialCommunityId ?? '')
  );
  const [isSharedToCampus, setIsSharedToCampus] = useState<boolean>(false);
  const [confessionTargetName, setConfessionTargetName] = useState<string>('');
  const [title, setTitle] = useState<string>('');
  const [content, setContent] = useState('');
  const [officialHashtags, setOfficialHashtags] = useState<OfficialHashtag[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [customTagInput, setCustomTagInput] = useState('');
  const [attachments, setAttachments] = useState<PostAttachmentItem[]>([]);
  const [showImagePicker, setShowImagePicker] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  const uploadCtrlRef = useRef<CreatePostUploadController | null>(null);
  const submitCoordRef = useRef<CreatePostSubmitCoordinator>(new CreatePostSubmitCoordinator());
  const submissionStateRef = useRef<{ sig: string; id: string } | null>(null);
  if (!uploadCtrlRef.current) {
    uploadCtrlRef.current = new CreatePostUploadController(
      {
        isBackendEnabled: () => Boolean(isBackendConfigured() && authStorage.getToken()),
        compressImage: (file) => compressImageToWebP(file, IMAGE_COMPRESS_PRESETS.post_image),
        createPreviewUrl: (file) => URL.createObjectURL(file),
        revokePreviewUrl: (url) => URL.revokeObjectURL(url),
        readPreviewDataUrl: (file) =>
          new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () =>
              resolve(typeof reader.result === 'string' ? reader.result : '');
            reader.onerror = () => reject(new Error('Could not process selected image.'));
            reader.readAsDataURL(file);
          }),
        uploadToR2: (file, opts) =>
          apiClient.uploadFileDirectToR2(file, 'post_image', {
            signal: opts.signal,
            existingMediaId: opts.existingMediaId,
            onProgress: opts.onProgress,
          }),
      },
      setAttachments
    );
  }

  useEffect(() => () => uploadCtrlRef.current?.dispose(), []);

  const uploadingImages = hasActivePostUploads(attachments);
  const failedImages = hasFailedPostUploads(attachments);
  const uploadProgress = (() => {
    const active = attachments.find((a) => a.status === 'compressing' || a.status === 'uploading');
    return active ? active.progress : null;
  })();
  const uploadError = attachments.find((a) => a.status === 'error')?.error ?? null;
  const imageUrls = attachments
    .filter((a) => a.status === 'done' && Boolean(a.previewUrl))
    .map((a) => a.previewUrl);
  const mediaIds = getVerifiedMediaIds(attachments);

  React.useEffect(() => {
    submitCoordRef.current.resetSession();
    submissionStateRef.current = null;
    setIsSubmitting(false);
    if (!open) {
      uploadCtrlRef.current?.reset();
      return;
    }
    uploadCtrlRef.current?.reset();
    const nextCat = normalizeInitialCategory(initialCategory);
    setCategory(nextCat);
    setIsAnonymous(nextCat === 'confession' ? true : (initialAnonymous ?? user.defaultAnonymous));
    setCommunityId(nextCat === 'confession' ? '' : (initialCommunityId ?? ''));
    setIsSharedToCampus(false);
    setConfessionTargetName('');
    setTitle('');
    setContent('');
    setSelectedTags([]);
    setCustomTagInput('');
    setShowImagePicker(false);
    setShowPreview(false);
    setFormError(null);
  }, [
    open,
    initialCategory,
    initialAnonymous,
    initialCommunityId,
    user.defaultAnonymous,
  ]);

  React.useEffect(() => {
    if (!open || !isBackendConfigured() || !authStorage.getToken()) return;
    let active = true;
    let requestVersion = 0;
    const refresh = () => {
      const version = ++requestVersion;
      void apiClient.listOfficialHashtags()
        .then((res) => {
          if (active && version === requestVersion) {
            setOfficialHashtags(res.hashtags || []);
          }
        })
        .catch(() => {});
    };
    const unsubscribe = realtimeClient.subscribe<{
      action: 'created' | 'updated'; hashtag: OfficialHashtag;
    }>('hashtag:updated', (ev) => {
      const tag = ev.hashtag;
      if (!tag?.id) return;
      setOfficialHashtags((prev) => {
        const rest = prev.filter((item) => item.id !== tag.id);
        return tag.isOfficial && tag.status === 'ACTIVE'
          ? [...rest, tag].sort((a, b) => a.displayName.localeCompare(b.displayName))
          : rest;
      });
      refresh();
    });
    refresh();
    return () => {
      active = false;
      requestVersion += 1;
      unsubscribe();
    };
  }, [open]);

  const isConfession = category === 'confession';
  const joinedCommunities = communities.filter((c) => c.isJoined || c.id === initialCommunityId);
  const selectedCommunity = joinedCommunities.find((c) => c.id === communityId);

  const handleSelectCategory = (nextCat: PostCategory) => {
    setFormError(null);
    if (nextCat === category) return;
    setCategory(nextCat);
    if (nextCat === 'confession') {
      setCommunityId('');
      setIsSharedToCampus(false);
      setIsAnonymous(true);
      uploadCtrlRef.current?.reset();
      submissionStateRef.current = null;
      setShowImagePicker(false);
    } else {
      // Restore normal destination and anonymity behavior when leaving Confession
      if (category === 'confession') {
        setCommunityId(initialCommunityId ?? '');
        setIsAnonymous(initialAnonymous ?? user.defaultAnonymous);
        setConfessionTargetName('');
      }
    }
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) => {
      const exists = prev.some((t) => t.toLowerCase() === tag.toLowerCase());
      if (exists) {
        return prev.filter((t) => t.toLowerCase() !== tag.toLowerCase());
      }
      if (prev.length >= MAX_POST_TAGS) return prev;
      return [...prev, tag];
    });
  };

  const handleAddCustomTag = () => {
    const cleaned = customTagInput.trim().replace(/^#/, '');
    if (!cleaned || selectedTags.length >= MAX_POST_TAGS) return;
    const officialMatch = officialHashtags.find(
      (h) => h.slug === cleaned.toLowerCase()
    );
    const canonical = officialMatch ? officialMatch.displayName : cleaned;
    if (!selectedTags.some((t) => t.toLowerCase() === canonical.toLowerCase())) {
      setSelectedTags((prev) => [...prev, canonical]);
    }
    setCustomTagInput('');
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    await uploadCtrlRef.current?.addFiles(files);
  };

  const buildDraftPost = (): CommunityPost => {
    const effectiveAnon = isConfession ? true : isAnonymous;
    const effectiveCommunityId = isConfession ? undefined : (communityId || undefined);
    const effectiveMediaIds = !isConfession && mediaIds.length > 0 ? mediaIds : undefined;
    const sig = JSON.stringify([
      category,
      effectiveCommunityId ?? null,
      effectiveAnon,
      Boolean(effectiveCommunityId && isSharedToCampus),
      isConfession ? confessionTargetName.trim() : '',
      title.trim(),
      content.trim(),
      effectiveMediaIds ?? [],
      selectedTags,
    ]);
    if (!submissionStateRef.current || submissionStateRef.current.sig !== sig) {
      const nextId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `post-${crypto.randomUUID()}`
          : `post-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      submissionStateRef.current = { sig, id: nextId };
    }
    return {
      id: `post-${Date.now()}`,
      clientSubmissionId: submissionStateRef.current.id,
      communityId: effectiveCommunityId,
      communityName: effectiveCommunityId ? selectedCommunity?.name : undefined,
      category,
      isAnonymous: effectiveAnon,
      isSharedToCampus: Boolean(effectiveCommunityId && isSharedToCampus),
      confessionTargetName: isConfession ? confessionTargetName.trim() : undefined,
      realAuthorId: user.id,
      isOwnPost: true,
      ...(effectiveAnon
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
      imageUrl: isConfession ? undefined : imageUrls[0],
      imageUrls: !isConfession && imageUrls.length > 0 ? imageUrls : undefined,
      mediaIds: !isConfession && mediaIds.length > 0 ? mediaIds : undefined,
      tags: selectedTags,
      timestamp: 'Just now',
      createdAtMs: Date.now(),
      likes: 0,
      reactions: {},
      shares: 0,
      comments: [],
      moderationStatus: 'published',
      reportedBy: [],
    };
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateCreatePostPublish({
      content,
      isConfession,
      confessionTargetName,
      attachments,
    });
    if (!validation.ok) {
      if (content.trim()) {
        setFormError(validation.error);
      }
      return;
    }
    const submitToken = submitCoordRef.current.begin();
    if (submitToken === null) return;
    setFormError(null);
    setIsSubmitting(true);
    try {
      await onPublish(buildDraftPost());
      if (!submitCoordRef.current.isCurrent(submitToken)) return;
      setTitle('');
      setContent('');
      setConfessionTargetName('');
      setSelectedTags([]);
      setCustomTagInput('');
      uploadCtrlRef.current?.reset();
      submissionStateRef.current = null;
      setShowImagePicker(false);
      onClose();
    } catch (err) {
      if (submitCoordRef.current.isCurrent(submitToken)) {
        setFormError(err instanceof Error ? err.message : 'Failed to publish post.');
      }
    } finally {
      submitCoordRef.current.end(submitToken);
      if (submitCoordRef.current.isCurrent(submitToken)) {
        setIsSubmitting(false);
      }
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        hideCategorySwitcher
          ? isConfession
            ? 'Write a Confession'
            : 'Share an Opinion'
          : 'Create Post'
      }
      subtitle={
        hideCategorySwitcher && isConfession
          ? 'Your identity is kept completely anonymous.'
          : 'Share with SRM AP publicly or switch to Anonymous Mode.'
      }
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4">
        {/* Anonymity Banner + Preview Switch */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E7E3DC] bg-[#F5F2EC] p-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={cn(
                'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition',
                isAnonymous || isConfession
                  ? 'bg-[#20211F] text-white'
                  : 'bg-white text-[#526457] border border-[#E7E3DC]'
              )}
            >
              <VenetianMask className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#20211F]">
                {isConfession ? 'Anonymous Confession' : 'Post Anonymously'}
              </p>
              <p className="text-[11px] text-[#55544E] truncate">
                {isConfession
                  ? 'Always anonymous • Published to General SRM AP Feed'
                  : isAnonymous
                    ? 'Posting as Anonymous Student'
                    : `Posting as ${user.displayName}`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {isConfession ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#20211F] px-2.5 py-1 text-[11px] font-semibold text-white">
                <Lock className="h-3 w-3" />
                Locked
              </span>
            ) : (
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
            )}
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
              defaultAnonymous={isAnonymous || isConfession}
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
                disabled={!content.trim() || (isConfession && !confessionTargetName.trim())}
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
            {/* Post Type Pills: Opinion | Confession (hidden when opened from + menu) */}
            {!hideCategorySwitcher && (
              <div className="flex flex-wrap gap-2">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => handleSelectCategory(cat.id)}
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
            )}

            {/* Destination Selector OR Confession "Name of the person" field */}
            {isConfession ? (
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#77766F] mb-1">
                  Name of the person
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={confessionTargetName}
                  onChange={(e) => {
                    setConfessionTargetName(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="Who is this confession about?"
                  className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-sm text-[#20211F] placeholder:text-[#77766F] focus:border-[#526457] focus:bg-white focus:outline-none"
                  required
                />
              </div>
            ) : (
              <div className="space-y-2">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#77766F] mb-1">
                    Post to Community
                  </label>
                  <GlassSelect
                    size="md"
                    className="w-full"
                    value={communityId}
                    onValueChange={(nextId) => {
                      setCommunityId(nextId);
                      if (!nextId) setIsSharedToCampus(false);
                    }}
                    options={[
                      { value: '', label: 'General SRM AP Feed' },
                      ...joinedCommunities.map((c) => ({ value: c.id, label: c.name })),
                    ]}
                  />
                </div>

                {Boolean(communityId) && (
                  <label className="flex items-center justify-between gap-3 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC]/70 px-3 py-2 cursor-pointer">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#20211F]">
                        Also share to Campus Feed
                      </p>
                      <p className="text-[11px] text-[#55544E]">
                        Keep OFF for community-only visibility.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={isSharedToCampus}
                      onChange={(e) => setIsSharedToCampus(e.target.checked)}
                      className="h-4 w-4 rounded border-[#D4CFC5] accent-[#526457]"
                    />
                  </label>
                )}
              </div>
            )}

            {/* Optional Post Title */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#77766F] mb-1">
                Title (Optional)
              </label>
              <input
                type="text"
                maxLength={180}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Add a short headline for your post..."
                className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-sm text-[#20211F] placeholder:text-[#77766F] focus:border-[#526457] focus:bg-white focus:outline-none"
              />
            </div>

            {/* Body Content */}
            <textarea
              rows={4}
              maxLength={4000}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={
                isConfession
                  ? 'Write your confession anonymously...'
                  : category === 'opinion'
                    ? 'Share your opinion with SRM AP...'
                    : 'What is happening around campus?'
              }
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2.5 text-sm text-[#20211F] placeholder:text-[#77766F] focus:border-[#526457] focus:bg-white focus:outline-none resize-none"
              required
            />

            {/* Official Hashtag Suggestions + Custom Tag Input */}
            <div className="flex flex-wrap items-center gap-1.5">
              {officialHashtags.map((tag) => {
                const active = selectedTags.some(
                  (t) => t.toLowerCase() === tag.slug
                );
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => toggleTag(tag.displayName)}
                    className={cn(
                      'rounded-full border px-2.5 py-1 text-[11px] font-medium transition',
                      active
                        ? 'border-[#20211F] bg-[#20211F] text-white'
                        : 'border-[#E7E3DC] bg-white text-[#55544E] hover:bg-[#F5F2EC]'
                    )}
                  >
                    #{tag.displayName}
                  </button>
                );
              })}

              {selectedTags
                .filter(
                  (t) =>
                    !officialHashtags.some(
                      (q) => q.slug === t.toLowerCase()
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

            {formError && (
              <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {formError}
              </p>
            )}

            {/* Compact Device Photo Upload Strip (Opinion only) */}
            {!isConfession && showImagePicker && (
              <div className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#20211F]">
                    Photos ({attachments.length}/4)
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
                    Uploading image{uploadProgress !== null ? ` (${uploadProgress}%)` : '...'}
                  </p>
                )}

                {uploadError && (
                  <p className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700">
                    {uploadError}
                  </p>
                )}

                {attachments.length > 0 && (
                  <div className="grid grid-cols-4 gap-2 pt-1">
                    {attachments.map((item) => (
                      <div
                        key={item.localId}
                        className="relative rounded-lg overflow-hidden border border-[#E7E3DC]"
                      >
                        {item.previewUrl ? (
                          <img src={item.previewUrl} alt="" className="h-16 w-full object-cover" />
                        ) : (
                          <div className="h-16 w-full bg-[#E7E3DC]/50" />
                        )}
                        {item.status === 'error' && (
                          <button
                            type="button"
                            onClick={() => void uploadCtrlRef.current?.retryItem(item.localId)}
                            className="absolute inset-x-1 bottom-1 inline-flex items-center justify-center gap-1 rounded bg-slate-900/80 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-slate-900"
                            aria-label="Retry image upload"
                          >
                            <RotateCw className="h-2.5 w-2.5" />
                            Retry
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => uploadCtrlRef.current?.removeItem(item.localId)}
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

            {/* Bottom Bar */}
            <div
              className={cn(
                'flex items-center gap-2 border-t border-slate-100 pt-3',
                isConfession ? 'justify-end' : 'justify-between'
              )}
            >
              {!isConfession && (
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
              )}

              <button
                type="submit"
                disabled={!content.trim() || (isConfession && !confessionTargetName.trim()) || isSubmitting || uploadingImages || (!isConfession && failedImages)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#526457] px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#435348] disabled:opacity-40 transition"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {isSubmitting
                  ? 'Publishing...'
                  : isConfession || isAnonymous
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
