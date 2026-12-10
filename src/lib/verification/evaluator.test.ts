import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFallbackQuestions,
  canSubmitVerificationAttempt,
  canTransitionRecoveryStage,
  canUserArchiveFoundItem,
  canUserDeleteItem,
  canUserMarkItemFound,
  canUserModifyItem,
  computeUserDashboardStats,
  evaluateAnswersHeuristically,
  isEligibleForScheduledCleanup,
  isItemPubliclyDiscoverable,
  sanitizePublicItem,
} from './evaluator.ts';
import { lostReportSchema } from '../validation/schemas.ts';
import type { ItemReport } from '../../types/reclaim.ts';

test('sanitizePublicItem strips confidentialAttributes and exact coordinates for non-owners', () => {
  const item: ItemReport = {
    id: 'i1',
    referenceCode: 'REC-2026',
    ownerId: 'owner-1',
    reportType: 'found',
    itemName: 'Brown Leather Wallet',
    category: 'Bags & Wallets',
    brand: 'Bellroy',
    primaryColor: 'Brown',
    secondaryColor: 'Tan',
    description: 'Bifold wallet found at campus bench.',
    distinctiveFeatures: 'Light crease on front corner.',
    confidentialAttributes: 'Metro transit card ending 4921 and folded polaroid photo inside.',
    imageUrls: [],
    aiAnalysis: null,
    reportedAt: '2026-12-08',
    approximateTime: 'Morning',
    generalLocation: 'Engineering Quad',
    locationType: 'Bench',
    latitude: 37.8722,
    longitude: -122.2591,
    custodyStatus: 'security_desk',
    contactMethod: 'in_app_only',
    status: 'active',
    duplicateOfId: null,
    isDemo: false,
    createdAt: '2026-12-08T10:00:00Z',
    updatedAt: '2026-12-08T10:00:00Z',
  };

  const publicView = sanitizePublicItem(item, 'stranger-2', 'user');
  assert.equal(publicView.confidentialAttributes, undefined);
  assert.equal(publicView.latitude, null);
  assert.equal(publicView.longitude, null);

  const ownerView = sanitizePublicItem(item, 'owner-1', 'user');
  assert.equal(ownerView.confidentialAttributes, item.confidentialAttributes);

  const adminView = sanitizePublicItem(item, 'admin-9', 'admin');
  assert.equal(adminView.confidentialAttributes, item.confidentialAttributes);
});

test('verification evaluation never auto-confirms human approval and scores accurate answers provisionally', () => {
  const confidential = 'Inside has a transit card ending in 4921, student gym pass, and a folded polaroid photo of a golden retriever.';
  const questions = buildFallbackQuestions(confidential, 'Brown Leather Wallet', 'Bags & Wallets');
  assert.ok(questions.length >= 3 && questions.length <= 5);

  const goodEval = evaluateAnswersHeuristically(confidential, questions, {
    q1: 'Transit card ending 4921 inside sleeve',
    q2: 'Student gym pass and folded polaroid photo of golden retriever',
    q3: 'Small crease on inner fold near transit card',
    q4: 'Polaroid photo of retriever and transit card 4921',
  });

  assert.equal(goodEval.recommendedStatus, 'provisionally_verified');
  assert.notEqual(goodEval.recommendedStatus, 'confirmed_by_human');

  const badEval = evaluateAnswersHeuristically(confidential, questions, {
    q1: 'Nothing special',
    q2: "I don't know",
    q3: 'Brand new red metallic clip',
    q4: 'No photos inside',
  });
  assert.equal(badEval.recommendedStatus, 'rejected');
});

test('verification rate limit blocks after 5 attempts', () => {
  assert.equal(canSubmitVerificationAttempt(0).allowed, true);
  assert.equal(canSubmitVerificationAttempt(4).allowed, true);
  assert.equal(canSubmitVerificationAttempt(5).allowed, false);
});

