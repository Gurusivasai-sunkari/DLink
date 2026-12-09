import React, { useState } from 'react';
import {
  ArrowBigUp,
  Bookmark,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  HelpCircle,
  Lock,
  MessageSquare,
  Upload,
  Users,
} from 'lucide-react';
import type {
  StudyCategory,
  StudyDoubt,
  StudyGroup,
  StudyNote,
  UserProfile,
} from '../../types';
import {
  AuthorIdentity,
  IdentitySelectorPill,
} from '../anonymous-system/IdentityBadge';
import { Modal } from '../../components/Modal';
import { cn } from '../../utils/cn';

type StudyTab = 'discussions' | 'notes' | 'groups';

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
  onAddDoubt,
  onAddDoubtAnswer,
  onUpvoteAnswer,
  onToggleDoubtSolved,
  onToggleSaveNote,
  onDownloadNote,
  onAddNote,
}) => {
  const [activeTab, setActiveTab] = useState<StudyTab>(
    initialTab === 'notes'
      ? 'notes'
      : initialTab === 'groups'
        ? 'groups'
        : 'discussions'
  );
  const [doubtCat, setDoubtCat] = useState<'All' | StudyCategory>('All');
  const [noteSubject, setNoteSubject] = useState('All');
  const [expandedDoubtId, setExpandedDoubtId] = useState<string | null>(
    doubts[0]?.id ?? null
  );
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
      subject: noteSubjInput,
      description: noteDesc.trim(),
      authorName: user.displayName,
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

  return (
    <div className="space-y-4">
      {/* Clean, Spacious Academic Header */}
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#0F172A]">
            Study Hub
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Ask academic questions without hesitation and browse peer-verified course notes.
          </p>
        </div>

        {/* Prominent, Balanced Primary CTAs */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setAskModalOpen(true)}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1E3A8A] px-4 py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-[#1E40AF] transition"
          >
            <HelpCircle className="h-4 w-4" />
            Ask a Doubt
          </button>
          <button
            type="button"
            onClick={() => setShareNoteOpen(true)}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-4 py-2.5 text-xs sm:text-sm font-semibold text-[#0F172A] hover:border-slate-300 hover:bg-white transition"
          >
            <Upload className="h-4 w-4 text-[#1E3A8A]" />
            Upload Notes
          </button>
        </div>

        {/* Full-Width 3-Tab Segmented Control */}
        <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-slate-200/80 bg-[#F8FAFC] p-1">
          <button
            type="button"
            onClick={() => setActiveTab('discussions')}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 rounded-lg py-2 px-2 text-xs font-semibold transition',
              activeTab === 'discussions'
                ? 'bg-white text-[#1E3A8A] shadow-xs'
                : 'text-[#64748B] hover:text-[#0F172A]'
            )}
          >
            <MessageSquare className="h-3.5 w-3.5 hidden sm:inline" />
            <span>Discussions</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('notes')}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 rounded-lg py-2 px-2 text-xs font-semibold transition',
              activeTab === 'notes'
                ? 'bg-white text-[#1E3A8A] shadow-xs'
                : 'text-[#64748B] hover:text-[#0F172A]'
            )}
          >
            <FileText className="h-3.5 w-3.5 hidden sm:inline" />
            <span>Notes Library</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('groups')}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 rounded-lg py-2 px-2 text-xs font-semibold transition',
              activeTab === 'groups'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-[#64748B] hover:text-[#0F172A]'
            )}
          >
            <Lock className="h-3 w-3 shrink-0" />
            <span className="truncate">Study Groups</span>
            <span className="hidden sm:inline rounded-full bg-slate-200/80 px-1.5 py-0.5 text-[9px] font-bold text-[#475569]">
              V2
            </span>
          </button>
        </div>
      </section>

      {/* TAB 1: DISCUSSIONS */}
      {activeTab === 'discussions' && (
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
                    ? 'border-[#1E3A8A] bg-[#EFF6FF] text-[#1E3A8A] font-semibold'
                    : 'border-slate-200/80 bg-white text-[#64748B] hover:border-slate-300'
                )}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="space-y-4">
            {filteredDoubts.map((doubt) => {
              const expanded = expandedDoubtId === doubt.id;
              return (
                <article
                  key={doubt.id}
                  className="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <AuthorIdentity
                      isAnonymous={doubt.isAnonymous}
                      author={doubt.isAnonymous ? undefined : doubt.author}
                      timestamp={doubt.timestamp}
                      compact
                    />
                    <div className="flex items-center gap-1.5">
                      <span className="rounded-full bg-[#F8FAFC] border border-slate-200/80 px-2.5 py-0.5 text-[11px] font-semibold text-[#475569]">
                        {doubt.subject}
                      </span>
                      <button
                        type="button"
                        onClick={() => onToggleDoubtSolved(doubt.id)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border transition',
                          doubt.solved
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-emerald-50'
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
                    <h2 className="font-display text-base font-bold tracking-tight text-[#0F172A] hover:text-[#1E3A8A] transition">
                      {doubt.title}
                    </h2>
                    <p className="mt-1 text-xs sm:text-sm text-[#475569] leading-relaxed">
                      {doubt.details}
                    </p>
                  </button>

                  <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-xs">
                    <span className="text-[#64748B] font-medium">
                      {doubt.answers.length} peer{' '}
                      {doubt.answers.length === 1 ? 'answer' : 'answers'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setExpandedDoubtId(expanded ? null : doubt.id)}
                      className="font-semibold text-[#1E3A8A] hover:underline"
                    >
                      {expanded ? 'Hide Answers' : 'View & Answer'}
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
                              : 'border-slate-200/80 bg-[#F8FAFC]'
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
                                'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition',
                                ans.upvotedByMe
                                  ? 'border-[#1E3A8A] bg-[#EFF6FF] text-[#1E3A8A]'
                                  : 'border-slate-200/80 bg-white text-[#475569] hover:border-slate-300'
                              )}
                            >
                              <ArrowBigUp className="h-4 w-4" />
                              {ans.upvotes}
                            </button>
                          </div>
                          <p className="mt-2 text-xs sm:text-sm text-[#334155] leading-relaxed">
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
                          className="w-full rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-3.5 py-2 text-xs focus:border-[#1E3A8A] focus:bg-white focus:outline-none"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <IdentitySelectorPill
                            displayName={user.displayName}
                            isAnonymous={answerAnon}
                            onChange={setAnswerAnon}
                          />
                          <button
                            type="submit"
                            className="rounded-full bg-[#1E3A8A] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF]"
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

      {/* TAB 2: NOTES LIBRARY */}
      {activeTab === 'notes' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {noteSubjects.map((sub) => (
              <button
                key={sub}
                type="button"
                onClick={() => setNoteSubject(sub)}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium transition',
                  noteSubject === sub
                    ? 'border-[#1E3A8A] bg-[#EFF6FF] text-[#1E3A8A] font-semibold'
                    : 'border-slate-200/80 bg-white text-[#64748B] hover:border-slate-300'
                )}
              >
                {sub}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {filteredNotes.map((note) => (
              <article
                key={note.id}
                className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-[#EFF6FF] border border-blue-200/80 px-2.5 py-0.5 text-[11px] font-semibold text-[#1E3A8A]">
                      {note.subject}
                    </span>
                    <span className="font-mono text-[11px] text-[#64748B]">
                      {note.fileType} • {note.pages}p
                    </span>
                  </div>
                  <h2 className="mt-2.5 font-display text-sm font-bold tracking-tight text-[#0F172A]">
                    {note.title}
                  </h2>
                  <p className="mt-1 text-xs text-[#64748B] leading-relaxed">
                    {note.description}
                  </p>
                  <p className="mt-2 text-[11px] text-[#64748B]">
                    By {note.authorName} • {note.downloads} downloads
                  </p>
                </div>

                <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    onClick={() => setPreviewNote(note)}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200/80 bg-[#F8FAFC] py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-white"
                  >
                    <Eye className="h-3.5 w-3.5" /> Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleSaveNote(note.id)}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold transition',
                      note.saved
                        ? 'border-[#1E3A8A] bg-[#EFF6FF] text-[#1E3A8A]'
                        : 'border-slate-200/80 text-[#64748B] hover:bg-slate-50'
                    )}
                  >
                    <Bookmark className={cn('h-3.5 w-3.5', note.saved && 'fill-[#1E3A8A]')} />
                    {note.saved ? 'Saved' : 'Save'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDownloadNote(note.id)}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#1E3A8A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF]"
                    aria-label="Download note"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: STUDY GROUPS (LOCKED — V2 COMING SOON) */}
      {activeTab === 'groups' && (
        <section className="rounded-2xl border border-slate-200/80 bg-white p-6 sm:p-8 text-center shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EFF6FF] border border-blue-200/80 text-[#1E3A8A]">
            <Users className="h-6 w-6" />
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 border border-slate-200/80 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#475569]">
            <Lock className="h-3 w-3 text-[#1E3A8A]" />
            V2 Coming Soon
          </span>
          <h2 className="font-display text-lg font-bold tracking-tight text-[#0F172A]">
            Structured Study Groups Are Launching in V2
          </h2>
          <p className="mx-auto max-w-md text-xs sm:text-sm text-[#64748B] leading-relaxed">
            Scheduled peer study circles, shared exam prep checklists, and library table check-ins are being finalized for the V2 release. Meanwhile, use <strong>Discussions</strong> and <strong>Notes Library</strong>!
          </p>
        </section>
      )}

      {/* Ask Doubt Modal */}
      <Modal
        open={askModalOpen}
        onClose={() => setAskModalOpen(false)}
        title="Ask a Study Doubt"
        subtitle="Get clear explanations from classmates and seniors."
      >
        <form onSubmit={handleAskSubmit} className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            <input
              type="text"
              value={doubtSubject}
              onChange={(e) => setDoubtSubject(e.target.value)}
              placeholder="Subject (e.g. DBMS)"
              className="rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-3 py-2 text-xs focus:border-[#1E3A8A] focus:bg-white focus:outline-none"
              required
            />
            <select
              value={doubtCategory}
              onChange={(e) => setDoubtCategory(e.target.value as StudyCategory)}
              className="rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-3 py-2 text-xs focus:border-[#1E3A8A] focus:outline-none"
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
            className="w-full rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-3.5 py-2 text-sm focus:border-[#1E3A8A] focus:bg-white focus:outline-none"
            required
          />
          <textarea
            rows={4}
            value={doubtDetails}
            onChange={(e) => setDoubtDetails(e.target.value)}
            placeholder="Add context, what you tried, or where you got stuck..."
            className="w-full rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-3.5 py-2 text-xs focus:border-[#1E3A8A] focus:bg-white focus:outline-none resize-none"
            required
          />
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <IdentitySelectorPill
              displayName={user.displayName}
              isAnonymous={doubtAnon}
              onChange={setDoubtAnon}
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setAskModalOpen(false)}
                className="rounded-xl border border-slate-200/80 px-4 py-2 text-xs font-semibold text-[#475569]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-full bg-[#1E3A8A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF]"
              >
                Post Doubt
              </button>
            </div>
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
            <pre className="whitespace-pre-wrap rounded-xl border border-slate-200/80 bg-[#F8FAFC] p-4 font-mono text-xs text-[#0F172A] leading-relaxed">
              {previewNote.previewText}
            </pre>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => onToggleSaveNote(previewNote.id)}
                className="rounded-xl border border-slate-200/80 px-4 py-2 text-xs font-semibold text-[#475569]"
              >
                {previewNote.saved ? 'Saved' : 'Save Note'}
              </button>
              <button
                type="button"
                onClick={() => {
                  onDownloadNote(previewNote.id);
                  setPreviewNote(null);
                }}
                className="rounded-full bg-[#1E3A8A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF]"
              >
                Download ({previewNote.fileType})
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Upload Note Modal */}
      <Modal
        open={shareNoteOpen}
        onClose={() => setShareNoteOpen(false)}
        title="Upload Study Notes"
        subtitle="Help classmates revise faster with clean notes or cheat sheets."
      >
        <form onSubmit={handleShareNoteSubmit} className="space-y-3">
          <input
            type="text"
            value={noteTitle}
            onChange={(e) => setNoteTitle(e.target.value)}
            placeholder="Note title (e.g. OS Scheduling Summary)"
            className="w-full rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-3.5 py-2 text-xs focus:border-[#1E3A8A] focus:bg-white focus:outline-none"
            required
          />
          <input
            type="text"
            value={noteSubjInput}
            onChange={(e) => setNoteSubjInput(e.target.value)}
            placeholder="Subject"
            className="w-full rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-3.5 py-2 text-xs focus:border-[#1E3A8A] focus:bg-white focus:outline-none"
            required
          />
          <textarea
            rows={3}
            value={noteDesc}
            onChange={(e) => setNoteDesc(e.target.value)}
            placeholder="What topics does this cover?"
            className="w-full rounded-xl border border-slate-200/80 bg-[#F8FAFC] px-3.5 py-2 text-xs focus:border-[#1E3A8A] focus:bg-white focus:outline-none"
            required
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShareNoteOpen(false)}
              className="rounded-xl border border-slate-200/80 px-4 py-2 text-xs font-semibold text-[#475569]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-full bg-[#1E3A8A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF]"
            >
              Upload Note
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
