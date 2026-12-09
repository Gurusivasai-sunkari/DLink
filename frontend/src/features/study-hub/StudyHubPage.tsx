import React, { useState } from 'react';
import {
  ArrowBigUp,
  Award,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Flag,
  GraduationCap,
  HelpCircle,
  Plus,
  Search,
} from 'lucide-react';
import type {
  StudyCategory,
  StudyDoubt,
  StudyNote,
  UserProfile,
} from '../../types';
import {
  AuthorIdentity,
  IdentitySelectorPill,
} from '../anonymous-system/IdentityBadge';
import { Modal } from '../../components/Modal';
import { cn } from '../../utils/cn';

type StudyTab = 'doubts' | 'notes';

const DEPARTMENTS = ['All', 'CSE', 'ECE', 'AI & ML', 'Mechanical'];
const SEMESTERS = ['All', 'Sem 1', 'Sem 2', 'Sem 3', 'Sem 4', 'Sem 5', 'Sem 6', 'Sem 7', 'Sem 8'];
const FILE_TYPES: Array<'All' | StudyNote['fileType']> = ['All', 'PDF', 'Deck', 'MD'];
const STUDY_CATEGORIES: StudyCategory[] = [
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
  onAddDoubt: (doubt: StudyDoubt) => void;
  onAddDoubtAnswer: (doubtId: string, content: string, isAnonymous: boolean) => void;
  onUpvoteAnswer: (doubtId: string, answerId: string) => void;
  onMarkUsefulAnswer: (doubtId: string, answerId: string) => void;
  onToggleDoubtSolved: (doubtId: string) => void;
  onToggleSaveNote: (noteId: string) => void;
  onDownloadNote: (noteId: string) => void;
  onReportNote: (note: StudyNote) => void;
  onAddNote: (note: StudyNote) => void;
}