test('recovery stage transitions require verification and dual human confirmation before completion', () => {
  const blockedCoord = canTransitionRecoveryStage({
    currentStage: 'answers_evaluated',
    targetStage: 'recovery_coordination_started',
    verificationStatus: 'pending',
    ownerConfirmed: false,
    finderConfirmed: false,
    actorRole: 'user',
  });
  assert.equal(blockedCoord.allowed, false);

  const blockedComplete = canTransitionRecoveryStage({
    currentStage: 'recovery_coordination_started',
    targetStage: 'recovery_completed',
    verificationStatus: 'confirmed_by_human',
    ownerConfirmed: true,
    finderConfirmed: false,
    actorRole: 'user',
  });
  assert.equal(blockedComplete.allowed, false);

  const allowedComplete = canTransitionRecoveryStage({
    currentStage: 'recovery_coordination_started',
    targetStage: 'recovery_completed',
    verificationStatus: 'confirmed_by_human',
    ownerConfirmed: true,
    finderConfirmed: true,
    actorRole: 'user',
  });
  assert.equal(allowedComplete.allowed, true);
});

test('canUserMarkItemFound enforces strict owner-only 403 and duplicate 409 rules', () => {
  // Unauthenticated caller -> 401
  const unauth = canUserMarkItemFound({
    itemOwnerId: 'user-a',
    actorUserId: null,
    reportType: 'lost',
    status: 'LOST',
  });
  assert.equal(unauth.allowed, false);
  assert.equal(unauth.httpStatus, 401);

  // Different user -> 403
  const otherUser = canUserMarkItemFound({
    itemOwnerId: 'user-a',
    actorUserId: 'user-b',
    reportType: 'lost',
    status: 'active',
  });
  assert.equal(otherUser.allowed, false);
  assert.equal(otherUser.httpStatus, 403);

  // Original owner on active lost report -> allowed
  const ownerActive = canUserMarkItemFound({
    itemOwnerId: 'user-a',
    actorUserId: 'user-a',
    reportType: 'lost',
    status: 'active',
  });
  assert.equal(ownerActive.allowed, true);
  assert.equal(ownerActive.httpStatus, 200);

  // Duplicate completion attempt -> 409
  const duplicateFound = canUserMarkItemFound({
    itemOwnerId: 'user-a',
    actorUserId: 'user-a',
    reportType: 'lost',
    status: 'FOUND',
  });
  assert.equal(duplicateFound.allowed, false);
  assert.equal(duplicateFound.httpStatus, 409);

  // Archived item cannot be marked found directly -> 400
  const archivedItem = canUserMarkItemFound({
    itemOwnerId: 'user-a',
    actorUserId: 'user-a',
    reportType: 'lost',
    status: 'ARCHIVED',
  });
  assert.equal(archivedItem.allowed, false);
  assert.equal(archivedItem.httpStatus, 400);

  assert.equal(canUserModifyItem({ itemOwnerId: 'user-a', actorUserId: 'user-a' }), true);
  assert.equal(canUserModifyItem({ itemOwnerId: 'user-a', actorUserId: 'user-b' }), false);
});

test('computeUserDashboardStats derives accurate lost-item and match metrics', () => {
  const stats = computeUserDashboardStats({
    userItems: [
      { reportType: 'lost', status: 'LOST' },
      { reportType: 'lost', status: 'matched' },
      { reportType: 'lost', status: 'FOUND' },
      { reportType: 'lost', status: 'ARCHIVED' },
      { reportType: 'found', status: 'active' },
    ],
    userMatches: [
      { status: 'pending', confidenceScore: 84 },
      { status: 'rejected', confidenceScore: 60 },
      { status: 'verifying', confidenceScore: 92 },
    ],
  });

  assert.deepEqual(stats, {
    totalLostReports: 4,
    activeReports: 2,
    potentialAiMatches: 2,
    successfullyFoundItems: 1,
  });
});

