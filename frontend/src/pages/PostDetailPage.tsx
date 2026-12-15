import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, Lock, RefreshCw } from 'lucide-react';
import type {
  CommunityPost,
  ModerationStatus,
  PublicAuthor,
  ReactionType,
  UserProfile,
} from '../types';
import { apiClient, ApiError } from '../services/api';
import { mapBackendPost } from '../services/mappers';
import { PostCard } from '../components/PostCard';

interface PostDetailPageProps {
  postId: string | null;
  cachedPost?: CommunityPost;
  user: UserProfile;
  hasBackendAuth: boolean;
  onBack: () => void;
  onSyncPost: (post: CommunityPost) => void;
  onToggleLike: (postId: string) => void;
  onReactPost?: (postId: string, type: ReactionType) => void;
  onToggleBookmark: (postId: string) => void;
  onShare: (postId: string) => void;
  onVotePoll: (postId: string, optionId: string) => void;
  onAddComment: (postId: string, content: string, isAnonymous: boolean) => void | Promise<boolean>;
  onAddReply: (
    postId: string,
    parentCommentId: string,
    content: string,
    isAnonymous: boolean,
    replyToAuthor?: string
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
  user,
  hasBackendAuth,
  onBack,
  onSyncPost,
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
  const [errorState, setErrorState] = useState<{
    kind: 'not_found' | 'forbidden' | 'network';
    message: string;
  } | null>(null);

  const loadPost = useCallback(async () => {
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

    setLoading(true);
    setErrorState(null);
    try {
      const res = await apiClient.getPost(postId);
      const mapped = mapBackendPost(res.post, user.id);
      setFetchedPost(mapped);
      onSyncPost(mapped);
    } catch (err) {
      if (err instanceof ApiError) {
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
      setLoading(false);
    }
  }, [cachedPost, hasBackendAuth, onSyncPost, postId, user.id]);

  useEffect(() => {
    setFetchedPost(null);
    loadPost();
  }, [postId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Prefer live cachedPost once hydrated/mutated so optimistic replies/reactions reflect immediately
  const activePost = cachedPost ?? fetchedPost;

  return (
    <div className="space-y-4 pb-24">
      {/* Compact Sticky Subheader */}
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#E7E3DC] bg-white px-3.5 py-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[#20211F] hover:bg-[#F5F2EC] transition cursor-pointer"
          aria-label="Back to feed"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back</span>
        </button>
        <h1 className="font-display text-sm font-bold text-[#20211F]">Post</h1>
        <div className="w-14" aria-hidden="true" />
      </div>

      {loading && !activePost && (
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

      {errorState && !activePost && (
        <div className="rounded-2xl border border-[#E7E3DC] bg-white p-6 text-center space-y-3">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[#F5F2EC] text-[#526457]">
            {errorState.kind === 'forbidden' ? (
              <Lock className="h-5 w-5" />
            ) : (
              <AlertTriangle className="h-5 w-5" />
            )}
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-[#20211F]">
              {errorState.kind === 'forbidden'
                ? 'Restricted Post'
                : errorState.kind === 'not_found'
                  ? 'Post Not Found'
                  : 'Unable to Load Post'}
            </h2>
            <p className="mt-1 text-xs text-[#77766F]">{errorState.message}</p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            {errorState.kind === 'network' && (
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

      {activePost && (
        <>
          {errorState && errorState.kind === 'network' && (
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

          <PostCard
            post={activePost}
            currentUserId={user.id}
            currentUserDisplayName={user.displayName}
            defaultAnonymous={user.defaultAnonymous}
            isFeedPreview={false}
            defaultCommentsOpen={true}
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
            onDeletePost={(id) => {
              onDeletePost?.(id);
              onBack();
            }}
            onReportPost={onReportPost}
            onBlockAuthor={onBlockAuthor}
            onAuthorClick={onAuthorClick}
            isAdminView={isAdminView}
            onAdminModeratePost={onAdminModeratePost}
          />
        </>
      )}
    </div>
  );
};