export const StudyHubPage: React.FC<StudyHubPageProps> = ({
  user,
  initialTab,
  doubts,
  notes,
  onAddDoubt,
  onAddDoubtAnswer,
  onUpvoteAnswer,
  onMarkUsefulAnswer,
  onToggleDoubtSolved,
  onToggleSaveNote,
  onDownloadNote,
  onReportNote,
  onAddNote,
}) => {
  const [activeTab, setActiveTab] = useState<StudyTab>(
    initialTab === 'notes' ? 'notes' : 'doubts'
  );

  // Doubt Hub filters
  const [doubtDept, setDoubtDept] = useState('All');
  const [doubtSem, setDoubtSem] = useState('All');
  const [doubtSubject, setDoubtSubject] = useState('All');
  const [expandedDoubtId, setExpandedDoubtId] = useState<string | null>(doubts[0]?.id ?? null);
  const [answerInputs, setAnswerInputs] = useState<Record<string, string>>({});
  const [answerAnon, setAnswerAnon] = useState(user.defaultAnonymous);

  // Notes Library filters
  const [noteQuery, setNoteQuery] = useState('');
  const [noteSubject, setNoteSubject] = useState('All');
  const [noteSem, setNoteSem] = useState('All');
  const [noteType, setNoteType] = useState<'All' | StudyNote['fileType']>('All');

  // Modals
  const [askModalOpen, setAskModalOpen] = useState(false);
  const [doubtTitle, setDoubtTitle] = useState('');
  const [doubtSubjInput, setDoubtSubjInput] = useState('Data Structures');
  const [doubtDeptInput, setDoubtDeptInput] = useState(user.department || 'CSE');
  const [doubtSemInput, setDoubtSemInput] = useState(user.semester || 'Sem 3');
  const [doubtCatInput, setDoubtCatInput] = useState<StudyCategory>('Programming');
  const [doubtDetails, setDoubtDetails] = useState('');
  const [doubtAnon, setDoubtAnon] = useState(user.defaultAnonymous);

  const [previewNote, setPreviewNote] = useState<StudyNote | null>(null);
  const [shareNoteOpen, setShareNoteOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteSubjInput, setNoteSubjInput] = useState('Data Structures');
  const [noteDeptInput, setNoteDeptInput] = useState(user.department || 'CSE');
  const [noteSemInput, setNoteSemInput] = useState(user.semester || 'Sem 3');
  const [noteTypeInput, setNoteTypeInput] = useState<StudyNote['fileType']>('PDF');
  const [noteDesc, setNoteDesc] = useState('');

  const doubtSubjects = ['All', ...Array.from(new Set(doubts.map((d) => d.subject)))];
  const noteSubjects = ['All', ...Array.from(new Set(notes.map((n) => n.subject)))];

  const filteredDoubts = doubts.filter((d) => {
    if (doubtDept !== 'All' && d.department !== doubtDept) return false;
    if (doubtSem !== 'All' && d.semester !== doubtSem) return false;
    if (doubtSubject !== 'All' && d.subject !== doubtSubject) return false;
    return true;
  });

  const filteredNotes = notes.filter((n) => {
    if (noteSubject !== 'All' && n.subject !== noteSubject) return false;
    if (noteSem !== 'All' && n.semester !== noteSem) return false;
    if (noteType !== 'All' && n.fileType !== noteType) return false;
    const q = noteQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      n.title.toLowerCase().includes(q) ||
      n.subject.toLowerCase().includes(q) ||
      n.description.toLowerCase().includes(q)
    );
  });

  const handleAskSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!doubtTitle.trim() || !doubtDetails.trim()) return;
    const newDoubt: StudyDoubt = {
      id: `d-${Date.now()}`,
      subject: doubtSubjInput.trim() || 'General',
      department: doubtDeptInput,
      semester: doubtSemInput,
      category: doubtCatInput,
      title: doubtTitle.trim(),
      details: doubtDetails.trim(),
      isAnonymous: doubtAnon,
      ...(doubtAnon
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
      subject: noteSubjInput.trim() || 'General',
      department: noteDeptInput,
      semester: noteSemInput,
      description: noteDesc.trim(),
      authorName: user.displayName,
      fileType: noteTypeInput,
      pages: 12,
      downloads: 1,
      timestamp: 'Just now',
      previewText: `${noteTitle.trim()}\n\n${noteDesc.trim()}\n\nShared on SRM AP DLink Study Hub.`,
    });
    setNoteTitle('');
    setNoteDesc('');
    setShareNoteOpen(false);
  };

  return (
    <div className="space-y-4">
      {/* Header + 2-Tab Switcher */}
      <section className="rounded-2xl border border-[#E5E9F0] bg-white p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF3FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#1B3B82]">
              <GraduationCap className="h-3.5 w-3.5" /> SRM AP Academic Workspace
            </span>
            <h1 className="mt-1.5 font-display text-lg sm:text-xl font-bold text-[#0F172A]">
              Study Hub
            </h1>
            <p className="text-xs text-[#64748B] mt-0.5">
              Ask course doubts (publicly or anonymously) and browse peer-shared notes.
            </p>
          </div>
          <div className="flex gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setAskModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#1B3B82] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#152E66] transition"
            >
              <HelpCircle className="h-3.5 w-3.5" /> Ask Doubt
            </button>
            <button
              type="button"
              onClick={() => setShareNoteOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E9F0] bg-[#F7F8FA] px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-slate-100 transition"
            >
              <Plus className="h-3.5 w-3.5" /> Upload Note
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] p-1">
          {[
            { id: 'doubts' as const, label: `Doubt Hub (${doubts.length})`, icon: HelpCircle },
            { id: 'notes' as const, label: `Notes Library (${notes.length})`, icon: FileText },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition',
                  activeTab === tab.id
                    ? 'bg-white text-[#1B3B82] shadow-xs'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* DOUBT HUB */}
      {activeTab === 'doubts' && (
        <div className="space-y-3.5">
          <div className="grid grid-cols-3 gap-2">
            <select
              value={doubtSubject}
              onChange={(e) => setDoubtSubject(e.target.value)}
              aria-label="Filter doubts by subject"
              className="rounded-xl border border-[#E5E9F0] bg-white px-2.5 py-2 text-xs font-medium text-[#0F172A]"
            >
              {doubtSubjects.map((s) => (
                <option key={s} value={s}>
                  Subject: {s}
                </option>
              ))}
            </select>
            <select
              value={doubtDept}
              onChange={(e) => setDoubtDept(e.target.value)}
              aria-label="Filter doubts by department"
              className="rounded-xl border border-[#E5E9F0] bg-white px-2.5 py-2 text-xs font-medium text-[#0F172A]"
            >
              {DEPARTMENTS.map((d) => (
                <option key={d} value={d}>
                  Dept: {d}
                </option>
              ))}
            </select>
            <select
              value={doubtSem}
              onChange={(e) => setDoubtSem(e.target.value)}
              aria-label="Filter doubts by semester"
              className="rounded-xl border border-[#E5E9F0] bg-white px-2.5 py-2 text-xs font-medium text-[#0F172A]"
            >
              {SEMESTERS.map((s) => (
                <option key={s} value={s}>
                  {s === 'All' ? 'Sem: All' : s}
                </option>
              ))}
            </select>
          </div>

          {filteredDoubts.length === 0 ? (
            <div className="rounded-2xl border border-[#E5E9F0] bg-white p-8 text-center">
              <p className="text-sm font-semibold text-[#0F172A]">
                No doubts match these filters.
              </p>
              <button
                type="button"
                onClick={() => {
                  setDoubtDept('All');
                  setDoubtSem('All');
                  setDoubtSubject('All');
                }}
                className="mt-2 text-xs font-semibold text-[#1B3B82] hover:underline"
              >
                Reset filters
              </button>
            </div>
          ) : (
            filteredDoubts.map((doubt) => {
              const expanded = expandedDoubtId === doubt.id;
              return (
                <article
                  key={doubt.id}
                  className="rounded-2xl border border-[#E5E9F0] bg-white p-4 sm:p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <AuthorIdentity
                      isAnonymous={doubt.isAnonymous}
                      author={doubt.isAnonymous ? undefined : doubt.author}
                      timestamp={doubt.timestamp}
                      compact
                    />
                    <div className="flex items-center gap-1.5">
                      <span className="rounded-full bg-[#F1F4F9] px-2.5 py-0.5 text-[10px] font-semibold text-[#475569]">
                        {doubt.subject} • {doubt.department} • {doubt.semester}
                      </span>
                      <button
                        type="button"
                        onClick={() => onToggleDoubtSolved(doubt.id)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold border transition',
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
                    <h2 className="font-display text-sm sm:text-base font-bold text-[#0F172A] hover:text-[#1B3B82] transition">
                      {doubt.title}
                    </h2>
                    <p className="mt-1 text-xs sm:text-sm text-[#475569] leading-relaxed">
                      {doubt.details}
                    </p>
                  </button>

                  <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs">
                    <span className="text-[#64748B] font-medium">
                      {doubt.answers.length} {doubt.answers.length === 1 ? 'answer' : 'answers'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setExpandedDoubtId(expanded ? null : doubt.id)}
                      className="font-semibold text-[#1B3B82] hover:underline"
                    >
                      {expanded ? 'Hide Thread' : 'View / Answer'}
                    </button>
                  </div>

                  {expanded && (
                    <div className="mt-3 space-y-3 border-t border-slate-100 pt-3 animate-fade-up">
                      {doubt.answers.map((ans) => (
                        <div
                          key={ans.id}
                          className={cn(
                            'rounded-xl border p-3.5',
                            ans.isAccepted
                              ? 'border-emerald-200 bg-emerald-50/40'
                              : 'border-[#E5E9F0] bg-[#F7F8FA]'
                          )}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <AuthorIdentity
                              isAnonymous={ans.isAnonymous}
                              author={ans.isAnonymous ? undefined : ans.author}
                              timestamp={ans.timestamp}
                              compact
                            />
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onMarkUsefulAnswer(doubt.id, ans.id)}
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition',
                                  ans.isAccepted
                                    ? 'border-emerald-300 bg-emerald-100/70 text-emerald-800'
                                    : 'border-[#E5E9F0] bg-white text-[#64748B] hover:text-emerald-700'
                                )}
                              >
                                <Award className="h-3 w-3" />
                                {ans.isAccepted ? 'Useful' : 'Mark Useful'}
                              </button>
                              <button
                                type="button"
                                onClick={() => onUpvoteAnswer(doubt.id, ans.id)}
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-semibold transition',
                                  ans.upvotedByMe
                                    ? 'border-[#1B3B82] bg-[#EEF3FF] text-[#1B3B82]'
                                    : 'border-[#E5E9F0] bg-white text-[#475569]'
                                )}
                              >
                                <ArrowBigUp className="h-4 w-4" />
                                {ans.upvotes}
                              </button>
                            </div>
                          </div>
                          <p className="mt-2 text-xs sm:text-sm text-[#1E293B] leading-relaxed">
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
                            className="flex-1 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3.5 py-2 text-xs focus:border-[#1B3B82] focus:bg-white focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="rounded-xl bg-[#1B3B82] px-4 py-2 text-xs font-semibold text-white hover:bg-[#152E66]"
                          >
                            Answer
                          </button>
                        </div>
                        <IdentitySelectorPill
                          displayName={user.displayName}
                          isAnonymous={answerAnon}
                          onChange={setAnswerAnon}
                        />
                      </form>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      )}

      {/* NOTES LIBRARY */}
      {activeTab === 'notes' && (
        <div className="space-y-3.5">
          <div className="rounded-2xl border border-[#E5E9F0] bg-white p-3.5 space-y-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#64748B]" />
              <input
                type="search"
                value={noteQuery}
                onChange={(e) => setNoteQuery(e.target.value)}
                placeholder="Search notes, cheat sheets, PYQs..."
                className="w-full rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] py-2 pl-10 pr-3 text-xs focus:border-[#1B3B82] focus:bg-white focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select
                value={noteSubject}
                onChange={(e) => setNoteSubject(e.target.value)}
                aria-label="Filter notes by subject"
                className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-2.5 py-1.5 text-xs font-medium"
              >
                {noteSubjects.map((s) => (
                  <option key={s} value={s}>
                    Subject: {s}
                  </option>
                ))}
              </select>
              <select
                value={noteSem}
                onChange={(e) => setNoteSem(e.target.value)}
                aria-label="Filter notes by semester"
                className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-2.5 py-1.5 text-xs font-medium"
              >
                {SEMESTERS.map((s) => (
                  <option key={s} value={s}>
                    {s === 'All' ? 'Sem: All' : s}
                  </option>
                ))}
              </select>
              <select
                value={noteType}
                onChange={(e) => setNoteType(e.target.value as 'All' | StudyNote['fileType'])}
                aria-label="Filter notes by file type"
                className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-2.5 py-1.5 text-xs font-medium"
              >
                {FILE_TYPES.map((ft) => (
                  <option key={ft} value={ft}>
                    Type: {ft}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {filteredNotes.length === 0 ? (
            <div className="rounded-2xl border border-[#E5E9F0] bg-white p-8 text-center">
              <p className="text-sm font-semibold text-[#0F172A]">
                No study resources match your search.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {filteredNotes.map((note) => (
                <div
                  key={note.id}
                  className="rounded-2xl border border-[#E5E9F0] bg-white p-4 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-lg bg-[#EEF3FF] px-2 py-0.5 text-[10px] font-semibold text-[#1B3B82]">
                        {note.subject} • {note.semester}
                      </span>
                      <span className="font-mono text-[11px] text-[#64748B]">
                        {note.fileType} • {note.pages}p
                      </span>
                    </div>
                    <h3 className="mt-2 font-display text-sm font-bold text-[#0F172A]">
                      {note.title}
                    </h3>
                    <p className="mt-1 text-xs text-[#475569] leading-relaxed">
                      {note.description}
                    </p>
                    <p className="mt-2 text-[11px] text-[#64748B]">
                      By {note.authorName} • {note.downloads} downloads
                    </p>
                  </div>

                  <div className="mt-4 flex items-center gap-1.5 border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      onClick={() => setPreviewNote(note)}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl border border-[#E5E9F0] py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-slate-50"
                    >
                      <Eye className="h-3.5 w-3.5" /> Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleSaveNote(note.id)}
                      className={cn(
                        'rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition',
                        note.saved
                          ? 'border-[#1B3B82] bg-[#EEF3FF] text-[#1B3B82]'
                          : 'border-[#E5E9F0] text-[#475569]'
                      )}
                    >
                      {note.saved ? 'Saved' : 'Save'}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDownloadNote(note.id)}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#1B3B82] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#152E66]"
                    >
                      <Download className="h-3.5 w-3.5" /> Get
                    </button>
                    <button
                      type="button"
                      onClick={() => onReportNote(note)}
                      className="rounded-xl border border-[#E5E9F0] p-1.5 text-[#64748B] hover:text-rose-600 hover:bg-rose-50"
                      title="Report resource"
                      aria-label="Report resource"
                    >
                      <Flag className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Ask Doubt Modal */}
      <Modal
        open={askModalOpen}
        onClose={() => setAskModalOpen(false)}
        title="Ask a Study Doubt"
        subtitle="Get clear explanations from SRM AP peers and seniors."
      >
        <form onSubmit={handleAskSubmit} className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={doubtSubjInput}
              onChange={(e) => setDoubtSubjInput(e.target.value)}
              placeholder="Subject (e.g. DBMS)"
              className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-2 text-xs"
              required
            />
            <select
              value={doubtCatInput}
              onChange={(e) => setDoubtCatInput(e.target.value as StudyCategory)}
              className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-2 text-xs"
            >
              {STUDY_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <select
              value={doubtDeptInput}
              onChange={(e) => setDoubtDeptInput(e.target.value)}
              className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-2 text-xs"
            >
              {DEPARTMENTS.filter((d) => d !== 'All').map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select
              value={doubtSemInput}
              onChange={(e) => setDoubtSemInput(e.target.value)}
              className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-2 text-xs"
            >
              {SEMESTERS.filter((s) => s !== 'All').map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <input
            type="text"
            value={doubtTitle}
            onChange={(e) => setDoubtTitle(e.target.value)}
            placeholder="Summarize your question in one line..."
            className="w-full rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3.5 py-2 text-sm"
            required
          />
          <textarea
            rows={4}
            value={doubtDetails}
            onChange={(e) => setDoubtDetails(e.target.value)}
            placeholder="Add context, what you tried, or where you got stuck..."
            className="w-full rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3.5 py-2 text-xs resize-none"
            required
          />
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <IdentitySelectorPill
              displayName={user.displayName}
              isAnonymous={doubtAnon}
              onChange={setDoubtAnon}
            />
            <button
              type="submit"
              className="rounded-xl bg-[#1B3B82] px-4 py-2 text-xs font-semibold text-white hover:bg-[#152E66]"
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
            ? `${previewNote.subject} • ${previewNote.semester} • ${previewNote.pages} pages`
            : ''
        }
      >
        {previewNote && (
          <div className="space-y-4">
            <pre className="whitespace-pre-wrap rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] p-4 font-mono text-xs text-[#0F172A] leading-relaxed">
              {previewNote.previewText}
            </pre>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => onToggleSaveNote(previewNote.id)}
                className="rounded-xl border border-[#E5E9F0] px-4 py-2 text-xs font-semibold text-[#475569]"
              >
                {previewNote.saved ? 'Saved' : 'Save Note'}
              </button>
              <button
                type="button"
                onClick={() => {
                  onDownloadNote(previewNote.id);
                  setPreviewNote(null);
                }}
                className="rounded-xl bg-[#1B3B82] px-4 py-2 text-xs font-semibold text-white hover:bg-[#152E66]"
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
        title="Upload Study Notes"
        subtitle="Help SRM AP classmates revise faster."
      >
        <form onSubmit={handleShareNoteSubmit} className="space-y-3">
          <input
            type="text"
            value={noteTitle}
            onChange={(e) => setNoteTitle(e.target.value)}
            placeholder="Note title (e.g. OS Scheduling Summary)"
            className="w-full rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3.5 py-2 text-xs"
            required
          />
          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              value={noteSubjInput}
              onChange={(e) => setNoteSubjInput(e.target.value)}
              placeholder="Subject"
              className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-2 text-xs"
              required
            />
            <select
              value={noteDeptInput}
              onChange={(e) => setNoteDeptInput(e.target.value)}
              className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-2.5 py-2 text-xs"
            >
              {DEPARTMENTS.filter((d) => d !== 'All').map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <select
              value={noteSemInput}
              onChange={(e) => setNoteSemInput(e.target.value)}
              className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-2.5 py-2 text-xs"
            >
              {SEMESTERS.filter((s) => s !== 'All').map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <select
            value={noteTypeInput}
            onChange={(e) => setNoteTypeInput(e.target.value as StudyNote['fileType'])}
            className="w-full rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-2 text-xs"
          >
            <option value="PDF">PDF Document</option>
            <option value="Deck">Slide Deck</option>
            <option value="MD">Markdown Cheat Sheet</option>
          </select>
          <textarea
            rows={3}
            value={noteDesc}
            onChange={(e) => setNoteDesc(e.target.value)}
            placeholder="What topics does this cover?"
            className="w-full rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3.5 py-2 text-xs resize-none"
            required
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShareNoteOpen(false)}
              className="rounded-xl border border-[#E5E9F0] px-4 py-2 text-xs font-semibold text-[#475569]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-[#1B3B82] px-4 py-2 text-xs font-semibold text-white hover:bg-[#152E66]"
            >
              Publish Note
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
