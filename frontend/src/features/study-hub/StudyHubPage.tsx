import React, { useState } from 'react';
import {
  ArrowBigUp,
  BookOpen,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  GraduationCap,
  HelpCircle,
  Layers,
  Plus,
  Repeat,
  Users,
} from 'lucide-react';
import type {
  StudyCategory,
  StudyDoubt,
  StudyGroup,
  StudyNote,
  UserProfile,
} from '../../types';
import { CAMPUS_EXCHANGE_ITEMS, SUBJECT_COMMUNITIES } from '../../data/mockData';
import { AuthorIdentity, AnonymousModeToggle } from '../anonymous-system/IdentityBadge';
import { Modal } from '../../components/Modal';
import { cn } from '../../utils/cn';

type StudyTab = 'doubts' | 'notes' | 'groups' | 'resources' | 'exam-prep';

const STUDY_CATEGORIES: Array<'All' | StudyCategory> = [
  'All',
  'Programming',
  'Mathematics',
  'Engineering',
  'Theory',
  'Labs',
  'Assignments',
  'Exam Preparation',
];

interface StudyHubPageProps {
  user: UserProfile;
  initialTab?: string;
  doubts: StudyDoubt[];
  notes: StudyNote[];
  studyGroups: StudyGroup[];
  onAddDoubt: (doubt: StudyDoubt) => void;
  onAddDoubtAnswer: (doubtId: string, content: string, isAnonymous: boolean) => void;
  onUpvoteAnswer: (doubtId: string, answerId: string) => void;
  onToggleDoubtSolved: (doubtId: string) => void;
  onToggleSaveNote: (noteId: string) => void;
  onDownloadNote: (noteId: string) => void;
  onAddNote: (note: StudyNote) => void;
  onToggleJoinGroup: (groupId: string) => void;
  onAddStudyGroup: (group: StudyGroup) => void;
  onNotify: (msg: string) => void;
}