test('lostReportSchema requires customCategory when category is Other and accepts valid custom categories', () => {
  const missingCustom = lostReportSchema.safeParse({
    itemName: 'Vintage Film Camera',
    category: 'Other',
    customCategory: '',
    brand: 'Canon',
    primaryColor: 'Black',
    description: 'Manual 35mm film camera with black leatherette body and silver dial.',
    reportedAt: '2026-12-09',
    approximateTime: '02:30 PM',
    generalLocation: 'Main Quad Lawn',
  });
  assert.equal(missingCustom.success, false);

  const validCustom = lostReportSchema.safeParse({
    itemName: 'Vintage Film Camera',
    category: 'Other',
    customCategory: 'Photography Equipment',
    brand: 'Canon',
    primaryColor: 'Black',
    description: 'Manual 35mm film camera with black leatherette body and silver dial.',
    reportedAt: '2026-12-09',
    approximateTime: '02:30 PM',
    generalLocation: 'Main Quad Lawn',
  });
  assert.equal(validCustom.success, true);
});

test('isItemPubliclyDiscoverable excludes FOUND, OWNER_ARCHIVE, ARCHIVED, and hidden reports', () => {
  assert.equal(isItemPubliclyDiscoverable({ reportType: 'lost', status: 'LOST', publicVisible: true }), true);
  assert.equal(isItemPubliclyDiscoverable({ reportType: 'lost', status: 'matched', publicVisible: true }), true);
  assert.equal(isItemPubliclyDiscoverable({ reportType: 'lost', status: 'FOUND', publicVisible: true }), false);
  assert.equal(isItemPubliclyDiscoverable({ reportType: 'lost', status: 'FOUND', publicVisible: false }), false);
  assert.equal(isItemPubliclyDiscoverable({ reportType: 'lost', status: 'OWNER_ARCHIVE', publicVisible: false }), false);
  assert.equal(isItemPubliclyDiscoverable({ reportType: 'lost', status: 'ARCHIVED', publicVisible: true }), false);
  assert.equal(isItemPubliclyDiscoverable({ reportType: 'lost', status: 'LOST', publicVisible: false }), false);
  assert.equal(isItemPubliclyDiscoverable({ reportType: 'found', status: 'active', publicVisible: true }), false);
});

test('canUserDeleteItem and canUserArchiveFoundItem enforce strict ownership and lifecycle rules', () => {
  assert.equal(canUserDeleteItem({ itemOwnerId: 'u1', actorUserId: null }).httpStatus, 401);
  assert.equal(canUserDeleteItem({ itemOwnerId: 'u1', actorUserId: 'u2' }).httpStatus, 403);
  assert.equal(canUserDeleteItem({ itemOwnerId: 'u1', actorUserId: 'u1' }).allowed, true);

  assert.equal(canUserArchiveFoundItem({ itemOwnerId: 'u1', actorUserId: 'u2', status: 'FOUND' }).httpStatus, 403);
  assert.equal(canUserArchiveFoundItem({ itemOwnerId: 'u1', actorUserId: 'u1', status: 'LOST' }).httpStatus, 400);
  assert.equal(canUserArchiveFoundItem({ itemOwnerId: 'u1', actorUserId: 'u1', status: 'OWNER_ARCHIVE' }).httpStatus, 409);
  assert.equal(canUserArchiveFoundItem({ itemOwnerId: 'u1', actorUserId: 'u1', status: 'FOUND' }).allowed, true);
});

test('isEligibleForScheduledCleanup detects uncleaned FOUND items and leaves active LOST items alone', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  assert.equal(
    isEligibleForScheduledCleanup({ status: 'LOST', publicVisible: true, publicCleanedAt: null, updatedAt: '2026-12-08T12:00:00Z' }, now),
    false
  );
  assert.equal(
    isEligibleForScheduledCleanup({ status: 'FOUND', publicVisible: true, publicCleanedAt: null, foundAt: '2026-12-10T11:30:00Z', updatedAt: '2026-12-10T11:30:00Z' }, now),
    true
  );
  assert.equal(
    isEligibleForScheduledCleanup({ status: 'FOUND', publicVisible: false, publicCleanedAt: '2026-12-10T11:31:00Z', foundAt: '2026-12-10T11:30:00Z', updatedAt: '2026-12-10T11:30:00Z' }, now),
    false
  );
});
