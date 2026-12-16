import React, { useState } from 'react';
import { Bookmark, FileText } from 'lucide-react';
import type { CommunityPost, PublicAuthor, StudyNote, UserProfile } from '../types';
import { PostCard } from '../components/PostCard';
import { cn } from '../utils/cn';

interface SavedPageProps {
  user: UserProfile;
  posts: CommunityPost[];
  notes: StudyNote[];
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
  const [tab, setTab] = useState<'posts' | 'notes'>('posts');
  const savedPosts = posts.filter((p) => p.bookmarked);
  const savedNotes = notes.filter((n) => n.saved);

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-[#E7E3DC] bg-white p-5">
        <h1 className="font-display text-xl font-bold text-[#20211F] flex items-center gap-2">
          <Bookmark className="h-5 w-5 text-[#526457]" />
          Saved Bookmarks
        </h1>
        <p className="text-xs text-[#55544E] mt-0.5">
          Posts, discussions, and study notes you’ve saved for later.
        </p>

        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={() => setTab('posts')}
            className={cn(
              'rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition',
              tab === 'posts'
                ? 'border-[#20211F] bg-[#20211F] text-white'
                : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E]'
            )}
          >
            Saved Posts ({savedPosts.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('notes')}
            className={cn(
              'rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition',
              tab === 'notes'
                ? 'border-[#20211F] bg-[#20211F] text-white'
                : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E]'
            )}
          >
            Saved Notes ({savedNotes.length})
          </button>
        </div>
      </section>

      {tab === 'posts' && (
        <div className="space-y-4">
          {savedPosts.length === 0 ? (
            <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center text-xs text-[#77766F]">
              No saved posts yet. Tap Save on any feed post to bookmark it here.
            </div>
          ) : (
            savedPosts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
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
              />
            ))
          )}
        </div>
      )}

      {tab === 'notes' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {savedNotes.length === 0 ? (
            <div className="md:col-span-2 rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center text-xs text-[#77766F]">
              No saved study notes yet. Browse Study Hub → Notes to save materials.
            </div>
          ) : (
            savedNotes.map((note) => (
              <div
                key={note.id}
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
            ))
          )}
        </div>
      )}
    </div>
  );
};
