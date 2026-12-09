import React, { useState } from 'react';
import {
  Calendar,
  Clock,
  HelpCircle,
  Search,
  Users,
  VenetianMask,
} from 'lucide-react';
import type {
  CampusEvent,
  CommunityPost,
  NavSection,
  PublicAuthor,
  StudyDoubt,
  StudyGroup,
  UserProfile,
} from '../types';
import { STUDENTS } from '../data/mockData';
import { cn } from '../utils/cn';

type SearchTab = 'all' | 'posts' | 'students' | 'groups' | 'events' | 'doubts' | 'projects';

const SUGGESTIONS = ['Canteen', 'DBMS', 'Hackathon', 'Library', 'Design', 'Red-Black'];

interface SearchPageProps {
  query: string;
  onQueryChange: (q: string) => void;
  recentSearches: string[];
  onAddRecentSearch: (q: string) => void;
  user: UserProfile;
  posts: CommunityPost[];
  doubts: StudyDoubt[];
  studyGroups: StudyGroup[];
  events: CampusEvent[];
  teams: Array<{ id: string; title: string; description: string; requiredSkills: string[] }>;
  onNavigate: (section: NavSection, subTab?: string) => void;
  onViewStudent: (student: PublicAuthor) => void;
}

export const SearchPage: React.FC<SearchPageProps> = ({
  query,
  onQueryChange,
  recentSearches,
  onAddRecentSearch,
  user,
  posts,
  doubts,
  studyGroups,
  events,
  teams,
  onNavigate,
  onViewStudent,
}) => {
  const [tab, setTab] = useState<SearchTab>('all');
  const q = query.trim().toLowerCase();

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
            initials: user.initials,
            department: user.department,
            year: user.year,
            verified: true,
          },
        ]
      : []),
  ];

  const matchedStudents = q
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

  const matchedEvents = q
    ? events.filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          e.description.toLowerCase().includes(q) ||
          e.category.toLowerCase().includes(q)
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
    matchedEvents.length +
    matchedDoubts.length +
    matchedTeams.length;

  const handleSearchTrigger = (term: string) => {
    onQueryChange(term);
    if (term.trim()) onAddRecentSearch(term.trim());
  };

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-4">
        <div>
          <h1 className="font-display text-xl font-bold text-[#17171B]">
            Global Campus Search
          </h1>
          <p className="text-xs text-[#525260] mt-0.5">
            Search discussions, discoverable students, study groups, events, doubts, and projects. Anonymous authors stay hidden.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (query.trim()) onAddRecentSearch(query.trim());
          }}
          className="relative"
        >
          <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#7E7E8F]" />
          <input
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Try 'DBMS', 'Canteen', 'Hackathon', or a student name..."
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] py-2.5 pl-10 pr-4 text-sm focus:border-indigo-400 focus:bg-white focus:outline-none"
          />
        </form>

        {/* Suggestions & Recent Searches */}
        {!q && (
          <div className="space-y-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#7E7E8F] mb-2">
                Suggested Searches
              </p>
              <div className="flex flex-wrap gap-1.5">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => handleSearchTrigger(s)}
                    className="rounded-full border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-1 text-xs font-medium text-[#17171B] hover:border-indigo-300"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            {recentSearches.length > 0 && (
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#7E7E8F] mb-2">
                  Recent Searches
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {recentSearches.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => handleSearchTrigger(r)}
                      className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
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
              { id: 'events' as const, label: `Events (${matchedEvents.length})` },
              { id: 'projects' as const, label: `Projects (${matchedTeams.length})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  'shrink-0 rounded-xl border px-3 py-1.5 text-xs font-semibold transition',
                  tab === t.id
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-[#E4E4EA] bg-[#F9F9FB] text-[#525260]'
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </section>

      {q && totalMatches === 0 && (
        <div className="rounded-2xl border border-[#E4E4EA] bg-white p-8 text-center">
          <p className="text-sm font-semibold text-[#17171B]">
            No campus matches found for “{query}”
          </p>
          <p className="mt-1 text-xs text-[#7E7E8F]">
            Try searching a broader subject, topic tag, or event keyword.
          </p>
        </div>
      )}

      {/* Results */}
      {q && totalMatches > 0 && (
        <div className="space-y-4">
          {(tab === 'all' || tab === 'students') && matchedStudents.length > 0 && (
            <section className="rounded-2xl border border-[#E4E4EA] bg-white p-4 space-y-2.5">
              <h2 className="font-display text-sm font-bold text-[#17171B] flex items-center gap-1.5">
                <Users className="h-4 w-4 text-indigo-600" /> Discoverable Students
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {matchedStudents.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => onViewStudent(s)}
                    className="flex items-center gap-3 rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3 text-left hover:border-indigo-300"
                  >
                    <span
                      className={cn(
                        'flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-display text-xs font-bold',
                        s.avatarColor
                      )}
                    >
                      {s.initials}
                    </span>
                    <div>
                      <p className="text-xs font-bold text-[#17171B]">{s.name}</p>
                      <p className="text-[11px] text-[#7E7E8F]">
                        {s.handle} • {s.department}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {(tab === 'all' || tab === 'posts') && matchedPosts.length > 0 && (
            <section className="rounded-2xl border border-[#E4E4EA] bg-white p-4 space-y-2.5">
              <h2 className="font-display text-sm font-bold text-[#17171B]">
                Posts & Discussions
              </h2>
              {matchedPosts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onNavigate('communities')}
                  className="block w-full rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3 text-left hover:border-indigo-300"
                >
                  <div className="flex items-center justify-between text-[11px] text-[#7E7E8F]">
                    <span className="font-semibold text-[#17171B] flex items-center gap-1">
                      {p.isAnonymous && <VenetianMask className="h-3 w-3 text-indigo-600" />}
                      {p.isAnonymous || !p.author ? 'Anonymous Student' : p.author.name}
                    </span>
                    <span>{p.category}</span>
                  </div>
                  <p className="mt-1 text-xs font-bold text-[#17171B]">
                    {p.title || p.content.slice(0, 80)}
                  </p>
                  <p className="mt-0.5 text-xs text-[#525260] line-clamp-2">{p.content}</p>
                </button>
              ))}
            </section>
          )}

          {(tab === 'all' || tab === 'doubts') && matchedDoubts.length > 0 && (
            <section className="rounded-2xl border border-[#E4E4EA] bg-white p-4 space-y-2.5">
              <h2 className="font-display text-sm font-bold text-[#17171B] flex items-center gap-1.5">
                <HelpCircle className="h-4 w-4 text-sky-600" /> Study Hub Doubts
              </h2>
              {matchedDoubts.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onNavigate('study-hub', 'doubts')}
                  className="block w-full rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3 text-left hover:border-indigo-300"
                >
                  <p className="text-[11px] font-semibold text-sky-700">{d.subject}</p>
                  <p className="text-xs font-bold text-[#17171B] mt-0.5">{d.title}</p>
                </button>
              ))}
            </section>
          )}

          {(tab === 'all' || tab === 'groups') && matchedGroups.length > 0 && (
            <section className="rounded-2xl border border-[#E4E4EA] bg-white p-4 space-y-2.5">
              <h2 className="font-display text-sm font-bold text-[#17171B]">Study Groups</h2>
              {matchedGroups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => onNavigate('study-hub', 'groups')}
                  className="block w-full rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3 text-left hover:border-indigo-300"
                >
                  <p className="text-xs font-bold text-[#17171B]">{g.name}</p>
                  <p className="text-[11px] text-[#525260]">{g.description}</p>
                </button>
              ))}
            </section>
          )}

          {(tab === 'all' || tab === 'events') && matchedEvents.length > 0 && (
            <section className="rounded-2xl border border-[#E4E4EA] bg-white p-4 space-y-2.5">
              <h2 className="font-display text-sm font-bold text-[#17171B] flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-emerald-600" /> Campus Events
              </h2>
              {matchedEvents.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => onNavigate('discover', 'calendar')}
                  className="block w-full rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3 text-left hover:border-indigo-300"
                >
                  <p className="text-xs font-bold text-[#17171B]">{e.title}</p>
                  <p className="text-[11px] text-[#7E7E8F]">{e.date} • {e.time} • {e.venue}</p>
                </button>
              ))}
            </section>
          )}

          {(tab === 'all' || tab === 'projects') && matchedTeams.length > 0 && (
            <section className="rounded-2xl border border-[#E4E4EA] bg-white p-4 space-y-2.5">
              <h2 className="font-display text-sm font-bold text-[#17171B]">
                Team & Project Listings
              </h2>
              {matchedTeams.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onNavigate('discover', 'team')}
                  className="block w-full rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3 text-left hover:border-indigo-300"
                >
                  <p className="text-xs font-bold text-[#17171B]">{t.title}</p>
                  <p className="text-[11px] text-[#525260]">{t.description}</p>
                </button>
              ))}
            </section>
          )}
        </div>
      )}
    </div>
  );
};
