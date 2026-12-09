import React, { useState } from 'react';
import {
  Award,
  Bookmark,
  Edit3,
  Eye,
  EyeOff,
  ShieldCheck,
  VenetianMask,
} from 'lucide-react';
import type { CommunityPost, PublicAuthor, UserProfile } from '../types';
import { PostCard } from '../components/PostCard';
import { Modal } from '../components/Modal';
import { cn } from '../utils/cn';

interface ProfilePageProps {
  user: UserProfile;
  viewingStudent?: PublicAuthor | null;
  onClearViewingStudent: () => void;
  posts: CommunityPost[];
  onUpdateProfile: (next: UserProfile) => void;
  onToggleLike: (postId: string) => void;
  onToggleBookmark: (postId: string) => void;
  onShare: (postId: string) => void;
  onVotePoll: (postId: string, optionId: string) => void;
  onAddComment: (postId: string, content: string, isAnonymous: boolean) => void;
  onAddReply: (
    postId: string,
    parentCommentId: string,
    content: string,
    isAnonymous: boolean,
    replyToAuthor?: string
  ) => void;
  onToggleCommentLike: (postId: string, commentId: string) => void;
  onReportPost: (post: CommunityPost) => void;
}

export const ProfilePage: React.FC<ProfilePageProps> = ({
  user,
  viewingStudent,
  onClearViewingStudent,
  posts,
  onUpdateProfile,
  onToggleLike,
  onToggleBookmark,
  onShare,
  onVotePoll,
  onAddComment,
  onAddReply,
  onToggleCommentLike,
  onReportPost,
}) => {
  const [tab, setTab] = useState<'posts' | 'saved' | 'achievements'>('posts');
  const [editOpen, setEditOpen] = useState(false);

  const [nameInput, setNameInput] = useState(user.displayName);
  const [bioInput, setBioInput] = useState(user.bio);
  const [deptInput, setDeptInput] = useState(user.department);
  const [yearInput, setYearInput] = useState(user.year);
  const [skillsInput, setSkillsInput] = useState(user.skills.join(', '));
  const [interestsInput, setInterestsInput] = useState(user.interests.join(', '));

  const isOwnProfile = !viewingStudent || viewingStudent.id === user.id;

  // Strictly show ONLY public (non-anonymous) posts on a profile page!
  const publicPosts = posts.filter((p) => {
    if (p.isAnonymous || !p.author) return false;
    return isOwnProfile ? p.author.id === user.id : p.author.id === viewingStudent?.id;
  });

  const savedPosts = posts.filter((p) => p.bookmarked);

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateProfile({
      ...user,
      displayName: nameInput.trim() || user.displayName,
      bio: bioInput.trim(),
      department: deptInput.trim() || user.department,
      year: yearInput.trim() || user.year,
      skills: skillsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      interests: interestsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    });
    setEditOpen(false);
  };

  const displayName = isOwnProfile ? user.displayName : viewingStudent!.name;
  const displayHandle = isOwnProfile ? user.handle : viewingStudent!.handle;
  const displayInitials = isOwnProfile ? user.initials : viewingStudent!.initials;
  const displayAvatarColor = isOwnProfile
    ? user.avatarColor
    : viewingStudent!.avatarColor;
  const displayDept = isOwnProfile ? user.department : viewingStudent!.department;
  const displayYear = isOwnProfile ? user.year : viewingStudent!.year;

  return (
    <div className="space-y-5">
      {!isOwnProfile && (
        <div className="flex items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs">
          <span className="font-medium text-indigo-900">
            Viewing public student profile of <strong>{displayName}</strong>
          </span>
          <button
            type="button"
            onClick={onClearViewingStudent}
            className="font-semibold text-indigo-700 hover:underline"
          >
            Back to My Profile
          </button>
        </div>
      )}

      {/* Profile Header Card */}
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div
              className={cn(
                'flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl font-display text-xl font-bold shadow-xs',
                displayAvatarColor
              )}
            >
              {displayInitials}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-xl font-bold text-[#17171B]">
                  {displayName}
                </h1>
                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                  <ShieldCheck className="h-3 w-3" /> Verified Student
                </span>
              </div>
              <p className="text-xs text-[#7E7E8F] mt-0.5">
                {displayHandle} • {displayDept} • {displayYear}
              </p>
              {isOwnProfile && user.bio && (
                <p className="mt-2.5 text-sm text-[#2F2F38] max-w-xl leading-relaxed">
                  {user.bio}
                </p>
              )}
            </div>
          </div>

          {isOwnProfile && (
            <button
              type="button"
              onClick={() => setEditOpen(true)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs font-semibold text-[#17171B] hover:bg-slate-100"
            >
              <Edit3 className="h-3.5 w-3.5" /> Edit Profile
            </button>
          )}
        </div>

        {/* Skills & Interests */}
        {isOwnProfile && (
          <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-[#F0F0F5] pt-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#7E7E8F] mb-2">
                Skills
              </p>
              <div className="flex flex-wrap gap-1.5">
                {user.skills.map((sk) => (
                  <span
                    key={sk}
                    className="rounded-lg bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700"
                  >
                    {sk}
                  </span>
                ))}
              </div>
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#7E7E8F] mb-2">
                Interests
              </p>
              <div className="flex flex-wrap gap-1.5">
                {user.interests.map((int) => (
                  <span
                    key={int}
                    className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-[#525260]"
                  >
                    {int}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Quick Privacy Toggles on Own Profile */}
        {isOwnProfile && (
          <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-[#F0F0F5] pt-4">
            <button
              type="button"
              onClick={() =>
                onUpdateProfile({ ...user, discoverable: !user.discoverable })
              }
              className="flex items-center justify-between rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2.5 text-left hover:border-indigo-300 transition"
            >
              <div className="flex items-center gap-2.5">
                {user.discoverable ? (
                  <Eye className="h-4 w-4 text-indigo-600" />
                ) : (
                  <EyeOff className="h-4 w-4 text-slate-500" />
                )}
                <div>
                  <p className="text-xs font-semibold text-[#17171B]">
                    Profile Discoverability
                  </p>
                  <p className="text-[11px] text-[#7E7E8F]">
                    {user.discoverable
                      ? 'Visible in Global Student Search'
                      : 'Hidden from Student Search'}
                  </p>
                </div>
              </div>
              <span
                className={cn(
                  'rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                  user.discoverable
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-slate-200 text-slate-700'
                )}
              >
                {user.discoverable ? 'ON' : 'OFF'}
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                onUpdateProfile({ ...user, defaultAnonymous: !user.defaultAnonymous })
              }
              className="flex items-center justify-between rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2.5 text-left hover:border-indigo-300 transition"
            >
              <div className="flex items-center gap-2.5">
                <VenetianMask className="h-4 w-4 text-indigo-600" />
                <div>
                  <p className="text-xs font-semibold text-[#17171B]">
                    Default Anonymous Mode
                  </p>
                  <p className="text-[11px] text-[#7E7E8F]">
                    {user.defaultAnonymous
                      ? 'Posts start as Anonymous Student'
                      : 'Posts start with Public Profile'}
                  </p>
                </div>
              </div>
              <span
                className={cn(
                  'rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                  user.defaultAnonymous
                    ? 'bg-slate-900 text-indigo-200'
                    : 'bg-slate-200 text-slate-700'
                )}
              >
                {user.defaultAnonymous ? 'ANON' : 'PUBLIC'}
              </span>
            </button>
          </div>
        )}
      </section>

      {/* Profile Content Tabs */}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setTab('posts')}
          className={cn(
            'rounded-xl border px-3.5 py-2 text-xs font-semibold transition',
            tab === 'posts'
              ? 'border-indigo-600 bg-indigo-600 text-white'
              : 'border-[#E4E4EA] bg-white text-[#525260]'
          )}
        >
          Public Posts ({publicPosts.length})
        </button>
        {isOwnProfile && (
          <>
            <button
              type="button"
              onClick={() => setTab('saved')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition',
                tab === 'saved'
                  ? 'border-indigo-600 bg-indigo-600 text-white'
                  : 'border-[#E4E4EA] bg-white text-[#525260]'
              )}
            >
              <Bookmark className="h-3.5 w-3.5" />
              Saved ({savedPosts.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('achievements')}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition',
                tab === 'achievements'
                  ? 'border-indigo-600 bg-indigo-600 text-white'
                  : 'border-[#E4E4EA] bg-white text-[#525260]'
              )}
            >
              <Award className="h-3.5 w-3.5" />
              Achievements
            </button>
          </>
        )}
      </div>

      {tab === 'posts' && (
        <div className="space-y-4">
          {publicPosts.length === 0 ? (
            <div className="rounded-2xl border border-[#E4E4EA] bg-white p-8 text-center">
              <p className="text-sm font-semibold text-[#17171B]">
                No public posts displayed here.
              </p>
              <p className="mt-1 text-xs text-[#7E7E8F]">
                Anonymous posts are never linked to public profiles to protect student privacy.
              </p>
            </div>
          ) : (
            publicPosts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                currentUserDisplayName={user.displayName}
                defaultAnonymous={user.defaultAnonymous}
                onToggleLike={onToggleLike}
                onToggleBookmark={onToggleBookmark}
                onShare={onShare}
                onVotePoll={onVotePoll}
                onAddComment={onAddComment}
                onAddReply={onAddReply}
                onToggleCommentLike={onToggleCommentLike}
                onReportPost={onReportPost}
              />
            ))
          )}
        </div>
      )}

      {tab === 'saved' && isOwnProfile && (
        <div className="space-y-4">
          {savedPosts.length === 0 ? (
            <div className="rounded-2xl border border-[#E4E4EA] bg-white p-8 text-center text-xs text-[#7E7E8F]">
              Bookmark posts from Campus Community to find them here anytime.
            </div>
          ) : (
            savedPosts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                currentUserDisplayName={user.displayName}
                defaultAnonymous={user.defaultAnonymous}
                onToggleLike={onToggleLike}
                onToggleBookmark={onToggleBookmark}
                onShare={onShare}
                onVotePoll={onVotePoll}
                onAddComment={onAddComment}
                onAddReply={onAddReply}
                onToggleCommentLike={onToggleCommentLike}
                onReportPost={onReportPost}
              />
            ))
          )}
        </div>
      )}

      {tab === 'achievements' && isOwnProfile && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[
            { title: 'First Post', detail: 'Published on Campus Community' },
            { title: 'Helpful Student', detail: 'Supported peers in Study Hub' },
            { title: 'SRM AP Verified', detail: `${user.department} • ${user.year}` },
          ].map((a) => (
            <div
              key={a.title}
              className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4"
            >
              <Award className="h-5 w-5 text-indigo-600" />
              <p className="mt-2 font-display text-sm font-bold text-[#17171B]">
                {a.title}
              </p>
              <p className="text-xs text-[#525260] mt-0.5">{a.detail}</p>
            </div>
          ))}
        </div>
      )}

      {/* Edit Profile Modal */}
      <Modal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit Student Profile"
        subtitle="Update how your public profile looks when you choose to share publicly."
      >
        <form onSubmit={handleSaveProfile} className="space-y-3">
          <input
            type="text"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder="Display Name"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs"
            required
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={deptInput}
              onChange={(e) => setDeptInput(e.target.value)}
              placeholder="Department"
              className="rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-2 text-xs"
            />
            <input
              type="text"
              value={yearInput}
              onChange={(e) => setYearInput(e.target.value)}
              placeholder="Year"
              className="rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-2 text-xs"
            />
          </div>
          <textarea
            rows={2}
            value={bioInput}
            onChange={(e) => setBioInput(e.target.value)}
            placeholder="Short bio..."
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs resize-none"
          />
          <input
            type="text"
            value={skillsInput}
            onChange={(e) => setSkillsInput(e.target.value)}
            placeholder="Skills (comma separated)"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs"
          />
          <input
            type="text"
            value={interestsInput}
            onChange={(e) => setInterestsInput(e.target.value)}
            placeholder="Interests (comma separated)"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs"
          />
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditOpen(false)}
              className="rounded-xl border border-[#E4E4EA] px-4 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
            >
              Save Changes
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
