import type {
  ItemReport,
  RecoveryStage,
  VerificationEvaluation,
  VerificationQuestion,
  VerificationStatus,
} from '../../types/reclaim.ts';
import { RECOVERY_STAGES } from '../../types/reclaim.ts';
import { tokenize } from '../matching/engine.ts';

export const MAX_VERIFICATION_ATTEMPTS = 5;

export function sanitizePublicItem(item: ItemReport, viewerId?: string, viewerRole?: string): ItemReport {
  const isPrivileged = viewerRole === 'admin' || (viewerId !== undefined && viewerId === item.ownerId);
  if (isPrivileged) {
    return item;
  }
  const { confidentialAttributes: _hidden, ...rest } = item;
  return {
    ...rest,
    latitude: null,
    longitude: null,
  };
}

export function buildFallbackQuestions(confidentialAttributes: string, itemName: string, category: string): VerificationQuestion[] {
  const clues = confidentialAttributes
    .split(/[.;,\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3);

  const questions: VerificationQuestion[] = [
    {
      id: 'q1',
      category: 'Hidden Identifier',
      prompt: `Describe any private marking, engraving, sticker, or serial identifier inside or underneath this ${itemName} that is not visible in public photos.`,
    },
    {
      id: 'q2',
      category: 'Contents & Accessories',
      prompt: `What specific personal contents, accessories, or companion items were kept with or inside the ${category.toLowerCase()} item when it was lost?`,
    },
    {
      id: 'q3',
      category: 'Condition & Arrangement',
      prompt: `Are there any subtle wear marks, lock-screen details, compartments, or arrangement details that only the rightful owner would know?`,
    },
  ];

  if (clues.length >= 2) {
    questions.push({
      id: 'q4',
      category: 'Specific Context',
      prompt: `Can you confirm any specific initials, card labels, custom wallpapers, or internal pocket items associated with this ${itemName}?`,
    });
  }

  return questions;
}

export function evaluateAnswersHeuristically(
  confidentialAttributes: string,
  questions: VerificationQuestion[],
  submittedAnswers: Record<string, string>
): VerificationEvaluation {
  const truthTokens = tokenize(confidentialAttributes);
  const correctDetails: string[] = [];
  const partialDetails: string[] = [];
  const contradictions: string[] = [];
  const missingAnswers: string[] = [];

  let totalScore = 0;
  let answeredCount = 0;

  for (const q of questions) {
    const answer = (submittedAnswers[q.id] ?? '').trim();
    if (!answer) {
      missingAnswers.push(`No response provided for "${q.category}".`);
      continue;
    }
    answeredCount++;
    const ansTokens = tokenize(answer);
    const overlap = ansTokens.filter((t) => truthTokens.includes(t));
    const uniqueOverlap = Array.from(new Set(overlap));

    if (uniqueOverlap.length >= 2) {
      totalScore += 100;
      correctDetails.push(`Verified ${q.category.toLowerCase()} detail matching confidential record.`);
    } else if (uniqueOverlap.length === 1) {
      totalScore += 62;
      partialDetails.push(`Partial alignment on ${q.category.toLowerCase()}; requires confirmation.`);
    } else if (answer.toLowerCase().includes('none') || answer.toLowerCase().includes("don't know")) {
      totalScore += 10;
      contradictions.push(`Claimant indicated uncertainty on ${q.category.toLowerCase()}.`);
    } else {
      totalScore += 22;
      contradictions.push(`Response for ${q.category.toLowerCase()} did not align with stored confidential cues.`);
    }
  }

  const overallScore =
    questions.length > 0 ? Math.round(totalScore / questions.length) : 0;

  let recommendedStatus: VerificationStatus;
  if (answeredCount === 0 || missingAnswers.length >= questions.length) {
    recommendedStatus = 'additional_information_required';
  } else if (overallScore >= 68 && contradictions.length <= 1) {
    // AI / heuristic NEVER grants final confirmed_by_human automatically
    recommendedStatus = 'provisionally_verified';
  } else if (overallScore >= 40) {
    recommendedStatus = 'review_required';
  } else {
    recommendedStatus = 'rejected';
  }

  const rationale =
    recommendedStatus === 'provisionally_verified'
      ? 'Claimant responses align strongly with confidential attributes. Awaiting explicit human confirmation before releasing contact or custody.'
      : recommendedStatus === 'review_required'
        ? 'Partial match on confidential cues. Finder or administrator review required before proceeding.'
        : recommendedStatus === 'additional_information_required'
          ? 'Additional details are needed to evaluate ownership.'
          : 'Submitted responses did not match confidential ownership attributes.';

  return {
    overallScore,
    correctDetails,
    partialDetails,
    contradictions,
    missingAnswers,
    recommendedStatus,
    rationale,
    aiSource: 'heuristic-fallback',
  };
}

export function canSubmitVerificationAttempt(attemptCount: number): {
  allowed: boolean;
  remaining: number;
} {
  const remaining = Math.max(0, MAX_VERIFICATION_ATTEMPTS - attemptCount);
  return {
    allowed: attemptCount < MAX_VERIFICATION_ATTEMPTS,
    remaining,
  };
}

export function canTransitionRecoveryStage(params: {
  currentStage: RecoveryStage;
  targetStage: RecoveryStage;
  verificationStatus: VerificationStatus;
  ownerConfirmed: boolean;
  finderConfirmed: boolean;
  actorRole: 'user' | 'admin';
}): { allowed: boolean; reason?: string } {
  const { currentStage, targetStage, verificationStatus, ownerConfirmed, finderConfirmed, actorRole } = params;

  const currentIdx = RECOVERY_STAGES.findIndex((s) => s.key === currentStage);
  const targetIdx = RECOVERY_STAGES.findIndex((s) => s.key === targetStage);
  if (currentIdx === -1 || targetIdx === -1) {
    return { allowed: false, reason: 'Invalid recovery stage.' };
  }
  if (targetIdx <= currentIdx) {
    return { allowed: false, reason: 'Cannot move backward to an earlier recovery stage.' };
  }

  if (targetStage === 'recovery_coordination_started') {
    if (
      verificationStatus !== 'provisionally_verified' &&
      verificationStatus !== 'confirmed_by_human' &&
      actorRole !== 'admin'
    ) {
      return {
        allowed: false,
        reason: 'Ownership verification must be provisionally verified or human-confirmed first.',
      };
    }
    if (!ownerConfirmed && !finderConfirmed && actorRole !== 'admin') {
      return {
        allowed: false,
        reason: 'At least one party must explicitly confirm ownership verification before coordination starts.',
      };
    }
  }

  if (targetStage === 'recovery_completed') {
    if (!(ownerConfirmed && finderConfirmed) && actorRole !== 'admin') {
      return {
        allowed: false,
        reason: 'Both owner and finder must confirm handover before marking the item recovered.',
      };
    }
  }

  if (targetStage === 'case_archived') {
    if (currentStage !== 'recovery_completed' && actorRole !== 'admin') {
      return {
        allowed: false,
        reason: 'Only completed cases (or administrators) can archive a recovery case.',
      };
    }
  }

  return { allowed: true };
}

export function isItemFoundStatus(status: string): boolean {
  return status === 'FOUND' || status === 'recovered';
}

export function isItemArchivedStatus(status: string): boolean {
  return (
    status === 'ARCHIVED' ||
    status === 'OWNER_ARCHIVE' ||
    status === 'closed' ||
    status === 'duplicate_merged'
  );
}

export function isItemActiveStatus(status: string): boolean {
  return (
    status === 'LOST' ||
    status === 'active' ||
    status === 'investigating' ||
    status === 'matched'
  );
}

export function isItemPubliclyDiscoverable(item: {
  reportType: string;
  status: string;
  publicVisible?: boolean;
}): boolean {
  if (item.reportType !== 'lost') return false;
  if (item.publicVisible === false) return false;
  return isItemActiveStatus(item.status);
}

export function canUserMarkItemFound(params: {
  itemOwnerId: string;
  actorUserId?: string | null;
  reportType: string;
  status: string;
}): { allowed: boolean; httpStatus: 200 | 400 | 401 | 403 | 409; reason?: string } {
  if (!params.actorUserId) {
    return {
      allowed: false,
      httpStatus: 401,
      reason: 'Authentication required to mark an item as found.',
    };
  }
  if (params.itemOwnerId !== params.actorUserId) {
    return {
      allowed: false,
      httpStatus: 403,
      reason: 'Only the original creator of this lost-item report can mark it as found.',
    };
  }
  if (params.reportType !== 'lost') {
    return {
      allowed: false,
      httpStatus: 400,
      reason: 'Only lost-item reports can be marked as found through this action.',
    };
  }
  if (isItemFoundStatus(params.status)) {
    return {
      allowed: false,
      httpStatus: 409,
      reason: 'This item has already been marked as found.',
    };
  }
  if (!isItemActiveStatus(params.status)) {
    return {
      allowed: false,
      httpStatus: 400,
      reason: 'Only active lost-item reports can be marked as found.',
    };
  }
  return { allowed: true, httpStatus: 200 };
}

export function canUserModifyItem(params: {
  itemOwnerId: string;
  actorUserId?: string | null;
}): boolean {
  return Boolean(params.actorUserId && params.itemOwnerId === params.actorUserId);
}

export function canUserDeleteItem(params: {
  itemOwnerId: string;
  actorUserId?: string | null;
}): { allowed: boolean; httpStatus: 200 | 401 | 403; reason?: string } {
  if (!params.actorUserId) {
    return {
      allowed: false,
      httpStatus: 401,
      reason: 'Authentication required to delete an item report.',
    };
  }
  if (params.itemOwnerId !== params.actorUserId) {
    return {
      allowed: false,
      httpStatus: 403,
      reason: 'Only the original creator of this report can delete it.',
    };
  }
  return { allowed: true, httpStatus: 200 };
}

export function canUserArchiveFoundItem(params: {
  itemOwnerId: string;
  actorUserId?: string | null;
  status: string;
}): { allowed: boolean; httpStatus: 200 | 400 | 401 | 403 | 409; reason?: string } {
  if (!params.actorUserId) {
    return { allowed: false, httpStatus: 401, reason: 'Authentication required.' };
  }
  if (params.itemOwnerId !== params.actorUserId) {
    return { allowed: false, httpStatus: 403, reason: 'Only the report owner can archive this recovered item.' };
  }
  if (params.status === 'OWNER_ARCHIVE') {
    return { allowed: false, httpStatus: 409, reason: 'This item is already in your Owner Archive.' };
  }
  if (!isItemFoundStatus(params.status)) {
    return { allowed: false, httpStatus: 400, reason: 'Only FOUND items can be moved to Owner Archive.' };
  }
  return { allowed: true, httpStatus: 200 };
}

export function isEligibleForScheduledCleanup(
  item: {
    status: string;
    publicVisible?: boolean;
    publicCleanedAt?: string | null;
    foundAt?: string | null;
    updatedAt: string;
  },
  nowMs: number = Date.now(),
  maxAgeHours: number = 24
): boolean {
  if (!isItemFoundStatus(item.status) && item.status !== 'OWNER_ARCHIVE') {
    return false;
  }
  // Clean up immediately if public index/visibility wasn't cleared yet, OR once the 24h post-recovery window elapses
  if (item.publicVisible !== false || !item.publicCleanedAt) {
    return true;
  }
  const refTime = Date.parse(item.foundAt || item.updatedAt);
  if (Number.isNaN(refTime)) return false;
  return nowMs - refTime >= maxAgeHours * 3600 * 1000 && !item.publicCleanedAt;
}

export function computeUserDashboardStats(params: {
  userItems: Array<{ reportType: string; status: string }>;
  userMatches: Array<{ status: string; confidenceScore: number }>;
}) {
  const lostItems = params.userItems.filter(
    (item) => item.reportType === 'lost' && item.status !== 'duplicate_merged'
  );
  return {
    totalLostReports: lostItems.length,
    activeReports: lostItems.filter((item) => isItemActiveStatus(item.status)).length,
    potentialAiMatches: params.userMatches.filter(
      (match) => match.confidenceScore >= 50 && match.status !== 'rejected'
    ).length,
    successfullyFoundItems: lostItems.filter(
      (item) => isItemFoundStatus(item.status) || item.status === 'OWNER_ARCHIVE'
    ).length,
  };
}

