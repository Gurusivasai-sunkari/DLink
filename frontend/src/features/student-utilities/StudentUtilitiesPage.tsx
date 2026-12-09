import React, { useState } from 'react';
import {
  ArrowBigUp,
  Briefcase,
  Calendar,
  Compass,
  Feather,
  GraduationCap,
  Heart,
  Lightbulb,
  MapPin,
  PackageSearch,
  Plus,
  Search,
  Sparkles,
  Users,
  Wrench,
} from 'lucide-react';
import type {
  CampusEvent,
  CampusIdea,
  LostFoundItem,
  OpenMicEntry,
  SeniorQuestion,
  TeamListing,
  UserProfile,
} from '../../types';
import { SKILL_DIRECTORY } from '../../data/mockData';
import { AuthorIdentity, AnonymousModeToggle } from '../anonymous-system/IdentityBadge';
import { Modal } from '../../components/Modal';
import { cn } from '../../utils/cn';

type UtilityTab =
  | 'senior'
  | 'team'
  | 'lost-found'
  | 'ideas'
  | 'events'
  | 'open-mic'
  | 'skills';

const IDEA_STATUS_STYLE: Record<CampusIdea['status'], string> = {
  Submitted: 'bg-slate-100 text-slate-700 border-slate-200',
  'Under Review': 'bg-amber-50 text-amber-700 border-amber-200',
  'In Progress': 'bg-indigo-50 text-indigo-700 border-indigo-200',
  Implemented: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};

interface StudentUtilitiesPageProps {
  user: UserProfile;
  initialTab?: string;
  seniorQuestions: SeniorQuestion[];
  teams: TeamListing[];
  lostFound: LostFoundItem[];
  ideas: CampusIdea[];
  events: CampusEvent[];
  openMic: OpenMicEntry[];
  onAddSeniorQuestion: (q: SeniorQuestion) => void;
  onMarkHelpfulSenior: (qId: string, rId: string) => void;
  onAddTeam: (t: TeamListing) => void;
  onToggleTeamInterest: (teamId: string) => void;
  onAddLostFound: (item: LostFoundItem) => void;
  onToggleLostResolved: (itemId: string) => void;
  onAddIdea: (idea: CampusIdea) => void;
  onVoteIdea: (ideaId: string) => void;
  onToggleEventInterest: (eventId: string) => void;
  onAddOpenMic: (entry: OpenMicEntry) => void;
  onToggleOpenMicLike: (entryId: string) => void;
  onNotify: (msg: string) => void;
}