export const StudyHubPage: React.FC<StudyHubPageProps> = ({
  user,
  initialTab,
  doubts,
  notes,
  studyGroups,
  onAddDoubt,
  onAddDoubtAnswer,
  onUpvoteAnswer,
  onToggleDoubtSolved,
  onToggleSaveNote,
  onDownloadNote,
  onAddNote,
  onToggleJoinGroup,
  onAddStudyGroup,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<StudyTab>(
    initialTab === 'notes' ||
      initialTab === 'groups' ||
      initialTab === 'resources' ||
      initialTab === 'exam-prep'
      ? initialTab
      : 'doubts'
  );
  const [doubtCat, setDoubtCat] = useState<'All' | StudyCategory>('All');
  const [noteSubject, setNoteSubject] = useState('All');
  const [expandedDoubtId, setExpandedDoubtId] = useState<string | null>(doubts[0]?.id ?? null);
  const [answerInputs, setAnswerInputs] = useState<Record<string, string>>({});
  const [answerAnon, setAnswerAnon] = useState(user.defaultAnonymous);

  // Modals
  const [askModalOpen, setAskModalOpen] = useState(false);
  const [doubtTitle, setDoubtTitle] = useState('');
  const [doubtSubject, setDoubtSubject] = useState('Data Structures');
  const [doubtCategory, setDoubtCategory] = useState<StudyCategory>('Programming');
  const [doubtDetails, setDoubtDetails] = useState('');
  const [doubtAnon, setDoubtAnon] = useState(true);

  const [previewNote, setPreviewNote] = useState<StudyNote | null>(null);
  const [shareNoteOpen, setShareNoteOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteSubjInput, setNoteSubjInput] = useState('Data Structures');
  const [noteDesc, setNoteDesc] = useState('');

  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupSubject, setGroupSubject] = useState('DBMS');
  const [groupDesc, setGroupDesc] = useState('');
  const [groupGoal, setGroupGoal] = useState('');

  const [joinedSubjects, setJoinedSubjects] = useState<string[]>(['Data Structures', 'DBMS']);

  const filteredDoubts = doubts.filter((d) =>
    doubtCat === 'All' ? true : d.category === doubtCat
  );

  const noteSubjects = ['All', ...Array.from(new Set(notes.map((n) => n.subject)))];
  const filteredNotes = notes.filter((n) =>
    noteSubject === 'All' ? true : n.subject === noteSubject
  );

  const handleAskSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!doubtTitle.trim() || !doubtDetails.trim()) return;
    const newDoubt: StudyDoubt = {
      id: `d-${Date.now()}`,
      subject: doubtSubject,
      category: doubtCategory,
      title: doubtTitle.trim(),
      details: doubtDetails.trim(),
      isAnonymous: doubtAnon,
      ...(doubtAnon
        ? {}
        : {
            author: {
              id: user.id,
              name: user.name,
              handle: user.handle,
              avatarColor: user.avatarColor,
              initials: user.initials,
              department: user.department,
              year: user.year,
              verified: true,
            },
          }),
      timestamp: 'Just now',
      solved: false,
      answers: [],
    };
    onAddDoubt(newDoubt);
    setExpandedDoubtId(newDoubt.id);
    setDoubtTitle('');
    setDoubtDetails('');
    setAskModalOpen(false);
  };

  const handleShareNoteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() || !noteDesc.trim()) return;
    onAddNote({
      id: `n-${Date.now()}`,
      title: noteTitle.trim(),
      subject: noteSubjInput,
      description: noteDesc.trim(),
      authorName: user.name,
      fileType: 'PDF',
      pages: 12,
      downloads: 1,
      timestamp: 'Just now',
      previewText: `${noteTitle.trim()}\n\n${noteDesc.trim()}\n\nUploaded to DLink Study Hub.`,
    });
    setNoteTitle('');
    setNoteDesc('');
    setShareNoteOpen(false);
  };

  const handleCreateGroupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupName.trim() || !groupDesc.trim()) return;
    onAddStudyGroup({
      id: `sg-${Date.now()}`,
      name: groupName.trim(),
      subject: groupSubject,
      description: groupDesc.trim(),
      goal: groupGoal.trim() || 'Weekly collaborative revision',
      memberCount: 1,
      maxMembers: 20,
      schedule: 'Flexible • Campus Library',
      joined: true,
    });
    setGroupName('');
    setGroupDesc('');
    setGroupGoal('');
    setCreateGroupOpen(false);
  };

  return (
    <div className="space-y-5">
      {/* Focused Academic Header */}
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700 border border-sky-200">
              <GraduationCap className="h-3.5 w-3.5" /> Pillar 03 • Study Hub
            </span>
            <h1 className="mt-1.5 font-display text-xl sm:text-2xl font-bold text-[#17171B]">
              Peer Academic Collaboration & Resources
            </h1>
            <p className="text-xs sm:text-sm text-[#525260] mt-0.5">
              Ask doubts without judgment (even anonymously), share verified notes, and study together.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setAskModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 transition"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              Ask a Doubt
            </button>
            <button
              type="button"
              onClick={() => setShareNoteOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs font-semibold text-[#17171B] hover:bg-slate-100 transition"
            >
              <Plus className="h-3.5 w-3.5" />
              Share Notes
            </button>
          </div>
        </div>

        {/* Required Study Hub Navigation Tabs */}
        <div className="mt-4 flex gap-1.5 overflow-x-auto pb-1">
          {[
            { id: 'doubts' as const, label: 'Doubts', icon: HelpCircle },
            { id: 'notes' as const, label: 'Notes', icon: FileText },
            { id: 'groups' as const, label: 'Study Groups', icon: Users },
            { id: 'resources' as const, label: 'Resources', icon: Layers },
            { id: 'exam-prep' as const, label: 'Exam Prep', icon: BookOpen },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition',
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

      {/* TAB 1: DOUBT CORNER */}
      {activeTab === 'doubts' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {STUDY_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setDoubtCat(cat)}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium transition',
                  doubtCat === cat
                    ? 'border-sky-600 bg-sky-600 text-white'
                    : 'border-[#E4E4EA] bg-white text-[#525260] hover:border-sky-300'
                )}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="space-y-3">
            {filteredDoubts.map((doubt) => {
              const expanded = expandedDoubtId === doubt.id;
              return (
                <article
                  key={doubt.id}
                  className="rounded-2xl border border-[#E4E4EA] bg-white p-4 sm:p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <AuthorIdentity
                      isAnonymous={doubt.isAnonymous}
                      author={doubt.isAnonymous ? undefined : doubt.author}
                      timestamp={doubt.timestamp}
                      compact
                    />
                    <div className="flex items-center gap-1.5">
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-[#525260]">
                        {doubt.subject} • {doubt.category}
                      </span>
                      <button
                        type="button"
                        onClick={() => onToggleDoubtSolved(doubt.id)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border transition',
                          doubt.solved
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-emerald-50'
                        )}
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        {doubt.solved ? 'Solved' : 'Mark Solved'}
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setExpandedDoubtId(expanded ? null : doubt.id)}
                    className="mt-3 text-left w-full"
                  >
                    <h3 className="font-display text-base font-bold text-[#17171B] hover:text-indigo-600 transition">
                      {doubt.title}
                    </h3>
                    <p className="mt-1 text-xs sm:text-sm text-[#525260] leading-relaxed">
                      {doubt.details}
                    </p>
                  </button>

                  <div className="mt-3 flex items-center justify-between border-t border-[#F0F0F5] pt-2.5 text-xs">
                    <span className="text-[#7E7E8F] font-medium">
                      {doubt.answers.length} peer {doubt.answers.length === 1 ? 'answer' : 'answers'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setExpandedDoubtId(expanded ? null : doubt.id)}
                      className="font-semibold text-indigo-600 hover:underline"
                    >
                      {expanded ? 'Hide Answers' : 'View / Answer'}
                    </button>
                  </div>

                  {expanded && (
                    <div className="mt-3 space-y-3 border-t border-[#F0F0F5] pt-3 animate-fade-up">
                      {doubt.answers.map((ans) => (
                        <div
                          key={ans.id}
                          className={cn(
                            'rounded-xl border p-3.5',
                            ans.isAccepted
                              ? 'border-emerald-200 bg-emerald-50/40'
                              : 'border-[#EFEFF4] bg-[#F9F9FB]'
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <AuthorIdentity
                              isAnonymous={ans.isAnonymous}
                              author={ans.isAnonymous ? undefined : ans.author}
                              timestamp={ans.timestamp}
                              compact
                            />
                            <button
                              type="button"
                              onClick={() => onUpvoteAnswer(doubt.id, ans.id)}
                              className={cn(
                                'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition',
                                ans.upvotedByMe
                                  ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                                  : 'border-[#E4E4EA] bg-white text-[#525260] hover:border-indigo-300'
                              )}
                            >
                              <ArrowBigUp className="h-4 w-4" />
                              {ans.upvotes}
                            </button>
                          </div>
                          <p className="mt-2 text-xs sm:text-sm text-[#2F2F38] leading-relaxed">
                            {ans.content}
                          </p>
                        </div>
                      ))}

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const val = (answerInputs[doubt.id] ?? '').trim();
                          if (!val) return;
                          onAddDoubtAnswer(doubt.id, val, answerAnon);
                          setAnswerInputs((prev) => ({ ...prev, [doubt.id]: '' }));
                        }}
                        className="space-y-2 pt-1"
                      >
                        <AnonymousModeToggle
                          isAnonymous={answerAnon}
                          onChange={setAnswerAnon}
                          label="Answer as"
                          compact
                        />
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={answerInputs[doubt.id] ?? ''}
                            onChange={(e) =>
                              setAnswerInputs((prev) => ({
                                ...prev,
                                [doubt.id]: e.target.value,
                              }))
                            }
                            placeholder="Write a helpful explanation..."
                            className="flex-1 rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                          >
                            Post Answer
                          </button>
                        </div>
                      </form>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: NOTES SHARING */}
      {activeTab === 'notes' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {noteSubjects.map((sub) => (
                <button
                  key={sub}
                  type="button"
                  onClick={() => setNoteSubject(sub)}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs font-medium transition',
                    noteSubject === sub
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-[#E4E4EA] bg-white text-[#525260]'
                  )}
                >
                  {sub}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShareNoteOpen(true)}
              className="rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              + Upload Note
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {filteredNotes.map((note) => (
              <div
                key={note.id}
                className="rounded-2xl border border-[#E4E4EA] bg-white p-4 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-lg bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                      {note.subject}
                    </span>
                    <span className="font-mono text-[11px] text-[#7E7E8F]">
                      {note.fileType} • {note.pages}p
                    </span>
                  </div>
                  <h3 className="mt-2.5 font-display text-sm font-bold text-[#17171B]">
                    {note.title}
                  </h3>
                  <p className="mt-1 text-xs text-[#525260] leading-relaxed">
                    {note.description}
                  </p>
                  <p className="mt-2 text-[11px] text-[#7E7E8F]">
                    Shared by {note.authorName} • {note.timestamp} • {note.downloads} downloads
                  </p>
                </div>

                <div className="mt-4 flex items-center gap-2 border-t border-[#F0F0F5] pt-3">
                  <button
                    type="button"
                    onClick={() => setPreviewNote(note)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#E4E4EA] py-1.5 text-xs font-semibold text-[#17171B] hover:bg-slate-50"
                  >
                    <Eye className="h-3.5 w-3.5" /> Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleSaveNote(note.id)}
                    className={cn(
                      'rounded-xl border px-3 py-1.5 text-xs font-semibold transition',
                      note.saved
                        ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                        : 'border-[#E4E4EA] text-[#525260] hover:bg-slate-50'
                    )}
                  >
                    {note.saved ? 'Saved' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDownloadNote(note.id)}
                    className="inline-flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    <Download className="h-3.5 w-3.5" /> Get
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: STUDY GROUPS */}
      {activeTab === 'groups' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-[#525260]">
              Join focused peer study circles or start a new one for your course.
            </p>
            <button
              type="button"
              onClick={() => setCreateGroupOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              <Plus className="h-3.5 w-3.5" /> Create Study Group
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {studyGroups.map((grp) => (
              <div
                key={grp.id}
                className="rounded-2xl border border-[#E4E4EA] bg-white p-5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-lg bg-sky-50 px-2.5 py-0.5 text-[11px] font-semibold text-sky-700">
                      {grp.subject}
                    </span>
                    <span className="text-xs font-medium text-[#7E7E8F]">
                      {grp.memberCount}/{grp.maxMembers} members
                    </span>
                  </div>
                  <h3 className="mt-2.5 font-display text-base font-bold text-[#17171B]">
                    {grp.name}
                  </h3>
                  <p className="mt-1 text-xs text-[#525260] leading-relaxed">
                    {grp.description}
                  </p>
                  <div className="mt-3 rounded-xl bg-[#F9F9FB] border border-[#EFEFF4] p-2.5 text-xs">
                    <p className="font-semibold text-[#17171B]">Goal: {grp.goal}</p>
                    <p className="text-[#7E7E8F] mt-0.5">Schedule: {grp.schedule}</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onToggleJoinGroup(grp.id)}
                  className={cn(
                    'mt-4 w-full rounded-xl py-2 text-xs font-semibold transition',
                    grp.joined
                      ? 'border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                      : 'bg-indigo-600 text-white hover:bg-indigo-700'
                  )}
                >
                  {grp.joined ? 'Joined Group (Click to Leave)' : 'Join Study Group'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: RESOURCES (SUBJECT COMMUNITIES + CAMPUS EXCHANGE) */}
      {activeTab === 'resources' && (
        <div className="space-y-6">
          <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-3">
            <h2 className="font-display text-base font-bold text-[#17171B]">
              Subject Communities
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {SUBJECT_COMMUNITIES.map((sub) => {
                const joined = joinedSubjects.includes(sub.name);
                return (
                  <div
                    key={sub.name}
                    className="rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] p-3.5 flex flex-col justify-between"
                  >
                    <div>
                      <span
                        className={cn(
                          'inline-block rounded-lg border px-2 py-0.5 text-[11px] font-semibold',
                          sub.color
                        )}
                      >
                        {sub.name}
                      </span>
                      <p className="mt-2 text-xs text-[#525260]">
                        {sub.members} students • {sub.activeDoubts} open doubts
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setJoinedSubjects((prev) =>
                          prev.includes(sub.name)
                            ? prev.filter((s) => s !== sub.name)
                            : [...prev, sub.name]
                        );
                        onNotify(
                          joined
                            ? `Left ${sub.name} community`
                            : `Joined ${sub.name} community!`
                        );
                      }}
                      className={cn(
                        'mt-3 rounded-lg py-1.5 text-xs font-semibold transition',
                        joined
                          ? 'bg-indigo-100 text-indigo-800'
                          : 'bg-white border border-[#E4E4EA] text-[#17171B] hover:border-indigo-300'
                      )}
                    >
                      {joined ? '✓ Member' : 'Join Subject'}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-[#17171B] flex items-center gap-2">
                  <Repeat className="h-4 w-4 text-emerald-600" />
                  Campus Exchange (Books & Study Gear)
                </h2>
                <p className="text-xs text-[#7E7E8F]">
                  Peer-to-peer book lending, lab kits, and study materials swap.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {CAMPUS_EXCHANGE_ITEMS.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3.5 flex flex-col justify-between"
                >
                  <div>
                    <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                      {item.type}
                    </span>
                    <h3 className="mt-2 text-xs font-bold text-[#17171B]">{item.title}</h3>
                    <p className="mt-1 text-[11px] text-[#525260]">{item.note}</p>
                    <p className="mt-2 text-[11px] text-[#7E7E8F]">
                      By {item.owner} • {item.condition}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNotify(`Interest sent to ${item.owner} for "${item.title}"!`)}
                    className="mt-3 rounded-lg bg-white border border-[#E4E4EA] py-1.5 text-xs font-semibold text-indigo-700 hover:border-indigo-300"
                  >
                    Request Exchange
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 5: EXAM PREP, ASSIGNMENT & LAB HELP */}
      {activeTab === 'exam-prep' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-3">
            <h2 className="font-display text-base font-bold text-[#17171B]">
              High-Yield Exam Prep Checklists
            </h2>
            {[
              {
                course: 'Data Structures & Algorithms',
                topics: 'DP Memoization vs Tabulation, Dijkstra edge cases, Amortized DSU',
                strategy: 'Solve 3 past midsem trace questions with dry-run tables.',
              },
              {
                course: 'Database Management Systems',
                topics: 'BCNF decomposition, Conflict serializability graphs, B+ Tree splits',
                strategy: 'Practice SQL nested EXISTS queries on paper without IDE autocomplete.',
              },
              {
                course: 'Computer Networks',
                topics: 'TCP congestion window (AIMD), Subnetting VLSM, ARP/DNS flow',
                strategy: 'Revisit Wireshark Lab 3 & 4 packet sequence diagrams.',
              },
            ].map((item) => (
              <div
                key={item.course}
                className="rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3.5"
              >
                <p className="text-xs font-bold text-indigo-700">{item.course}</p>
                <p className="mt-1 text-xs font-medium text-[#17171B]">
                  Key Focus: {item.topics}
                </p>
                <p className="mt-1 text-[11px] text-[#525260]">Tip: {item.strategy}</p>
              </div>
            ))}
          </section>

          <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-3">
            <h2 className="font-display text-base font-bold text-[#17171B]">
              Assignment & Lab Help Desk
            </h2>
            <p className="text-xs text-[#525260]">
              Discuss concepts, debugging strategies, and lab setup issues collaboratively (no copy-paste solutions).
            </p>
            <div className="space-y-2.5">
              {doubts
                .filter((d) => d.category === 'Labs' || d.category === 'Assignments' || d.category === 'Programming')
                .map((d) => (
                  <div
                    key={d.id}
                    className="rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3"
                  >
                    <span className="text-[10px] font-bold uppercase text-sky-700">
                      {d.subject} • {d.category}
                    </span>
                    <p className="mt-1 text-xs font-semibold text-[#17171B]">{d.title}</p>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('doubts');
                        setExpandedDoubtId(d.id);
                      }}
                      className="mt-1.5 text-[11px] font-semibold text-indigo-600 hover:underline"
                    >
                      Open thread ({d.answers.length} answers) →
                    </button>
                  </div>
                ))}
            </div>
          </section>
        </div>
      )}

      {/* Ask Doubt Modal */}
      <Modal
        open={askModalOpen}
        onClose={() => setAskModalOpen(false)}
        title="Ask a Study Doubt"
        subtitle="Get clear explanations from peers and seniors."
      >
        <form onSubmit={handleAskSubmit} className="space-y-3">
          <AnonymousModeToggle
            isAnonymous={doubtAnon}
            onChange={setDoubtAnon}
            label="Ask as"
          />
          <div className="grid grid-cols-2 gap-2.5">
            <input
              type="text"
              value={doubtSubject}
              onChange={(e) => setDoubtSubject(e.target.value)}
              placeholder="Subject (e.g. DBMS)"
              className="rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-2 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none"
              required
            />
            <select
              value={doubtCategory}
              onChange={(e) => setDoubtCategory(e.target.value as StudyCategory)}
              className="rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-2 text-xs focus:border-indigo-400 focus:outline-none"
            >
              {STUDY_CATEGORIES.filter((c) => c !== 'All').map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <input
            type="text"
            value={doubtTitle}
            onChange={(e) => setDoubtTitle(e.target.value)}
            placeholder="Summarize your question in one line..."
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-sm focus:border-indigo-400 focus:bg-white focus:outline-none"
            required
          />
          <textarea
            rows={4}
            value={doubtDetails}
            onChange={(e) => setDoubtDetails(e.target.value)}
            placeholder="Add context, what you tried, or where you got stuck..."
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none resize-none"
            required
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAskModalOpen(false)}
              className="rounded-xl border border-[#E4E4EA] px-4 py-2 text-xs font-semibold text-[#525260]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Post Doubt
            </button>
          </div>
        </form>
      </Modal>

      {/* Preview Note Modal */}
      <Modal
        open={Boolean(previewNote)}
        onClose={() => setPreviewNote(null)}
        title={previewNote?.title ?? 'Note Preview'}
        subtitle={
          previewNote
            ? `${previewNote.subject} • ${previewNote.pages} pages • By ${previewNote.authorName}`
            : ''
        }
      >
        {previewNote && (
          <div className="space-y-4">
            <pre className="whitespace-pre-wrap rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] p-4 font-mono text-xs text-[#17171B] leading-relaxed">
              {previewNote.previewText}
            </pre>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => onToggleSaveNote(previewNote.id)}
                className="rounded-xl border border-[#E4E4EA] px-4 py-2 text-xs font-semibold text-[#525260]"
              >
                {previewNote.saved ? 'Saved' : 'Save Note'}
              </button>
              <button
                type="button"
                onClick={() => {
                  onDownloadNote(previewNote.id);
                  setPreviewNote(null);
                }}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Download ({previewNote.fileType})
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Share Note Modal */}
      <Modal
        open={shareNoteOpen}
        onClose={() => setShareNoteOpen(false)}
        title="Share Study Notes"
        subtitle="Help classmates revise faster with clean notes or cheat sheets."
      >
        <form onSubmit={handleShareNoteSubmit} className="space-y-3">
          <input
            type="text"
            value={noteTitle}
            onChange={(e) => setNoteTitle(e.target.value)}
            placeholder="Note title (e.g. OS Scheduling Summary)"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none"
            required
          />
          <input
            type="text"
            value={noteSubjInput}
            onChange={(e) => setNoteSubjInput(e.target.value)}
            placeholder="Subject"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none"
            required
          />
          <textarea
            rows={3}
            value={noteDesc}
            onChange={(e) => setNoteDesc(e.target.value)}
            placeholder="What topics does this cover?"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none"
            required
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShareNoteOpen(false)}
              className="rounded-xl border border-[#E4E4EA] px-4 py-2 text-xs font-semibold text-[#525260]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Publish Note
            </button>
          </div>
        </form>
      </Modal>

      {/* Create Study Group Modal */}
      <Modal
        open={createGroupOpen}
        onClose={() => setCreateGroupOpen(false)}
        title="Create a Study Group"
        subtitle="Bring motivated classmates together around a shared goal."
      >
        <form onSubmit={handleCreateGroupSubmit} className="space-y-3">
          <input
            type="text"
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            placeholder="Group name (e.g. Networks Lab Prep)"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none"
            required
          />
          <input
            type="text"
            value={groupSubject}
            onChange={(e) => setGroupSubject(e.target.value)}
            placeholder="Subject"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none"
            required
          />
          <input
            type="text"
            value={groupGoal}
            onChange={(e) => setGroupGoal(e.target.value)}
            placeholder="Study goal (e.g. Finish all 5 tutorial sheets)"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none"
          />
          <textarea
            rows={3}
            value={groupDesc}
            onChange={(e) => setGroupDesc(e.target.value)}
            placeholder="How often will you meet and what will you cover?"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none"
            required
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreateGroupOpen(false)}
              className="rounded-xl border border-[#E4E4EA] px-4 py-2 text-xs font-semibold text-[#525260]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Create Group
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
