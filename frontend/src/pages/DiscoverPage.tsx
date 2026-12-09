import React, { useState } from 'react';
import { Award, Briefcase, Compass, Gamepad2 } from 'lucide-react';
import type {
  CampusEvent,
  CampusIdea,
  CampusMood,
  CommunityPost,
  LostFoundItem,
  OpenMicEntry,
  SeniorQuestion,
  StudyDoubt,
  TeamListing,
  UserProfile,
} from '../types';
import { StudentUtilitiesPage } from '../features/student-utilities/StudentUtilitiesPage';
import { FunZonePage } from '../features/fun-zone/FunZonePage';
import { EngagementPage } from '../features/engagement/EngagementPage';
import { cn } from '../utils/cn';

type DiscoverMode = 'utilities' | 'fun-zone' | 'pulse';

interface DiscoverPageProps {
  user: UserProfile;
  initialMode?: string;
  posts: CommunityPost[];
  doubts: StudyDoubt[];
  events: CampusEvent[];
  seniorQuestions: SeniorQuestion[];
  teams: TeamListing[];
  lostFound: LostFoundItem[];
  ideas: CampusIdea[];
  openMic: OpenMicEntry[];
  moodCounts: Record<CampusMood, number>;
  completedChallenges: string[];
  pollVotesCount: number;
  bingoChecked: number[];
  onSelectMood: (mood: CampusMood) => void;
  onCompleteChallenge: (id: string, title: string) => void;
  onToggleBingoTile: (index: number) => void;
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

export const DiscoverPage: React.FC<DiscoverPageProps> = ({
  user,
  initialMode,
  posts,
  doubts,
  events,
  seniorQuestions,
  teams,
  lostFound,
  ideas,
  openMic,
  moodCounts,
  completedChallenges,
  pollVotesCount,
  bingoChecked,
  onSelectMood,
  onCompleteChallenge,
  onToggleBingoTile,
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
  const [mode, setMode] = useState<DiscoverMode>(
    initialMode === 'fun-zone' || initialMode === 'pulse' ? initialMode : 'utilities'
  );

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EFF6FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E3A8A] border border-[#BFDBFE]">
          <Compass className="h-3.5 w-3.5" /> Discover Campus
        </span>
        <h1 className="mt-1.5 font-display text-xl sm:text-2xl font-bold text-[#0F172A]">
          Opportunities, Campus Life & Daily Engagement
        </h1>
        <p className="text-xs sm:text-sm text-[#475569] mt-0.5">
          Find teams, ask seniors, recover lost items, check campus mood, and join Fun Zone challenges.
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          {[
            { id: 'utilities' as const, label: 'Student Utilities & Teams', icon: Briefcase },
            { id: 'fun-zone' as const, label: 'Fun Zone & Bingo', icon: Gamepad2 },
            { id: 'pulse' as const, label: 'Engagement & Mood', icon: Award },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMode(tab.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition',
                  mode === tab.id
                    ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                    : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:bg-white'
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </section>

      {mode === 'utilities' && (
        <StudentUtilitiesPage
          user={user}
          initialTab={initialMode}
          seniorQuestions={seniorQuestions}
          teams={teams}
          lostFound={lostFound}
          ideas={ideas}
          events={events}
          openMic={openMic}
          onAddSeniorQuestion={onAddSeniorQuestion}
          onMarkHelpfulSenior={onMarkHelpfulSenior}
          onAddTeam={onAddTeam}
          onToggleTeamInterest={onToggleTeamInterest}
          onAddLostFound={onAddLostFound}
          onToggleLostResolved={onToggleLostResolved}
          onAddIdea={onAddIdea}
          onVoteIdea={onVoteIdea}
          onToggleEventInterest={onToggleEventInterest}
          onAddOpenMic={onAddOpenMic}
          onToggleOpenMicLike={onToggleOpenMicLike}
          onNotify={onNotify}
        />
      )}

      {mode === 'fun-zone' && (
        <FunZonePage
          user={user}
          completedChallenges={completedChallenges}
          onCompleteChallenge={onCompleteChallenge}
          bingoChecked={bingoChecked}
          onToggleBingoTile={onToggleBingoTile}
          onNotify={onNotify}
        />
      )}

      {mode === 'pulse' && (
        <EngagementPage
          user={user}
          posts={posts}
          doubts={doubts}
          events={events}
          moodCounts={moodCounts}
          completedChallenges={completedChallenges}
          pollVotesCount={pollVotesCount}
          onSelectMood={onSelectMood}
        />
      )}
    </div>
  );
};
