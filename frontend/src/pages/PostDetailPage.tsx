import { PostRemovalItem } from '../components/PostRemovalItem';
import { createMutationLocks, clearSubmittedDraft } from '../services/mutationOwnership';
import { currentPostAccess, wasPostDeleted } from '../services/contentRevocation';
import { useSessionUploads } from '../hooks/useSessionUploads';
import { authorizedPost, createLatestRequest, roomAllowsPost } from '../services/resourceAccess';
import { denialStatus } from '../services/sessionBoundary';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ImagePlus,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Send,
  VenetianMask,
  X,
} from 'lucide-react';
import type {
  CommunityPost,
  MediaAttachmentItem,
  ModerationStatus,
  PublicAuthor,
  ReactionType,
  UserProfile,
} from '../types';
import { apiClient, ApiError, isBackendConfigured } from '../services/api';
import { authStorage } from '../features/auth/mockAuth';
import { compressImageToWebP, IMAGE_COMPRESS_PRESETS } from '../utils/imageCompress';
import { mapBackendPost } from '../services/mappers';
import { PostCard } from '../components/PostCard';
import { UserAvatar } from '../components/UserAvatar';
import type { PendingAttachmentItem } from '../components/media/MediaAttachmentPicker';

interface PostDetailPageProps {
  postId: string | null;
  removingPostIds: ReadonlySet<string>;
  deletionPending: boolean;
  deletionUnverified: boolean;
  cachedPost?: CommunityPost;
  user: UserProfile;
  hasBackendAuth: boolean;
  onBack: () => void;
  onSyncPost: (post: CommunityPost, baseline?: CommunityPost) => void;
  onPostDenied: (id: string, post?: CommunityPost) => void;
  onToggleLike: (postId: string) => void;
  onReactPost?: (postId: string, type: ReactionType) => void;
  onToggleBookmark: (postId: string) => void;
  onShare: (postId: string) => void;
  onVotePoll: (postId: string, optionId: string) => void;
  onAddComment: (
    postId: string,
    content: string,
    isAnonymous: boolean,
    mediaIds?: string[],
    attachments?: MediaAttachmentItem[]
  ) => void | Promise<boolean>;
  onAddReply: (
    postId: string,
    parentCommentId: string,
    content: string,
    isAnonymous: boolean,
    replyToAuthor?: string,
    mediaIds?: string[],
    attachments?: MediaAttachmentItem[]
  ) => void | Promise<boolean>;
  onDeleteComment?: (postId: string, commentId: string) => void;
  onToggleCommentLike: (postId: string, commentId: string) => void;
  onEditPost?: (postId: string, title: string | undefined, content: string) => void;
  onDeletePost?: (postId: string) => void;
  onReportPost: (post: CommunityPost) => void;
  onBlockAuthor?: (author: PublicAuthor) => void;
  onAuthorClick?: (author: PublicAuthor) => void;
  isAdminView?: boolean;
  onAdminModeratePost?: (postId: string, status: ModerationStatus) => void;
}

