import { createViewerCache } from '../services/sessionBoundary';
import { createRemoteSearch, normalizeSearchQuery } from '../services/remoteSearch';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Clock,
  HelpCircle,
  Users,
  VenetianMask,
} from 'lucide-react';
import type {
  CommunityPost,
  NavSection,
  PublicAuthor,
  StudyDoubt,
  StudyGroup,
  UserProfile,
} from '../types';
import { STUDENTS } from '../data/mockData';
import { apiClient, isBackendConfigured } from '../services/api';
import { authStorage } from '../features/auth/mockAuth';
import { UserAvatar } from '../components/UserAvatar';
import { cn } from '../utils/cn';
import { useViewState } from '../hooks/useNavigationState';

type StudentSearchResult = { query: string; students: PublicAuthor[] };
const studentSearchCache = createViewerCache<StudentSearchResult>(16);

type SearchTab = 'all' | 'posts' | 'students' | 'groups' | 'doubts' | 'projects';

const SUGGESTIONS = ['Canteen', 'DBMS', 'Hackathon', 'Library', 'Design', 'Red-Black'];

interface SearchPageProps {
  query: string;
  submission: { query: string } | null;
  remoteSearchOpen: boolean;
  onQueryChange: (q: string) => void;
  recentSearches: string[];
  onAddRecentSearch: (q: string) => void;
  user: UserProfile;
  posts: CommunityPost[];
  doubts: StudyDoubt[];
  studyGroups: StudyGroup[];
  teams: Array<{ id: string; title: string; description: string; requiredSkills: string[] }>;
  onNavigate: (section: NavSection, subTab?: string) => void;
  onViewStudent: (student: PublicAuthor) => void;
}

