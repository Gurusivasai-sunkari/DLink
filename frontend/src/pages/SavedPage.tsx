import React, { useEffect } from 'react';
import { AnimatePresence } from 'framer-motion';
import { PostRemovalItem } from '../components/PostRemovalItem';
import { useSavedAnchor } from '../hooks/useSavedAnchor';
import { Bookmark, FileText } from 'lucide-react';
import type { CommunityPost, PublicAuthor, StudyNote, UserProfile } from '../types';
import { PostCard } from '../components/PostCard';
import { SavedEmpty } from './SavedEmpty';
import { cn } from '../utils/cn';
import { useViewState } from '../hooks/useNavigationState';

interface SavedPageProps {
  user: UserProfile;
  posts: CommunityPost[];
  notes: StudyNote[];
  postsStatus: 'loading' | 'error' | 'ready';
  notesStatus: 'loading' | 'error' | 'ready';
  onRetryPosts: () => void;
  onEnsurePosts?: () => void;
  onPausePosts?: () => void;
  postsError?: string;
  hasMorePosts?: boolean;
  loadingMorePosts?: boolean;
  morePostsError?: string;
  onLoadMorePosts?: () => void | Promise<void>;
  hiddenPostIds?: ReadonlySet<string>;
  removingPostIds?: ReadonlySet<string>;
  onDeletePost?: (id: string, post?: CommunityPost) => void;
  onRetryNotes: () => void;
  onExploreFeed: () => void;
  onExploreStudy: () => void;
  onToggleLike: (postId: string) => void;
  onReactPost?: (postId: string, type: import('../types').ReactionType) => void;
  onOpenPostDetail?: (postId: string) => void;
  onToggleBookmark: (postId: string) => void;
  onShare: (postId: string) => void;
  onVotePoll: (postId: string, optionId: string) => void;
  onAddComment: (
    postId: string,
    content: string,
    isAnonymous: boolean,
    mediaIds?: string[],
    attachments?: import('../types').MediaAttachmentItem[]
  ) => void | Promise<boolean>;
  onAddReply: (
    postId: string,
    parentCommentId: string,
    content: string,
    isAnonymous: boolean,
    replyToAuthor?: string,
    mediaIds?: string[],
    attachments?: import('../types').MediaAttachmentItem[]
  ) => void | Promise<boolean>;
  onDeleteComment?: (postId: string, commentId: string) => void;
  onToggleCommentLike: (postId: string, commentId: string) => void;
  onReportPost: (post: CommunityPost) => void;
  onAuthorClick: (author: PublicAuthor) => void;
  onToggleSaveNote: (noteId: string) => void;
  onDownloadNote: (noteId: string) => void;
}