export const PostDetailPage: React.FC<PostDetailPageProps> = ({
  postId,
  cachedPost,
  deletionPending,
  deletionUnverified,
  removingPostIds,
  user,
  hasBackendAuth,
  onBack,
  onSyncPost,
  onPostDenied,
  onToggleLike,
  onReactPost,
  onToggleBookmark,
  onShare,
  onVotePoll,
  onAddComment,
  onAddReply,
  onDeleteComment,
  onToggleCommentLike,
  onEditPost,
  onDeletePost,
  onReportPost,
  onBlockAuthor,
  onAuthorClick,
  isAdminView = false,
  onAdminModeratePost,
}) => {
  const [fetchedPost, setFetchedPost] = useState<CommunityPost | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(hasBackendAuth && postId));
  const [commentCursor, setCommentCursor] = useState<string | null>(null);
  const [hasMoreComments, setHasMoreComments] = useState<boolean>(false);
  const [loadingMoreComments, setLoadingMoreComments] = useState<boolean>(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const paginationController = useRef<AbortController | null>(null);
  const [errorState, setErrorState] = useState<{
    kind: 'not_found' | 'forbidden' | 'network';
    message: string;
  } | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyAnon, setReplyAnon] = useState(user.defaultAnonymous);
  const [replyImages, setReplyImages] = useState<PendingAttachmentItem[]>([]);
  const [replyImageNotice, setReplyImageNotice] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<{
    parentCommentId: string;
    replyToAuthor: string;
  } | null>(null);
  const [isSubmittingReply, setIsSubmittingReply] = useState(false);
  const [isExiting, setIsExiting] = useState(false);
  const prefersReducedMotion = useReducedMotion();
  const replyImageInputRef = useRef<HTMLInputElement>(null);
  const replyTextareaRef = useRef<HTMLTextAreaElement>(null);

  const handleBackClick = useCallback(() => {
    if (isExiting) return;
    if (prefersReducedMotion) {
      onBack();
      return;
    }
    setIsExiting(true);
    window.setTimeout(() => {
      onBack();
    }, 280);
  }, [isExiting, onBack, prefersReducedMotion]);

  const MAX_REPLY_IMAGES = 1;
  const isUploadingReplyImages = replyImages.some(
    (it) => it.status === 'compressing' || it.status === 'uploading'
  );
  const hasReplyImageError = replyImages.some((it) => it.status === 'error');
  const readyReplyImages = replyImages.filter((it) => it.status === 'done');

  const uploads = useSessionUploads();
  const registerPreview = (file: File) => {
    const url = URL.createObjectURL(file);
    uploads.previews.add(url);
    return url;
  };
  const uploadReplyImage = async (item: PendingAttachmentItem) => {
    const controller = new AbortController();
    uploads.controllers.add(controller);
    setReplyImages((prev) =>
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
          : await compressImageToWebP(item.file, IMAGE_COMPRESS_PRESETS.reply_image);
      if (controller.signal.aborted) return;

      if (isBackendConfigured() && authStorage.getToken()) {
        setReplyImages((prev) =>
          prev.map((x) =>
            x.localId === item.localId ? { ...x, status: 'uploading', progress: reusableMediaId ? 100 : 5 } : x
          )
        );
        const res = await apiClient.uploadFileDirectToR2(processed, 'reply_image', {
          signal: controller.signal,
          existingMediaId: reusableMediaId,
          onProgress: (pct) => {
            setReplyImages((prev) =>
              prev.map((x) => (x.localId === item.localId ? { ...x, progress: pct } : x))
            );
          },
        });
        const resolvedUrl =
          res.media.variants?.feedUrl || res.media.accessUrl || res.media.publicUrl || '';
        setReplyImages((prev) =>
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
        setReplyImages((prev) =>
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
        setReplyImages((prev) => prev.filter((x) => x.localId !== item.localId));
        return;
      }
      const msg = err instanceof Error ? err.message : 'Upload failed.';
      const reusableId = err instanceof ApiError && err.mediaReusable ? err.mediaId : undefined;
      setReplyImages((prev) =>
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

  const handleSelectReplyImages = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (!selectedFiles.length) return;

    const remaining = Math.max(0, MAX_REPLY_IMAGES - replyImages.length);
    if (remaining === 0) {
      setReplyImageNotice('Only 1 image is allowed per reply.');
      return;
    }
    if (selectedFiles.length > remaining) {
      setReplyImageNotice('Only 1 image is allowed per reply. Extra images were ignored.');
    } else {
      setReplyImageNotice(null);
    }

    const files = selectedFiles.slice(0, remaining);
    const newItems: PendingAttachmentItem[] = files.map((file) => ({
      localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      previewUrl: (file.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp)$/i.test(file.name)) ? registerPreview(file) : '',
      status: 'compressing',
      progress: 0,
    }));
    setReplyImages((prev) => [...prev, ...newItems].slice(0, MAX_REPLY_IMAGES));
    newItems.forEach((it) => {
      void uploadReplyImage(it);
    });
  };

  const handleRemoveReplyImage = (item: PendingAttachmentItem) => {
    item.abortController?.abort();
    if (item.previewUrl && uploads.previews.delete(item.previewUrl)) URL.revokeObjectURL(item.previewUrl);
    if (item.mediaId && isBackendConfigured() && authStorage.getToken()) {
      void apiClient.deleteMedia(item.mediaId).catch(() => {});
    }
    setReplyImageNotice(null);
    setReplyImages((prev) => prev.filter((x) => x.localId !== item.localId));
  };

  const [composerLocks] = useState(createMutationLocks);
  const currentReply = useRef({ replyingTo, replyText, replyImages });
  currentReply.current = { replyingTo, replyText, replyImages };

  const handleBottomReplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePost || isSubmittingReply || isUploadingReplyImages || hasReplyImageError) return;
    const trimmed = replyText.trim();
    if (!trimmed && readyReplyImages.length === 0) return;

    const mediaIds = readyReplyImages
      .map((it) => it.mediaId)
      .filter((id): id is string => Boolean(id));
    const attachments: MediaAttachmentItem[] = readyReplyImages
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

    const op = composerLocks.begin('reply');
    if (!op) return;
    setIsSubmittingReply(true);
    try {
      const ok = await Promise.resolve(
        replyingTo
          ? onAddReply(
              activePost.id,
              replyingTo.parentCommentId,
              trimmed,
              replyAnon,
              replyingTo.replyToAuthor,
              mediaIds.length > 0 ? mediaIds : undefined,
              attachments.length > 0 ? attachments : undefined
            )
          : onAddComment(
              activePost.id,
              trimmed,
              replyAnon,
              mediaIds.length > 0 ? mediaIds : undefined,
              attachments.length > 0 ? attachments : undefined
            )
      );
      const current = currentReply.current;
      if (ok !== false && op.owns() && current.replyingTo === replyingTo) {
        if (current.replyImages === replyImages) replyImages.forEach((it) => {
          if (it.previewUrl && uploads.previews.delete(it.previewUrl)) URL.revokeObjectURL(it.previewUrl);
        });
        setReplyText((value) => clearSubmittedDraft(value, replyText, ''));
        setReplyImages((value) => clearSubmittedDraft(value, replyImages, []));
        if (current.replyText === replyText && current.replyImages === replyImages) {
          setReplyImageNotice(null);
          setReplyingTo(null);
          if (replyTextareaRef.current) replyTextareaRef.current.style.height = 'auto';
        }
      }
    } finally {
      if (op.owns()) setIsSubmittingReply(false);
      op.release();
    }
  };

  const detailRequest = useRef(createLatestRequest());
  const transport = useRef<AbortController | null>(null);
  const [deniedId, setDeniedId] = useState<string | null>(null);

  const loadPost = useCallback(async () => {
    const isCurrent = detailRequest.current.start();
    transport.current?.abort();
    const controller = new AbortController();
    transport.current = controller;
    if (!postId) {
      setLoading(false);
      setErrorState({
        kind: 'not_found',
        message: 'This post link is missing a valid post ID.',
      });
      return;
    }

    if (!hasBackendAuth) {
      setLoading(false);
      if (!cachedPost) {
        setErrorState({
          kind: 'not_found',
          message: 'Post not found in local preview.',
        });
      } else {
        setErrorState(null);
      }
      return;
    }

    const ownsAccess = currentPostAccess().captureVersion(postId);
    if (wasPostDeleted(postId)) { setLoading(false); return; }
    setLoading(true);
    setErrorState(null);
    setCommentCursor(null);
    setHasMoreComments(false);
    setLoadMoreError(null);
    paginationController.current?.abort();
    try {
      const res = await apiClient.getPost(postId, controller.signal, {
        commentLimit: 20,
        replyLimit: 2,
      });
      if (!isCurrent() || !ownsAccess()) return;
      const mapped = mapBackendPost(res.post, user.id);
      if (!roomAllowsPost(mapped.communityId, mapped.isSharedToCampus)) {
        throw new ApiError('Community access unavailable.', 403);
      }
      currentPostAccess().allow(mapped.id);
      setDeniedId(null);
      setFetchedPost(mapped);
      setHasMoreComments(Boolean(res.post?.hasMoreComments));
      setCommentCursor(res.post?.nextCommentCursor ?? null);
      onSyncPost(mapped, cachedPost);
    } catch (err) {
      if (!isCurrent() || !ownsAccess()) return;
      if (err instanceof ApiError) {
        if (denialStatus(err.status)) {
          setDeniedId(postId);
          setFetchedPost(null);
          onPostDenied(postId, cachedPost ?? fetchedPost ?? undefined);
        }
        if (err.status === 404) {
          setErrorState({
            kind: 'not_found',
            message: 'This post does not exist or is no longer available.',
          });
        } else if (err.status === 403) {
          setErrorState({
            kind: 'forbidden',
            message: 'You do not have permission to view this post.',
          });
        } else {
          setErrorState({
            kind: 'network',
            message: err.message || 'Unable to load post.',
          });
        }
      } else {
        setErrorState({
          kind: 'network',
          message: err instanceof Error ? err.message : 'Unable to load post.',
        });
      }
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [cachedPost, fetchedPost, hasBackendAuth, onPostDenied, onSyncPost, postId, user.id]);

  const handleLoadMoreComments = useCallback(async () => {
    if (!postId || !hasBackendAuth || !commentCursor || loadingMoreComments) return;
    const ownsAccess = currentPostAccess().captureVersion(postId);
    paginationController.current?.abort();
    const ctrl = new AbortController();
    paginationController.current = ctrl;
    setLoadingMoreComments(true);
    setLoadMoreError(null);
    try {
      const res = await apiClient.listPostComments(
        postId,
        { limit: 20, replyLimit: 2, cursor: commentCursor },
        ctrl.signal,
      );
      if (ctrl.signal.aborted || !ownsAccess()) return;
      const base = fetchedPost ?? cachedPost;
      if (!base) return;
      const existingIds = new Set(base.comments.map((c) => c.id));
      const rawNext = Array.isArray(res.comments) ? res.comments : [];
      const mappedNext = mapBackendPost({ ...base, comments: rawNext }, user.id).comments.filter(
        (c) => !existingIds.has(c.id),
      );
      const merged: CommunityPost = {
        ...base,
        comments: [...base.comments, ...mappedNext],
        commentCount: typeof res.commentCount === 'number' ? res.commentCount : base.commentCount,
      };
      setFetchedPost(merged);
      setHasMoreComments(Boolean(res.hasMoreComments));
      setCommentCursor(res.nextCommentCursor ?? null);
      onSyncPost(merged, base);
    } catch (err) {
      if (ctrl.signal.aborted || !ownsAccess()) return;
      setLoadMoreError(err instanceof Error ? err.message : 'Unable to load more comments.');
    } finally {
      if (!ctrl.signal.aborted) setLoadingMoreComments(false);
    }
  }, [cachedPost, commentCursor, fetchedPost, hasBackendAuth, loadingMoreComments, onSyncPost, postId, user.id]);

  useEffect(() => {
    setFetchedPost(null);
    setCommentCursor(null);
    setHasMoreComments(false);
    setLoadMoreError(null);
    void loadPost();
    return () => {
      detailRequest.current.invalidate();
      transport.current?.abort();
      paginationController.current?.abort();
    };
  }, [postId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Prefer live cachedPost once hydrated/mutated so optimistic replies/reactions reflect immediately
  const candidate = authorizedPost(postId, cachedPost, fetchedPost, deniedId);
  const activePost = !deletionPending && candidate && currentPostAccess().allows(candidate.id) &&
    roomAllowsPost(candidate.communityId, candidate.isSharedToCampus) ? candidate : undefined;

  const unavailable = errorState ?? (postId && !currentPostAccess().allows(postId)
    ? { kind: 'not_found', message: 'This post does not exist or is no longer available.' }
    : null);

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, x: 18 }}
      animate={isExiting ? { opacity: 0, x: 24 } : { opacity: 1, x: 0 }}
      transition={{
        duration: prefersReducedMotion ? 0 : 0.28,
        ease: [0.22, 1, 0.36, 1],
      }}
      className="mx-auto flex min-h-screen w-full max-w-[620px] flex-col px-3 sm:px-4 pb-32"
    >
      {/* Minimal Glassy Header Row */}
      <header className="sticky top-0 z-20 -mx-3 sm:-mx-4 flex items-center gap-3 bg-[#F8FAFC]/85 px-3 sm:px-4 py-3 backdrop-blur-md">
        <button
          type="button"
          onClick={handleBackClick}
          disabled={isExiting}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-black/10 bg-white/75 text-neutral-800 shadow-sm backdrop-blur-xl transition hover:bg-white cursor-pointer disabled:opacity-60"
          aria-label="Back to feed"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h1 className="font-display text-[18px] font-bold tracking-tight text-neutral-900">
          Post
        </h1>
      </header>

      {!deletionPending && loading && !activePost && (
        <div
          className="space-y-3 rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5 animate-pulse"
          aria-label="Loading post"
        >
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-full bg-[#EFECE6]" />
            <div className="space-y-1.5 flex-1">
              <div className="h-3 w-32 rounded bg-[#EFECE6]" />
              <div className="h-2.5 w-20 rounded bg-[#F5F2EC]" />
            </div>
          </div>
          <div className="h-4 w-3/4 rounded bg-[#EFECE6]" />
          <div className="space-y-2 pt-1">
            <div className="h-3 w-full rounded bg-[#F5F2EC]" />
            <div className="h-3 w-11/12 rounded bg-[#F5F2EC]" />
            <div className="h-3 w-4/5 rounded bg-[#F5F2EC]" />
          </div>
        </div>
      )}

      {deletionPending && (
        <div className="py-6 text-center text-sm text-[#77766F]">
          <p role="status">{deletionUnverified ? 'Deletion could not be verified.' : 'Removing post…'}</p>
          {deletionUnverified && (
            <button type="button" onClick={loadPost} disabled={loading} className="mt-2 font-semibold underline">
              {loading ? 'Checking…' : 'Check again'}
            </button>
          )}
        </div>
      )}
      {!deletionPending && unavailable && !activePost && (
        <div className="rounded-2xl border border-[#E7E3DC] bg-white p-6 text-center space-y-3">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[#F5F2EC] text-[#526457]">
            {unavailable.kind === 'forbidden' ? (
              <Lock className="h-5 w-5" />
            ) : (
              <AlertTriangle className="h-5 w-5" />
            )}
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-[#20211F]">
              {unavailable.kind === 'forbidden'
                ? 'Restricted Post'
                : unavailable.kind === 'not_found'
                  ? 'Post Not Found'
                  : 'Unable to Load Post'}
            </h2>
            <p className="mt-1 text-xs text-[#77766F]">{unavailable.message}</p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            {unavailable.kind === 'network' && (
              <button
                type="button"
                onClick={loadPost}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#20211F] px-4 py-2 text-xs font-semibold text-white hover:bg-[#333532] transition cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </button>
            )}
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-4 py-2 text-xs font-semibold text-[#20211F] hover:bg-[#EDE8DF] transition cursor-pointer"
            >
              Back to Feed
            </button>
          </div>
        </div>
      )}

      {activePost && errorState?.kind === 'network' && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
              <span>Showing cached preview. Could not refresh latest discussion.</span>
              <button
                type="button"
                onClick={loadPost}
                className="font-semibold underline cursor-pointer"
              >
                Retry
              </button>
            </div>
      )}

      <AnimatePresence initial={false} custom={removingPostIds}>
        {activePost && (
          <PostRemovalItem key={activePost.id} id={activePost.id} settling={false}>
            <PostCard
              post={activePost}
              currentUserId={user.id}
              currentUserDisplayName={user.displayName}
              defaultAnonymous={user.defaultAnonymous}
              isFeedPreview={false}
              defaultCommentsOpen={true}
              hideInlineCommentComposer={true}
              externalReplyTarget={replyingTo}
              onSelectReplyTarget={(target) => {
                setReplyingTo(target);
                if (target) {
                  window.setTimeout(() => replyTextareaRef.current?.focus(), 40);
                }
              }}
              onToggleLike={onToggleLike}
              onReactPost={onReactPost}
              onToggleBookmark={onToggleBookmark}
              onShare={onShare}
              onVotePoll={onVotePoll}
              onAddComment={onAddComment}
              onAddReply={onAddReply}
              onDeleteComment={onDeleteComment}
              onToggleCommentLike={onToggleCommentLike}
              onEditPost={onEditPost}
              onDeletePost={onDeletePost}
              onReportPost={onReportPost}
              onBlockAuthor={onBlockAuthor}
              onAuthorClick={onAuthorClick}
              isAdminView={isAdminView}
              onAdminModeratePost={onAdminModeratePost}
            />
          </PostRemovalItem>
        )}
      </AnimatePresence>

      {activePost && hasMoreComments && (
        <div className="mt-2 mb-4 flex flex-col items-center gap-1.5">
          {loadMoreError && (
            <p className="text-xs text-rose-600">{loadMoreError}</p>
          )}
          <button
            type="button"
            onClick={() => void handleLoadMoreComments()}
            disabled={loadingMoreComments}
            className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white/80 px-4 py-1.5 text-xs font-medium text-neutral-700 shadow-sm backdrop-blur-md transition hover:bg-white cursor-pointer disabled:opacity-60"
          >
            {loadingMoreComments ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading more comments…
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" />
                Load more comments
              </>
            )}
          </button>
        </div>
      )}

      {activePost && (
        <>

          {/* Glassy Floating Reply Composer Dock */}
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
            animate={isExiting ? { opacity: 0, y: 12 } : { opacity: 1, y: 0 }}
            transition={{
              duration: prefersReducedMotion ? 0 : 0.24,
              ease: [0.22, 1, 0.36, 1],
            }}
            className="fixed bottom-3 inset-x-0 z-40 px-3 pb-[env(safe-area-inset-bottom)]"
          >
            <form
              onSubmit={handleBottomReplySubmit}
              className="mx-auto w-full max-w-[620px] rounded-[28px] border border-black/10 bg-white/75 px-3 py-2 shadow-[0_8px_32px_rgba(0,0,0,0.08)] backdrop-blur-xl transition-all duration-200"
            >
              {replyingTo && (
                <div className="mb-1.5 flex items-center justify-between gap-2 px-1 text-[12px] text-neutral-600">
                  <span className="truncate">
                    Replying to{' '}
                    <strong className="font-semibold text-neutral-900">
                      {replyingTo.replyToAuthor}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setReplyingTo(null)}
                    aria-label="Cancel reply"
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-neutral-600 hover:bg-black/[0.12] hover:text-neutral-900 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}
              {(replyImageNotice || replyImages.some((x) => x.status === 'error' && x.error)) && (
                <p className="mb-2 rounded-xl border border-rose-200 bg-rose-50/90 px-3 py-1.5 text-[11px] text-rose-700">
                  {replyImages.find((x) => x.status === 'error')?.error || replyImageNotice}
                </p>
              )}

              {replyImages.length > 0 && (
                <div className="mb-2 flex items-center gap-2 overflow-x-auto pb-1">
                  {replyImages.map((it) => (
                    <div
                      key={it.localId}
                      className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-black/10 bg-neutral-100"
                    >
                      {it.previewUrl ? (
                        <img
                          src={it.previewUrl}
                          alt={it.file.name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center p-1 text-center text-[10px] text-neutral-600 break-all">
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
                            onClick={() => void uploadReplyImage(it)}
                            className="flex items-center gap-0.5 rounded bg-white/20 px-1.5 py-0.5 text-[10px] text-white hover:bg-white/30 cursor-pointer"
                          >
                            <RotateCcw className="h-2.5 w-2.5" />
                            Retry
                          </button>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => handleRemoveReplyImage(it)}
                        aria-label="Remove image"
                        className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white backdrop-blur-md hover:bg-black/80 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                  <span className="shrink-0 px-1 text-[11px] font-medium text-neutral-500 tabular-nums">
                    {replyImages.length}/{MAX_REPLY_IMAGES}
                  </span>
                </div>
              )}

              <div className="flex items-end gap-2">
                {replyAnon ? (
                  <div
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-900 text-blue-100 ring-1 ring-black/10"
                    title="Replying anonymously"
                  >
                    <VenetianMask className="h-4 w-4" />
                  </div>
                ) : (
                  <UserAvatar
                    avatarId={user.avatarId}
                    initials={user.initials}
                    avatarColor={user.avatarColor}
                    alt={user.displayName}
                    size="xs"
                    className="h-8 w-8 shrink-0 rounded-full object-cover"
                  />
                )}

                <textarea
                  ref={replyTextareaRef}
                  rows={1}
                  value={replyText}
                  onChange={(e) => {
                    setReplyText(e.target.value);
                    e.target.style.height = 'auto';
                    e.target.style.height = `${Math.min(e.target.scrollHeight, 112)}px`;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleBottomReplySubmit(e);
                    }
                  }}
                  disabled={isSubmittingReply}
                  placeholder={
                    replyingTo
                      ? `Reply to ${replyingTo.replyToAuthor}...`
                      : replyAnon
                        ? 'Reply anonymously...'
                        : 'Post your reply...'
                  }
                  className="min-w-0 flex-1 max-h-28 resize-none border-0 bg-transparent py-1.5 text-[15px] leading-[1.35] text-neutral-900 placeholder:text-neutral-500 focus:outline-none focus:ring-0 disabled:opacity-50"
                />

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => replyImageInputRef.current?.click()}
                    disabled={isSubmittingReply || replyImages.length >= MAX_REPLY_IMAGES}
                    className="flex h-8 w-8 items-center justify-center rounded-full text-neutral-600 transition hover:bg-black/[0.06] hover:text-neutral-900 disabled:opacity-40 cursor-pointer"
                    title={`Attach image (${replyImages.length}/${MAX_REPLY_IMAGES})`}
                    aria-label="Attach image"
                  >
                    <ImagePlus className="h-4 w-4" />
                  </button>
                  <input
                    ref={replyImageInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
                    disabled={isSubmittingReply || replyImages.length >= MAX_REPLY_IMAGES}
                    onChange={handleSelectReplyImages}
                    className="hidden"
                  />

                  <button
                    type="button"
                    onClick={() => setReplyAnon((v) => !v)}
                    title={
                      replyAnon
                        ? 'Anonymous mode — click to post publicly'
                        : `Posting as ${user.displayName} — click to switch to Anonymous`
                    }
                    className="inline-flex shrink-0 items-center gap-1 rounded-full bg-black/[0.05] px-2 py-1 text-[12px] font-medium text-neutral-700 transition hover:bg-black/[0.08] cursor-pointer"
                  >
                    <span className="sm:hidden">
                      {replyAnon ? 'Anon' : user.displayName.split(' ')[0]}
                    </span>
                    <span className="hidden sm:inline max-w-[140px] truncate">
                      {replyAnon ? 'Anonymous' : `Posting as ${user.displayName}`}
                    </span>
                    <ChevronDown className="h-3 w-3 shrink-0 opacity-60" />
                  </button>

                  <button
                    type="submit"
                    disabled={
                      isSubmittingReply ||
                      isUploadingReplyImages ||
                      hasReplyImageError ||
                      (!replyText.trim() && readyReplyImages.length === 0)
                    }
                    aria-label="Send reply"
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-neutral-900 text-white transition hover:bg-neutral-800 disabled:bg-black/15 disabled:text-neutral-400 cursor-pointer"
                  >
                    {isSubmittingReply ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            </form>
          </motion.div>
        </>
      )}
    </motion.div>
  );
};