export const StudentUtilitiesPage: React.FC<StudentUtilitiesPageProps> = ({
  user,
  initialTab,
  seniorQuestions,
  teams,
  lostFound,
  ideas,
  events,
  openMic,
  onAddSeniorQuestion,
  onMarkHelpfulSenior,
  onAddTeam,
  onToggleTeamInterest,
  onAddLostFound,
  onToggleLostResolved,
  onAddIdea,
  onVoteIdea,
  onToggleEventInterest,
  onAddOpenMic,
  onToggleOpenMicLike,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<UtilityTab>(
    initialTab === 'team' ||
      initialTab === 'lost-found' ||
      initialTab === 'ideas' ||
      initialTab === 'events' ||
      initialTab === 'open-mic' ||
      initialTab === 'skills'
      ? initialTab
      : 'senior'
  );

  // Ask a Senior form state
  const [seniorTopic, setSeniorTopic] =
    useState<SeniorQuestion['topic']>('Career Paths');
  const [seniorQText, setSeniorQText] = useState('');
  const [seniorAnon, setSeniorAnon] = useState(true);

  // Find Your Team modal state
  const [teamModalOpen, setTeamModalOpen] = useState(false);
  const [teamTitle, setTeamTitle] = useState('');
  const [teamType, setTeamType] = useState<TeamListing['type']>('Hackathon');
  const [teamDesc, setTeamDesc] = useState('');
  const [teamSkills, setTeamSkills] = useState('');
  const [teamNeeded, setTeamNeeded] = useState(2);

  // Lost & Found filter + modal
  const [lfFilter, setLfFilter] = useState<'All' | 'Lost' | 'Found'>('All');
  const [lfSearch, setLfSearch] = useState('');
  const [lfModalOpen, setLfModalOpen] = useState(false);
  const [lfType, setLfType] = useState<'Lost' | 'Found'>('Lost');
  const [lfTitle, setLfTitle] = useState('');
  const [lfLoc, setLfLoc] = useState('');
  const [lfDesc, setLfDesc] = useState('');
  const [lfContact, setLfContact] = useState('');

  // Campus Ideas modal
  const [ideaModalOpen, setIdeaModalOpen] = useState(false);
  const [ideaTitle, setIdeaTitle] = useState('');
  const [ideaCategory, setIdeaCategory] =
    useState<CampusIdea['category']>('Campus Life');
  const [ideaDesc, setIdeaDesc] = useState('');
  const [ideaAnon, setIdeaAnon] = useState(user.defaultAnonymous);

  // Open Mic modal
  const [micModalOpen, setMicModalOpen] = useState(false);
  const [micKind, setMicKind] = useState<OpenMicEntry['kind']>('Poetry');
  const [micTitle, setMicTitle] = useState('');
  const [micContent, setMicContent] = useState('');
  const [micAnon, setMicAnon] = useState(user.defaultAnonymous);

  // Skill Connect search
  const [skillQuery, setSkillQuery] = useState('');

  const handleSeniorSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!seniorQText.trim()) return;
    onAddSeniorQuestion({
      id: `sq-${Date.now()}`,
      topic: seniorTopic,
      question: seniorQText.trim(),
      isAnonymous: seniorAnon,
      ...(seniorAnon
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
      timestamp: 'Just now',
      replies: [],
    });
    setSeniorQText('');
  };

  const handleTeamSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamTitle.trim() || !teamDesc.trim()) return;
    onAddTeam({
      id: `t-${Date.now()}`,
      title: teamTitle.trim(),
      type: teamType,
      description: teamDesc.trim(),
      requiredSkills: teamSkills
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      teamSize: teamNeeded + 1,
      membersNeeded: teamNeeded,
      postedBy: {
        id: user.id,
        name: user.displayName,
        handle: user.handle,
        avatarColor: user.avatarColor,
        initials: user.initials,
        department: user.department,
        year: user.year,
        verified: true,
      },
      timestamp: 'Just now',
    });
    setTeamTitle('');
    setTeamDesc('');
    setTeamSkills('');
    setTeamModalOpen(false);
  };

  const handleLfSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!lfTitle.trim() || !lfLoc.trim()) return;
    onAddLostFound({
      id: `lf-${Date.now()}`,
      type: lfType,
      title: lfTitle.trim(),
      location: lfLoc.trim(),
      date: 'Just now',
      description: lfDesc.trim() || 'No extra details provided.',
      contactHint: lfContact.trim() || 'Reach out via Campus Security Desk',
    });
    setLfTitle('');
    setLfLoc('');
    setLfDesc('');
    setLfContact('');
    setLfModalOpen(false);
  };

  const handleIdeaSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ideaTitle.trim() || !ideaDesc.trim()) return;
    onAddIdea({
      id: `idea-${Date.now()}`,
      title: ideaTitle.trim(),
      description: ideaDesc.trim(),
      category: ideaCategory,
      votes: 1,
      votedByMe: true,
      status: 'Submitted',
      isAnonymous: ideaAnon,
      ...(ideaAnon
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
      timestamp: 'Just now',
    });
    setIdeaTitle('');
    setIdeaDesc('');
    setIdeaModalOpen(false);
  };

  const handleMicSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!micTitle.trim() || !micContent.trim()) return;
    onAddOpenMic({
      id: `om-${Date.now()}`,
      kind: micKind,
      title: micTitle.trim(),
      content: micContent.trim(),
      isAnonymous: micAnon,
      ...(micAnon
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
      likes: 1,
      likedByMe: true,
      timestamp: 'Just now',
    });
    setMicTitle('');
    setMicContent('');
    setMicModalOpen(false);
  };

  const filteredLostFound = lostFound
    .filter((i) => (lfFilter === 'All' ? true : i.type === lfFilter))
    .filter((i) => {
      const q = lfSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        i.title.toLowerCase().includes(q) ||
        i.location.toLowerCase().includes(q) ||
        i.description.toLowerCase().includes(q)
      );
    });

  const filteredSkills = SKILL_DIRECTORY.filter((entry) => {
    const q = skillQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      entry.student.name.toLowerCase().includes(q) ||
      entry.primarySkill.toLowerCase().includes(q) ||
      entry.skills.some((s) => s.toLowerCase().includes(q))
    );
  });

  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 border border-emerald-200">
          <Briefcase className="h-3.5 w-3.5" /> Pillar 05 • Student Utilities
        </span>
        <h1 className="mt-1.5 font-display text-xl sm:text-2xl font-bold text-[#17171B]">
          Everyday Campus Tools, Teams & Opportunities
        </h1>
        <p className="text-xs sm:text-sm text-[#525260] mt-0.5">
          Get senior guidance, form hackathon teams, recover lost items, vote on campus ideas, and explore Open Mic.
        </p>

        <div className="mt-4 flex flex-wrap gap-1.5">
          {[
            { id: 'senior' as const, label: 'Ask a Senior', icon: GraduationCap },
            { id: 'team' as const, label: 'Find Your Team', icon: Users },
            { id: 'lost-found' as const, label: 'Lost & Found', icon: PackageSearch },
            { id: 'ideas' as const, label: 'Campus Ideas', icon: Lightbulb },
            { id: 'events' as const, label: 'College Events', icon: Calendar },
            { id: 'open-mic' as const, label: 'Open Mic', icon: Feather },
            { id: 'skills' as const, label: 'Skill Connect', icon: Wrench },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition',
                  activeTab === tab.id
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-[#E4E4EA] bg-[#F9F9FB] text-[#525260] hover:bg-white'
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* 1. ASK A SENIOR */}
      {activeTab === 'senior' && (
        <div className="space-y-4">
          <form
            onSubmit={handleSeniorSubmit}
            className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-[#17171B]">
                Ask a Senior for Honest Advice
              </h2>
              <select
                value={seniorTopic}
                onChange={(e) => setSeniorTopic(e.target.value as SeniorQuestion['topic'])}
                className="rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-1.5 text-xs font-medium focus:outline-none"
              >
                {['Academics', 'Subjects', 'College Life', 'Projects', 'Career Paths', 'Skills'].map(
                  (t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  )
                )}
              </select>
            </div>

            <AnonymousModeToggle
              isAnonymous={seniorAnon}
              onChange={setSeniorAnon}
              label="Ask as"
              compact
            />

            <textarea
              rows={3}
              value={seniorQText}
              onChange={(e) => setSeniorQText(e.target.value)}
              placeholder="Ask about internships, electives, projects, or navigating campus life..."
              className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] p-3 text-xs sm:text-sm focus:border-indigo-400 focus:bg-white focus:outline-none resize-none"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={!seniorQText.trim()}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
              >
                {seniorAnon ? 'Ask Anonymously' : 'Ask Seniors'}
              </button>
            </div>
          </form>

          <div className="space-y-3">
            {seniorQuestions.map((sq) => (
              <div
                key={sq.id}
                className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <AuthorIdentity
                    isAnonymous={sq.isAnonymous}
                    author={sq.isAnonymous ? undefined : sq.author}
                    timestamp={sq.timestamp}
                    compact
                  />
                  <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                    {sq.topic}
                  </span>
                </div>
                <p className="text-sm font-semibold text-[#17171B]">{sq.question}</p>

                {sq.replies.length === 0 ? (
                  <p className="text-xs text-[#7E7E8F] italic">
                    Waiting for a verified 3rd/4th-year senior reply...
                  </p>
                ) : (
                  <div className="space-y-2 border-t border-[#F0F0F5] pt-3">
                    {sq.replies.map((rep) => (
                      <div
                        key={rep.id}
                        className="rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-[11px] font-bold text-white">
                              {rep.initials}
                            </span>
                            <div>
                              <p className="text-xs font-bold text-[#17171B]">{rep.seniorName}</p>
                              <p className="text-[11px] text-[#7E7E8F]">{rep.seniorRole}</p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onMarkHelpfulSenior(sq.id, rep.id)}
                            className={cn(
                              'rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition',
                              rep.markedHelpful
                                ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                                : 'border-[#E4E4EA] bg-white text-[#525260]'
                            )}
                          >
                            Helpful ({rep.helpfulCount})
                          </button>
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-[#2F2F38]">
                          {rep.answer}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. FIND YOUR TEAM (PROJECT COLLABORATION HUB) */}
      {activeTab === 'team' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[#525260]">
              Collaborate on hackathons, research builds, startup ideas, and creative projects.
            </p>
            <button
              type="button"
              onClick={() => setTeamModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              <Plus className="h-3.5 w-3.5" /> Post Project / Team Need
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {teams.map((t) => (
              <div
                key={t.id}
                className="rounded-2xl border border-[#E4E4EA] bg-white p-5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                      {t.type}
                    </span>
                    <span className="text-xs font-semibold text-emerald-700">
                      {t.membersNeeded} {t.membersNeeded === 1 ? 'spot' : 'spots'} open (Team of {t.teamSize})
                    </span>
                  </div>
                  <h3 className="mt-2.5 font-display text-base font-bold text-[#17171B]">
                    {t.title}
                  </h3>
                  <p className="mt-1 text-xs text-[#525260] leading-relaxed">
                    {t.description}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {t.requiredSkills.map((sk) => (
                      <span
                        key={sk}
                        className="rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-[#525260]"
                      >
                        {sk}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-[#F0F0F5] pt-3">
                  <div className="text-[11px] text-[#7E7E8F]">
                    Posted by <span className="font-semibold text-[#17171B]">{t.postedBy.name}</span> • {t.timestamp}
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleTeamInterest(t.id)}
                    className={cn(
                      'rounded-xl px-3.5 py-1.5 text-xs font-semibold transition',
                      t.interested
                        ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
                        : 'bg-indigo-600 text-white hover:bg-indigo-700'
                    )}
                  >
                    {t.interested ? '✓ Interest Sent' : 'Join / Interested'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. LOST & FOUND */}
      {activeTab === 'lost-found' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 flex-1">
              <div className="relative flex-1 max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#7E7E8F]" />
                <input
                  type="search"
                  value={lfSearch}
                  onChange={(e) => setLfSearch(e.target.value)}
                  placeholder="Search item or building..."
                  className="w-full rounded-xl border border-[#E4E4EA] bg-white py-2 pl-9 pr-3 text-xs focus:border-indigo-400 focus:outline-none"
                />
              </div>
              <div className="flex rounded-xl border border-[#E4E4EA] bg-white p-1">
                {(['All', 'Lost', 'Found'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setLfFilter(f)}
                    className={cn(
                      'rounded-lg px-2.5 py-1 text-xs font-semibold transition',
                      lfFilter === f ? 'bg-indigo-600 text-white' : 'text-[#525260]'
                    )}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLfModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              <Plus className="h-3.5 w-3.5" /> Report Lost / Found
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {filteredLostFound.map((item) => (
              <div
                key={item.id}
                className={cn(
                  'rounded-2xl border bg-white p-4 flex flex-col justify-between',
                  item.resolved ? 'border-emerald-200 opacity-75' : 'border-[#E4E4EA]'
                )}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        'rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                        item.type === 'Lost'
                          ? 'bg-rose-50 text-rose-700'
                          : 'bg-emerald-50 text-emerald-700'
                      )}
                    >
                      {item.type}
                    </span>
                    <span className="text-[11px] text-[#7E7E8F]">{item.date}</span>
                  </div>
                  <h3 className="mt-2 font-display text-sm font-bold text-[#17171B]">
                    {item.title}
                  </h3>
                  <p className="mt-1 text-xs font-medium text-indigo-700 flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5" /> {item.location}
                  </p>
                  <p className="mt-1.5 text-xs text-[#525260]">{item.description}</p>
                  <p className="mt-2 rounded-lg bg-[#F9F9FB] border border-[#EFEFF4] px-2.5 py-1.5 text-[11px] text-[#17171B]">
                    <span className="font-semibold">Claim / Contact:</span> {item.contactHint}
                  </p>
                </div>

                <div className="mt-3 flex gap-2 border-t border-[#F0F0F5] pt-3">
                  <button
                    type="button"
                    onClick={() =>
                      onNotify(`Contact prompt opened for "${item.title}": ${item.contactHint}`)
                    }
                    className="flex-1 rounded-xl bg-indigo-50 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                  >
                    Contact / Claim
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleLostResolved(item.id)}
                    className="rounded-xl border border-[#E4E4EA] px-3 py-1.5 text-xs font-semibold text-[#525260] hover:bg-slate-50"
                  >
                    {item.resolved ? 'Resolved ✓' : 'Mark Resolved'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. CAMPUS IDEAS BOX & CAMPUS VOICE */}
      {activeTab === 'ideas' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-[#17171B]">
                Campus Ideas Box & Campus Voice
              </h2>
              <p className="text-xs text-[#525260]">
                Vote on student-led campus improvements and track implementation status.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIdeaModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              <Sparkles className="h-3.5 w-3.5" /> Submit Campus Idea
            </button>
          </div>

          <div className="space-y-3">
            {[...ideas]
              .sort((a, b) => b.votes - a.votes)
              .map((idea) => (
                <div
                  key={idea.id}
                  className="rounded-2xl border border-[#E4E4EA] bg-white p-4 sm:p-5 flex gap-3.5 items-start"
                >
                  <button
                    type="button"
                    onClick={() => onVoteIdea(idea.id)}
                    className={cn(
                      'flex flex-col items-center justify-center rounded-xl border px-3 py-2 min-w-[54px] transition',
                      idea.votedByMe
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-[#E4E4EA] bg-[#F9F9FB] text-[#17171B] hover:border-indigo-300'
                    )}
                  >
                    <ArrowBigUp className="h-4 w-4" />
                    <span className="font-mono text-xs font-bold">{idea.votes}</span>
                  </button>

                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-[#525260]">
                        {idea.category}
                      </span>
                      <span
                        className={cn(
                          'rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
                          IDEA_STATUS_STYLE[idea.status]
                        )}
                      >
                        {idea.status}
                      </span>
                    </div>
                    <h3 className="mt-2 font-display text-sm sm:text-base font-bold text-[#17171B]">
                      {idea.title}
                    </h3>
                    <p className="mt-1 text-xs text-[#525260] leading-relaxed">
                      {idea.description}
                    </p>
                    <p className="mt-2 text-[11px] text-[#7E7E8F]">
                      Suggested by{' '}
                      {idea.isAnonymous || !idea.author ? 'Anonymous Student' : idea.author.name} •{' '}
                      {idea.timestamp}
                    </p>
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* 5. COLLEGE EVENTS */}
      {activeTab === 'events' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {events.map((ev) => (
            <div
              key={ev.id}
              className="rounded-2xl border border-[#E4E4EA] bg-white p-5 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                    {ev.category}
                  </span>
                  <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-700">
                    {ev.date}
                  </span>
                </div>
                <h3 className="mt-2.5 font-display text-base font-bold text-[#17171B]">
                  {ev.title}
                </h3>
                <p className="mt-1 text-xs font-medium text-[#525260]">
                  {ev.time} • {ev.venue}
                </p>
                <p className="mt-2 text-xs text-[#525260] leading-relaxed">
                  {ev.description}
                </p>
                <p className="mt-2 text-[11px] text-[#7E7E8F]">
                  Hosted by {ev.organizer}
                </p>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-[#F0F0F5] pt-3">
                <span className="text-xs font-medium text-[#525260]">
                  {ev.interestedCount} students interested
                </span>
                <button
                  type="button"
                  onClick={() => onToggleEventInterest(ev.id)}
                  className={cn(
                    'rounded-xl px-3.5 py-1.5 text-xs font-semibold transition',
                    ev.interested
                      ? 'border border-indigo-200 bg-indigo-50 text-indigo-700'
                      : 'bg-indigo-600 text-white hover:bg-indigo-700'
                  )}
                >
                  {ev.interested ? '✓ Interested' : 'Interested'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 6. OPEN MIC */}
      {activeTab === 'open-mic' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-[#17171B]">
                Campus Open Mic Showcase
              </h2>
              <p className="text-xs text-[#525260]">
                Poetry, stories, photography, and creative expression—publicly or anonymously.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setMicModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              <Feather className="h-3.5 w-3.5" /> Share Creative Piece
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {openMic.map((entry) => (
              <article
                key={entry.id}
                className="rounded-2xl border border-[#E4E4EA] bg-white p-5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <AuthorIdentity
                      isAnonymous={entry.isAnonymous}
                      author={entry.isAnonymous ? undefined : entry.author}
                      timestamp={entry.timestamp}
                      compact
                    />
                    <span className="rounded-full bg-violet-50 px-2.5 py-0.5 text-[11px] font-semibold text-violet-700">
                      {entry.kind}
                    </span>
                  </div>
                  <h3 className="mt-3 font-display text-base font-bold text-[#17171B]">
                    {entry.title}
                  </h3>
                  <p className="mt-2 whitespace-pre-line text-xs sm:text-sm leading-relaxed text-[#2F2F38] italic">
                    {entry.content}
                  </p>
                  {entry.imageUrl && (
                    <img
                      src={entry.imageUrl}
                      alt={entry.title}
                      className="mt-3 h-48 w-full rounded-xl object-cover border border-[#E4E4EA]"
                    />
                  )}
                </div>

                <div className="mt-4 flex justify-end border-t border-[#F0F0F5] pt-3">
                  <button
                    type="button"
                    onClick={() => onToggleOpenMicLike(entry.id)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition',
                      entry.likedByMe
                        ? 'bg-rose-50 text-rose-600'
                        : 'text-[#525260] hover:bg-slate-100'
                    )}
                  >
                    <Heart className={cn('h-3.5 w-3.5', entry.likedByMe && 'fill-rose-500')} />
                    {entry.likes} Appreciate
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {/* 7. SKILL CONNECT */}
      {activeTab === 'skills' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-[#17171B] flex items-center gap-2">
                <Compass className="h-4 w-4 text-indigo-600" />
                Skill Connect Directory
              </h2>
              <p className="text-xs text-[#525260]">
                Discover verified students across design, coding, editing, photography, and speaking.
              </p>
            </div>
            <input
              type="search"
              value={skillQuery}
              onChange={(e) => setSkillQuery(e.target.value)}
              placeholder="Filter by skill (e.g. Figma, Python)..."
              className="rounded-xl border border-[#E4E4EA] bg-white px-3.5 py-2 text-xs focus:border-indigo-400 focus:outline-none sm:w-64"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredSkills.map((item) => (
              <div
                key={item.id}
                className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-3"
              >
                <AuthorIdentity
                  isAnonymous={false}
                  author={item.student}
                  timestamp={item.primarySkill}
                />
                <div className="flex flex-wrap gap-1.5">
                  {item.skills.map((s) => (
                    <span
                      key={s}
                      className="rounded-lg bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700"
                    >
                      {s}
                    </span>
                  ))}
                </div>
                <div className="flex items-center justify-between border-t border-[#F0F0F5] pt-3">
                  <span className="text-[11px] text-[#7E7E8F]">{item.availability}</span>
                  <button
                    type="button"
                    onClick={() =>
                      onNotify(`Collaboration request sent to ${item.student.name}!`)
                    }
                    className="rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    Connect
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Team Modal */}
      <Modal
        open={teamModalOpen}
        onClose={() => setTeamModalOpen(false)}
        title="Find Your Team"
        subtitle="Recruit teammates for a hackathon, project, or startup idea."
      >
        <form onSubmit={handleTeamSubmit} className="space-y-3">
          <input
            type="text"
            value={teamTitle}
            onChange={(e) => setTeamTitle(e.target.value)}
            placeholder="Project / Hackathon Title"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none"
            required
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              value={teamType}
              onChange={(e) => setTeamType(e.target.value as TeamListing['type'])}
              className="rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-2 text-xs"
            >
              {['Hackathon', 'Project', 'Competition', 'Startup Idea', 'Creative'].map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              max={8}
              value={teamNeeded}
              onChange={(e) => setTeamNeeded(Number(e.target.value))}
              placeholder="Members needed"
              className="rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-2 text-xs"
            />
          </div>
          <input
            type="text"
            value={teamSkills}
            onChange={(e) => setTeamSkills(e.target.value)}
            placeholder="Required skills (comma separated, e.g. React, Figma)"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs"
          />
          <textarea
            rows={3}
            value={teamDesc}
            onChange={(e) => setTeamDesc(e.target.value)}
            placeholder="Describe what you're building..."
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs resize-none"
            required
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setTeamModalOpen(false)}
              className="rounded-xl border border-[#E4E4EA] px-4 py-2 text-xs font-semibold text-[#525260]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
            >
              Publish Listing
            </button>
          </div>
        </form>
      </Modal>

      {/* Lost & Found Modal */}
      <Modal
        open={lfModalOpen}
        onClose={() => setLfModalOpen(false)}
        title="Report Lost or Found Item"
      >
        <form onSubmit={handleLfSubmit} className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {(['Lost', 'Found'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setLfType(t)}
                className={cn(
                  'rounded-xl border py-2 text-xs font-semibold',
                  lfType === t
                    ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                    : 'border-[#E4E4EA] text-[#525260]'
                )}
              >
                {t} Item
              </button>
            ))}
          </div>
          <input
            type="text"
            value={lfTitle}
            onChange={(e) => setLfTitle(e.target.value)}
            placeholder="Item name (e.g. Silver Casio Watch)"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs"
            required
          />
          <input
            type="text"
            value={lfLoc}
            onChange={(e) => setLfLoc(e.target.value)}
            placeholder="Where on campus?"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs"
            required
          />
          <textarea
            rows={2}
            value={lfDesc}
            onChange={(e) => setLfDesc(e.target.value)}
            placeholder="Helpful identifying details..."
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs resize-none"
          />
          <input
            type="text"
            value={lfContact}
            onChange={(e) => setLfContact(e.target.value)}
            placeholder="How to reach or claim (e.g. LHC Security Desk)"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setLfModalOpen(false)}
              className="rounded-xl border border-[#E4E4EA] px-4 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
            >
              Submit Report
            </button>
          </div>
        </form>
      </Modal>

      {/* Campus Idea Modal */}
      <Modal
        open={ideaModalOpen}
        onClose={() => setIdeaModalOpen(false)}
        title="Submit a Campus Idea"
      >
        <form onSubmit={handleIdeaSubmit} className="space-y-3">
          <AnonymousModeToggle
            isAnonymous={ideaAnon}
            onChange={setIdeaAnon}
            label="Submit as"
          />
          <select
            value={ideaCategory}
            onChange={(e) => setIdeaCategory(e.target.value as CampusIdea['category'])}
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-2 text-xs"
          >
            {['Campus Life', 'Academics', 'Food & Hostels', 'Tech & Wi-Fi', 'Sustainability'].map(
              (c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              )
            )}
          </select>
          <input
            type="text"
            value={ideaTitle}
            onChange={(e) => setIdeaTitle(e.target.value)}
            placeholder="Idea title..."
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs"
            required
          />
          <textarea
            rows={3}
            value={ideaDesc}
            onChange={(e) => setIdeaDesc(e.target.value)}
            placeholder="Why would this improve campus life?"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs resize-none"
            required
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setIdeaModalOpen(false)}
              className="rounded-xl border border-[#E4E4EA] px-4 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
            >
              Submit Idea
            </button>
          </div>
        </form>
      </Modal>

      {/* Open Mic Modal */}
      <Modal
        open={micModalOpen}
        onClose={() => setMicModalOpen(false)}
        title="Share on Open Mic"
      >
        <form onSubmit={handleMicSubmit} className="space-y-3">
          <AnonymousModeToggle
            isAnonymous={micAnon}
            onChange={setMicAnon}
            label="Share as"
          />
          <select
            value={micKind}
            onChange={(e) => setMicKind(e.target.value as OpenMicEntry['kind'])}
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-2 text-xs"
          >
            {['Poetry', 'Story', 'Photography', 'Artwork', 'Creative Writing'].map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={micTitle}
            onChange={(e) => setMicTitle(e.target.value)}
            placeholder="Title of your piece..."
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs"
            required
          />
          <textarea
            rows={4}
            value={micContent}
            onChange={(e) => setMicContent(e.target.value)}
            placeholder="Write your poem, story, or creative note..."
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs resize-none"
            required
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setMicModalOpen(false)}
              className="rounded-xl border border-[#E4E4EA] px-4 py-2 text-xs font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
            >
              Publish Piece
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