export const SavedPage: React.FC<SavedPageProps> = ({
  user,
  posts,
  notes,
  postsStatus,
  notesStatus,
  onRetryPosts,
  onEnsurePosts, onPausePosts, postsError, hasMorePosts, loadingMorePosts, morePostsError,
  onLoadMorePosts, hiddenPostIds, removingPostIds = new Set(), onDeletePost,
  onRetryNotes,
  onExploreFeed,
  onExploreStudy,
  onToggleLike,
  onReactPost,
  onOpenPostDetail,
  onToggleBookmark,
  onShare,
  onVotePoll,
  onAddComment,
  onAddReply,
  onDeleteComment,
  onToggleCommentLike,
  onReportPost,
  onAuthorClick,
  onToggleSaveNote,
  onDownloadNote,
}) => {
  const [tab, setTab] = useViewState<'posts' | 'notes'>('saved:tab', 'posts');
  const savedPosts = posts.filter((p) => p.bookmarked && !hiddenPostIds?.has(p.id));
  const savedNotes = notes.filter((n) => n.saved);
  const captureAnchor = useSavedAnchor(savedPosts.map(post => 'post:' + post.id));
  useEffect(() => {
    if (tab !== 'posts') return;
    onEnsurePosts?.();
    return onPausePosts;
  }, [tab, onEnsurePosts, onPausePosts]);

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5">
        <h1 className="font-display text-xl sm:text-[22px] font-bold text-[#20211F] flex items-center gap-2">
          <Bookmark className="h-5 w-5 text-[#526457]" aria-hidden="true" />
          Saved
        </h1>
        <div role="group" aria-label="Saved item type" className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={tab === 'posts'}
            onClick={() => setTab('posts')}
            className={cn(
              'min-h-9 rounded-full border px-3.5 py-1 text-[13px] font-semibold transition',
              tab === 'posts'
                ? 'border-[#20211F] bg-[#20211F] text-white'
                : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E]'
            )}
          >
            Posts ({savedPosts.length}{hasMorePosts ? '+' : ''})
          </button>
          <button
            type="button"
            aria-pressed={tab === 'notes'}
            onClick={() => setTab('notes')}
            className={cn(
              'min-h-9 rounded-full border px-3.5 py-1 text-[13px] font-semibold transition',
              tab === 'notes'
                ? 'border-[#20211F] bg-[#20211F] text-white'
                : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E]'
            )}
          >
            Notes ({savedNotes.length})
          </button>
        </div>
      </section>

      {tab === 'posts' && savedPosts.length === 0 && !hasMorePosts && (
        <SavedEmpty kind="posts" status={postsStatus} message={postsError} onExplore={onExploreFeed} onRetry={onRetryPosts} />
      )}
      {tab === 'notes' && savedNotes.length === 0 && (
        <SavedEmpty kind="notes" status={notesStatus} onExplore={onExploreStudy} onRetry={onRetryNotes} />
      )}

      {tab === 'posts' && (
        <div className="space-y-4">
          {postsError && savedPosts.length > 0 && <p role="alert" className="text-sm text-[#55544E]">{postsError}</p>}
          <AnimatePresence initial={false} custom={removingPostIds}>
          {savedPosts.map((post) => (
            <PostRemovalItem key={post.id} id={post.id} settling={removingPostIds.size > 0}>
            <PostCard
              post={post}
              currentUserId={user.id}
              currentUserDisplayName={user.displayName}
              defaultAnonymous={user.defaultAnonymous}
              onToggleLike={onToggleLike}
              onReactPost={onReactPost}
              onOpenDetail={onOpenPostDetail}
              isFeedPreview={true}
              onToggleBookmark={onToggleBookmark}
              onShare={onShare}
              onVotePoll={onVotePoll}
              onAddComment={onAddComment}
              onAddReply={onAddReply}
              onDeleteComment={onDeleteComment}
              onToggleCommentLike={onToggleCommentLike}
              onReportPost={onReportPost}
              onAuthorClick={onAuthorClick}
              onDeletePost={onDeletePost}
            />
            </PostRemovalItem>
          ))}
          </AnimatePresence>
          {morePostsError && <p role="alert" className="text-sm text-[#55544E]">{morePostsError}</p>}
          {hasMorePosts && onLoadMorePosts && <div className="pt-2 flex justify-center">
            <button type="button" disabled={loadingMorePosts} onClick={() => { captureAnchor(); void onLoadMorePosts(); }}
              className="rounded-xl border border-[#E2E8F0] bg-white px-5 py-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50 transition cursor-pointer">
              {loadingMorePosts ? 'Loading more...' : morePostsError ? 'Try again' : 'Load more posts'}
            </button>
          </div>}
        </div>
      )}

      {tab === 'notes' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {savedNotes.map((note) => (
            <div
              key={note.id}
              data-scroll-anchor={'note:' + note.id}
              className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#526457]">{note.subject}</span>
                <FileText className="h-4 w-4 text-[#77766F]" />
              </div>
              <h3 className="font-display text-sm font-bold text-[#20211F]">{note.title}</h3>
              <p className="text-xs text-[#55544E]">{note.description}</p>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onToggleSaveNote(note.id)}
                  className="rounded-xl border border-[#E7E3DC] px-3 py-1.5 text-xs font-semibold text-[#55544E]"
                >
                  Remove
                </button>
                <button
                  type="button"
                  onClick={() => onDownloadNote(note.id)}
                  className="rounded-xl bg-[#20211F] px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Download
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
