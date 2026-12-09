import { prisma } from '../db.js';
import {
  checkTextModeration,
  type ModerationConfig,
} from '../utils/moderationEngine.js';

export type ModeratedTargetType = 'post' | 'comment' | 'reply' | 'community_message';

export interface ModerationEvidence {
  matchedWords: string[];
  normalizedPreview: string;
  targetType: ModeratedTargetType;
  pipelineVersion: string;
  flaggedAt: string;
}

export interface ModerationDecision {
  status: 'PUBLISHED' | 'PENDING_REVIEW';
  flagged: boolean;
  evidence: ModerationEvidence | null;
}

/**
 * Pluggable classifier interface so an optional external ML service
 * (e.g. a future Python FastAPI classifier) can be composed later
 * without changing core backend routes.
 */
export interface ModerationClassifier {
  evaluate(
    text: string,
    targetType: ModeratedTargetType
  ): Promise<ModerationDecision>;
}

export class DictionaryModerationClassifier implements ModerationClassifier {
  constructor(private config?: ModerationConfig) {}

  async evaluate(
    text: string,
    targetType: ModeratedTargetType
  ): Promise<ModerationDecision> {
    const keywords = await prisma.moderationKeyword.findMany({
      where: { isEnabled: true },
      select: { word: true },
    });

    const versionKey = `${keywords.length}:${keywords[0]?.word ?? ''}`;
    const result = checkTextModeration(
      text,
      keywords.map((k) => k.word),
      versionKey,
      this.config
    );

    if (!result.flagged) {
      return {
        status: 'PUBLISHED',
        flagged: false,
        evidence: null,
      };
    }

    // Dictionary match flags for admin review only; never auto-punishes.
    return {
      status: 'PENDING_REVIEW',
      flagged: true,
      evidence: {
        matchedWords: result.matchedWords,
        normalizedPreview: result.normalizedText.slice(0, 300),
        targetType,
        pipelineVersion: 'aho-corasick-v1',
        flaggedAt: new Date().toISOString(),
      },
    };
  }
}

export const moderationPipeline: ModerationClassifier =
  new DictionaryModerationClassifier();