export const SearchPage: React.FC<SearchPageProps> = ({
  query,
  submission,
  remoteSearchOpen,
  onQueryChange,
  recentSearches,
  onAddRecentSearch,
  user,
  posts,
  doubts,
  studyGroups,
  teams,
  onNavigate,
  onViewStudent,
}) => {
  const [tab, setTab] = useViewState<SearchTab>('search:tab', 'all');
  const [remoteResult, setRemoteResult] = useState<StudentSearchResult | null>(() => studentSearchCache.get(studentSearchCache.key(normalizeSearchQuery(query))) ?? null);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  type StudentResponse = Awaited<ReturnType<typeof apiClient.searchPublicStudents>>;
  const search = useRef<ReturnType<typeof createRemoteSearch<StudentResponse>> | null>(null);
  const lastSubmission = useRef<typeof submission>(null);
  const q = normalizeSearchQuery(query);
  const hasAuth = isBackendConfigured() && Boolean(authStorage.getToken());

  useLayoutEffect(() => {
    const request = createRemoteSearch(apiClient.searchPublicStudents, (term, result) => {
      if (!result) { setRemoteError(term); return; }
      setRemoteError(null);
      const next = { query: term, students: (result?.students ?? []).map((student) => ({
        id: student.id,
        name: student.displayName,
        handle: student.handle,
        avatarColor: 'bg-[#3F4E42] text-white',
        avatarId: student.avatarId ?? null,
        initials: (student.displayName || 'DL').split(' ').map((word) => word[0]).join('').slice(0, 2).toUpperCase(),
        department: student.department || '',
        year: student.year || '',
        verified: true,
      })) };
      studentSearchCache.set(studentSearchCache.key(term), next);
      setRemoteResult(next);
    });
    search.current = request;
    return () => {
      request.dispose();
      search.current = null;
      lastSubmission.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (!hasAuth || !q || !remoteSearchOpen) {
      search.current?.cancel();
      if (!q) setRemoteResult(null);
      return;
    }
    const immediate = submission !== lastSubmission.current && submission?.query === q;
    lastSubmission.current = submission;
    search.current?.start(q, immediate);
  }, [hasAuth, q, remoteSearchOpen, submission]);

  useEffect(() => {
    setRemoteResult((previous) => previous?.query === q ? previous : studentSearchCache.get(studentSearchCache.key(q)) ?? null);
    setRemoteError(null);
  }, [q]);

  const backendStudents = hasAuth && remoteResult?.query === q ? remoteResult.students : null;

  // IMPORTANT PRIVACY RULE: Anonymous posts never match real author names/handles in search!
  const matchedPosts = q
    ? posts.filter((p) => {
        const publicAuthorMatch =
          !p.isAnonymous &&
          p.author &&
          (p.author.name.toLowerCase().includes(q) ||
            p.author.handle.toLowerCase().includes(q));
        return (
          p.content.toLowerCase().includes(q) ||
          (p.title?.toLowerCase().includes(q) ?? false) ||
          p.tags.some((t) => t.toLowerCase().includes(q)) ||
          Boolean(publicAuthorMatch)
        );
      })
    : [];

  // Only discoverable students appear in student search
  const discoverableStudents: PublicAuthor[] = [
    ...STUDENTS,
    ...(user.discoverable
      ? [
          {
            id: user.id,
            name: user.displayName,
            handle: user.handle,
            avatarColor: user.avatarColor,
            avatarId: user.avatarId ?? null,
            initials: user.initials,
            department: user.department,
            year: user.year,
            verified: true,
          },
        ]
      : []),
  ];

  const matchedStudents =
    backendStudents !== null
      ? backendStudents
      : q
        ? discoverableStudents.filter(
            (s) =>
              s.name.toLowerCase().includes(q) ||
              s.handle.toLowerCase().includes(q) ||
              s.department.toLowerCase().includes(q)
          )
        : [];

  const matchedGroups = q
    ? studyGroups.filter(
        (g) =>
          g.name.toLowerCase().includes(q) ||
          g.subject.toLowerCase().includes(q) ||
          g.description.toLowerCase().includes(q)
      )
    : [];

  const matchedDoubts = q
    ? doubts.filter(
        (d) =>
          d.title.toLowerCase().includes(q) ||
          d.subject.toLowerCase().includes(q) ||
          d.details.toLowerCase().includes(q)
      )
    : [];

  const matchedTeams = q
    ? teams.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.requiredSkills.some((s) => s.toLowerCase().includes(q))
      )
    : [];

  const totalMatches =
    matchedPosts.length +
    matchedStudents.length +
    matchedGroups.length +
    matchedDoubts.length +
    matchedTeams.length;

  const handleSearchTrigger = (term: string) => {
    onQueryChange(term);
    if (term.trim()) onAddRecentSearch(term.trim());
  };

  return (
    <div className="space-y-5">
      {hasAuth && q && remoteResult?.query !== q && <p role="status" className="text-xs text-[#55544E]">{remoteError === q ? 'Unable to load search results. Please try again.' : 'Searching...'}</p>}
      <section className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-4">
        <div>
          <h1 className="font-display text-xl font-bold text-[#20211F]">
            Global Campus Search
          </h1>
          <p className="text-xs text-[#55544E] mt-0.5">
            Search discussions, discoverable students, study groups, events, doubts, and projects. Anonymous authors stay hidden.
          </p>
        </div>

        {/* Suggestions & Recent Searches */}
        {!q && (
          <div className="space-y-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#77766F] mb-2">
                Suggested Searches
              </p>
              <div className="flex flex-wrap gap-1.5">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => handleSearchTrigger(s)}
                    className="rounded-full border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-1 text-xs font-medium text-[#20211F] hover:border-[#BAC9BE]"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            {recentSearches.length > 0 && (
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#77766F] mb-2">
                  Recent Searches
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {recentSearches.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => handleSearchTrigger(r)}
                      className="inline-flex items-center gap-1 rounded-full bg-[#EDF1EE] px-3 py-1 text-xs font-medium text-[#526457] hover:bg-[#DFE7E1]"
                    >
                      <Clock className="h-3 w-3" /> {r}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Filter Tabs */}
        {q && (
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {[
              { id: 'all' as const, label: `All (${totalMatches})` },
              { id: 'posts' as const, label: `Posts (${matchedPosts.length})` },
              { id: 'students' as const, label: `Students (${matchedStudents.length})` },
              { id: 'doubts' as const, label: `Doubts (${matchedDoubts.length})` },
              { id: 'groups' as const, label: `Study Groups (${matchedGroups.length})` },
              { id: 'projects' as const, label: `Projects (${matchedTeams.length})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  'shrink-0 rounded-xl border px-3 py-1.5 text-xs font-semibold transition',
                  tab === t.id
                    ? 'border-[#20211F] bg-[#20211F] text-white'
                    : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E]'
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </section>

      {q && totalMatches === 0 && (!hasAuth || remoteResult?.query === q) && (
        <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center">
          <p className="text-sm font-semibold text-[#20211F]">
            No campus matches found for “{query}”
          </p>
          <p className="mt-1 text-xs text-[#77766F]">
            Try searching a broader subject, topic tag, or event keyword.
          </p>
        </div>
      )}

      {/* Results */}
      {q && totalMatches > 0 && (
        <div className="space-y-4">
          {(tab === 'all' || tab === 'students') && matchedStudents.length > 0 && (
            <section className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-2.5">
              <h2 className="font-display text-sm font-bold text-[#20211F] flex items-center gap-1.5">
                <Users className="h-4 w-4 text-[#526457]" /> Discoverable Students
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {matchedStudents.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onViewStudent(s)}
                  data-scroll-anchor={'student:' + s.id}
                    className="flex items-center gap-3 rounded-xl border border-[#EFEFF4] bg-[#F5F2EC] p-3 text-left hover:border-[#BAC9BE]"
                  >
                    <UserAvatar
                      avatarId={s.avatarId}
                      initials={s.initials}
                      avatarColor={s.avatarColor}
                      alt={s.name}
                      size="sm"
                    />
                    <div>
                      <p className="text-xs font-bold text-[#20211F]">{s.name}</p>
                      <p className="text-[11px] text-[#77766F]">
                        {s.handle} • {s.department}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {(tab === 'all' || tab === 'posts') && matchedPosts.length > 0 && (
            <section className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-2.5">
              <h2 className="font-display text-sm font-bold text-[#20211F]">
                Posts & Discussions
              </h2>
              {matchedPosts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onNavigate('communities')}
                  className="block w-full rounded-xl border border-[#EFEFF4] bg-[#F5F2EC] p-3 text-left hover:border-[#BAC9BE]"
                >
                  <div className="flex items-center justify-between text-[11px] text-[#77766F]">
                    <span className="font-semibold text-[#20211F] flex items-center gap-1">
                      {p.isAnonymous && <VenetianMask className="h-3 w-3 text-[#526457]" />}
                      {p.isAnonymous || !p.author ? 'Anonymous Student' : p.author.name}
                    </span>
                    <span>{p.category}</span>
                  </div>
                  <p className="mt-1 text-xs font-bold text-[#20211F]">
                    {p.title || p.content.slice(0, 80)}
                  </p>
                  <p className="mt-0.5 text-xs text-[#55544E] line-clamp-2">{p.content}</p>
                </button>
              ))}
            </section>
          )}

          {(tab === 'all' || tab === 'doubts') && matchedDoubts.length > 0 && (
            <section className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-2.5">
              <h2 className="font-display text-sm font-bold text-[#20211F] flex items-center gap-1.5">
                <HelpCircle className="h-4 w-4 text-sky-600" /> Study Hub Doubts
              </h2>
              {matchedDoubts.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onNavigate('study-hub', 'doubts')}
                  className="block w-full rounded-xl border border-[#EFEFF4] bg-[#F5F2EC] p-3 text-left hover:border-[#BAC9BE]"
                >
                  <p className="text-[11px] font-semibold text-sky-700">{d.subject}</p>
                  <p className="text-xs font-bold text-[#20211F] mt-0.5">{d.title}</p>
                </button>
              ))}
            </section>
          )}

          {(tab === 'all' || tab === 'groups') && matchedGroups.length > 0 && (
            <section className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-2.5">
              <h2 className="font-display text-sm font-bold text-[#20211F]">Study Groups</h2>
              {matchedGroups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => onNavigate('study-hub', 'groups')}
                  className="block w-full rounded-xl border border-[#EFEFF4] bg-[#F5F2EC] p-3 text-left hover:border-[#BAC9BE]"
                >
                  <p className="text-xs font-bold text-[#20211F]">{g.name}</p>
                  <p className="text-[11px] text-[#55544E]">{g.description}</p>
                </button>
              ))}
            </section>
          )}

          {(tab === 'all' || tab === 'projects') && matchedTeams.length > 0 && (
            <section className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-2.5">
              <h2 className="font-display text-sm font-bold text-[#20211F]">
                Team & Project Listings
              </h2>
              {matchedTeams.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onNavigate('fun-zone')}
                  className="block w-full rounded-xl border border-[#EFEFF4] bg-[#F5F2EC] p-3 text-left hover:border-[#BAC9BE]"
                >
                  <p className="text-xs font-bold text-[#20211F]">{t.title}</p>
                  <p className="text-[11px] text-[#55544E]">{t.description}</p>
                </button>
              ))}
            </section>
          )}
        </div>
      )}
    </div>
  );
};
