import crypto from 'node:crypto';
import { z } from 'zod';
import { db, mapItemRow, mapMatchRow, mapRecoveryRow, mapVerificationRow } from '../db.ts';
import {
  analyzeItemWithGemini,
  evaluateVerificationAnswersAI,
  generateDetectiveQuestions,
  generateItemEmbedding,
  generateRecoverySummary,
} from '../ai/geminiService.ts';
import {
  calculateCandidateMatch,
  detectPotentialDuplicates,
} from '../../lib/matching/engine.ts';
import {
  canTransitionRecoveryStage,
  sanitizePublicItem,
} from '../../lib/verification/evaluator.ts';
import { decryptSensitiveJson, recordAuditLog } from '../security.ts';
import type {
  ItemReport,
  MatchRecord,
  NotificationItem,
  RecoveryStage,
  TimelineEntry,
} from '../../types/reclaim.ts';

function logAgentAction(params: {
  recoveryCaseId?: string | null;
  action: string;
  inputSummary: string;
  outputSummary: string;
  executionStatus: 'success' | 'blocked' | 'fallback' | 'error';
}): void {
  db.prepare(
    'INSERT INTO agent_logs (id, recovery_case_id, action, input_summary, output_summary, execution_status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    crypto.randomUUID(),
    params.recoveryCaseId ?? null,
    params.action,
    params.inputSummary.slice(0, 300),
    params.outputSummary.slice(0, 400),
    params.executionStatus,
    new Date().toISOString()
  );
}

// Controlled Tool 1: analyze_item_report
export async function toolAnalyzeItemReport(itemId: string) {
  const schema = z.string().min(1);
  schema.parse(itemId);

  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
  if (!row) throw new Error('Item not found');
  const item = mapItemRow(row);

  const analysis = await analyzeItemWithGemini({
    itemName: item.itemName,
    category: item.category,
    brand: item.brand,
    primaryColor: item.primaryColor,
    secondaryColor: item.secondaryColor,
    description: item.description,
    distinctiveFeatures: item.distinctiveFeatures,
    imageUrls: item.imageUrls,
  });

  const embeddingText = [
    item.itemName,
    item.category,
    item.brand,
    item.primaryColor,
    item.description,
    item.distinctiveFeatures,
    analysis.summary,
  ].join(' ');
  const embedding = await generateItemEmbedding(embeddingText);

  const now = new Date().toISOString();
  db.prepare(
    "UPDATE items SET ai_analysis_json = ?, embedding_json = ?, status = CASE WHEN status IN ('active', 'LOST') THEN 'investigating' ELSE status END, updated_at = ? WHERE id = ?"
  ).run(
    JSON.stringify(analysis),
    embedding ? JSON.stringify(embedding) : null,
    now,
    itemId
  );

  // Flag potential duplicates for same user
  const allRows = db.prepare('SELECT * FROM items WHERE owner_id = ?').all(item.ownerId);
  const duplicates = detectPotentialDuplicates(
    item,
    allRows.map((r) => mapItemRow(r))
  );
  if (duplicates.length > 0 && !item.duplicateOfId) {
    db.prepare('UPDATE items SET duplicate_of_id = ? WHERE id = ?').run(duplicates[0].id, item.id);
    await toolSendUserNotification({
      userId: item.ownerId,
      title: 'Possible duplicate report detected',
      message: `Your report "${item.itemName}" closely resembles "${duplicates[0].itemName}" (${duplicates[0].referenceCode}). Review and merge if it is the same item.`,
      type: 'case_update',
      deepLink: '/dashboard?tab=lost',
    });
  }

  logAgentAction({
    action: 'analyze_item_report()',
    inputSummary: `Item ${item.referenceCode} (${item.itemName})`,
    outputSummary: `Extracted ${analysis.objectType} (${analysis.mainColor}) via ${analysis.aiSource}`,
    executionStatus: analysis.aiSource === 'gemini' ? 'success' : 'fallback',
  });

  return { analysis, hasEmbedding: Boolean(embedding), duplicates: duplicates.length };
}

// Controlled Tool 2 & 3: search_candidate_matches + calculate_match_confidence
export async function toolSearchAndScoreMatches(itemId: string): Promise<MatchRecord[]> {
  z.string().min(1).parse(itemId);
  const sourceRow = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
  if (!sourceRow) throw new Error('Item not found');
  const sourceItem = mapItemRow(sourceRow, true);

  // Stop generating match recommendations once an item is FOUND, archived, or hidden from public discovery
  if (
    ['FOUND', 'OWNER_ARCHIVE', 'ARCHIVED', 'recovered', 'closed', 'duplicate_merged', 'flagged'].includes(sourceItem.status) ||
    sourceItem.publicVisible === false
  ) {
    return [];
  }

  const oppositeType = sourceItem.reportType === 'lost' ? 'found' : 'lost';
  const candidateRows = db
    .prepare(
      "SELECT * FROM items WHERE report_type = ? AND public_visible = 1 AND status NOT IN ('FOUND', 'OWNER_ARCHIVE', 'ARCHIVED', 'recovered', 'closed', 'duplicate_merged', 'flagged') AND owner_id != ?"
    )
    .all(oppositeType, sourceItem.ownerId);

  const createdOrUpdated: MatchRecord[] = [];
  const now = new Date().toISOString();

  for (const row of candidateRows) {
    const candidate = mapItemRow(row, true);
    const lostItem = sourceItem.reportType === 'lost' ? sourceItem : candidate;
    const foundItem = sourceItem.reportType === 'found' ? sourceItem : candidate;

    const result = calculateCandidateMatch(lostItem, foundItem);

    // Only save eligible match candidates (>= 50 confidence)
    if (result.confidenceScore < 50) continue;

    const existing = db
      .prepare('SELECT * FROM matches WHERE lost_item_id = ? AND found_item_id = ?')
      .get(lostItem.id, foundItem.id);

    if (existing) {
      db.prepare(
        `UPDATE matches SET confidence_score = ?, classification = ?, matching_attributes_json = ?,
         conflicting_attributes_json = ?, missing_information_json = ?, explanation = ?,
         recommended_action = ?, signal_breakdown_json = ?, updated_at = ? WHERE id = ?`
      ).run(
        result.confidenceScore,
        result.classification,
        JSON.stringify(result.matchingAttributes),
        JSON.stringify(result.conflictingAttributes),
        JSON.stringify(result.missingInformation),
        result.explanation,
        result.recommendedAction,
        JSON.stringify(result.signalBreakdown),
        now,
        String(existing.id)
      );
      const updated = mapMatchRow(
        db.prepare('SELECT * FROM matches WHERE id = ?').get(String(existing.id))!
      );
      createdOrUpdated.push(updated);
    } else {
      const matchId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO matches (
          id, lost_item_id, found_item_id, confidence_score, classification,
          matching_attributes_json, conflicting_attributes_json, missing_information_json,
          explanation, recommended_action, signal_breakdown_json, status, is_demo, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)`
      ).run(
        matchId,
        lostItem.id,
        foundItem.id,
        result.confidenceScore,
        result.classification,
        JSON.stringify(result.matchingAttributes),
        JSON.stringify(result.conflictingAttributes),
        JSON.stringify(result.missingInformation),
        result.explanation,
        result.recommendedAction,
        JSON.stringify(result.signalBreakdown),
        now,
        now
      );

      db.prepare("UPDATE items SET status = 'matched', updated_at = ? WHERE id IN (?, ?)").run(
        now,
        lostItem.id,
        foundItem.id
      );

      const newMatch = mapMatchRow(db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId)!);
      createdOrUpdated.push(newMatch);

      // Notify both owner and finder
      await toolSendUserNotification({
        userId: lostItem.ownerId,
        title: `${result.classification} (${result.confidenceScore}%)`,
        message: `FINDIGO found a ${result.classification.toLowerCase()} for your lost "${lostItem.itemName}". Review evidence and verify ownership.`,
        type: 'new_potential_match',
        relatedCaseId: matchId,
        deepLink: `/dashboard?tab=matches&match=${matchId}`,
      });

      await toolSendUserNotification({
        userId: foundItem.ownerId,
        title: `Match candidate for found "${foundItem.itemName}"`,
        message: `A lost item report matched at ${result.confidenceScore}% confidence. Confidential attributes remain hidden until verification.`,
        type: 'new_potential_match',
        relatedCaseId: matchId,
        deepLink: `/dashboard?tab=matches&match=${matchId}`,
      });
    }
  }

  logAgentAction({
    action: 'search_candidate_matches() + calculate_match_confidence()',
    inputSummary: `Evaluated ${candidateRows.length} opposite-type reports for ${sourceItem.referenceCode}`,
    outputSummary: `Identified ${createdOrUpdated.length} eligible match candidate(s) >= 50% confidence`,
    executionStatus: 'success',
  });

  return createdOrUpdated;
}

// Controlled Tool 4 & 6: generate_verification_questions + create_recovery_case
export async function toolStartVerificationAndRecovery(matchId: string, actorUserId: string) {
  z.string().min(1).parse(matchId);
  const matchRow = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  if (!matchRow) throw new Error('Match record not found');
  const match = mapMatchRow(matchRow);

  const lostRow = db.prepare('SELECT * FROM items WHERE id = ?').get(match.lostItemId);
  const foundRow = db.prepare('SELECT * FROM items WHERE id = ?').get(match.foundItemId);
  if (!lostRow || !foundRow) throw new Error('Linked item reports missing');

  const lostItem = mapItemRow(lostRow);
  const foundItem = mapItemRow(foundRow);

  if (
    ['FOUND', 'OWNER_ARCHIVE', 'ARCHIVED', 'recovered', 'closed'].includes(lostItem.status) ||
    ['FOUND', 'OWNER_ARCHIVE', 'ARCHIVED', 'recovered', 'closed'].includes(foundItem.status)
  ) {
    throw new Error('This item has already been recovered or archived; verification cannot be started.');
  }

  // Only involved parties or admin can initiate verification
  const actorRow = db.prepare('SELECT role FROM profiles WHERE id = ?').get(actorUserId);
  const isAdmin = actorRow?.role === 'admin';
  if (actorUserId !== lostItem.ownerId && actorUserId !== foundItem.ownerId && !isAdmin) {
    throw new Error('Unauthorized to initiate verification for this match');
  }

  // Check if verification case already exists
  const existingVer = db
    .prepare('SELECT * FROM verification_cases WHERE match_id = ?')
    .get(matchId);

  let recoveryCaseId: string;
  const existingRec = db.prepare('SELECT * FROM recovery_cases WHERE match_id = ?').get(matchId);
  const now = new Date().toISOString();

  if (existingRec) {
    recoveryCaseId = String(existingRec.id);
  } else {
    recoveryCaseId = crypto.randomUUID();
    const caseRef = `CASE-${Math.floor(100000 + Math.random() * 899999)}`;
    const initialTimeline: TimelineEntry[] = [
      {
        stage: 'report_submitted',
        label: 'Report Submitted',
        actor: 'Owner & Finder',
        note: `Lost (${lostItem.referenceCode}) and Found (${foundItem.referenceCode}) reports filed.`,
        timestamp: lostItem.createdAt,
      },
      {
        stage: 'ai_investigation_started',
        label: 'AI Investigation Started',
        actor: 'FINDIGO Investigation Engine',
        note: 'Extracted structured visual and semantic attributes.',
        timestamp: foundItem.createdAt,
      },
      {
        stage: 'potential_match_discovered',
        label: 'Potential Match Discovered',
        actor: 'Hybrid Matching Engine',
        note: `${match.classification} at ${match.confidenceScore}% confidence.`,
        timestamp: match.createdAt,
      },
      {
        stage: 'users_notified',
        label: 'Users Notified',
        actor: 'Notification Service',
        note: 'Both parties alerted with privacy-safe summaries.',
        timestamp: now,
      },
    ];

    const handoverGuide =
      foundItem.custodyStatus === 'security_desk'
        ? 'Item is held at a security desk. Coordinate pickup during desk hours and bring photo ID.'
        : foundItem.custodyStatus === 'authorized_office'
          ? 'Item is stored at an authorized lost-and-found office. Schedule pickup with reference ID.'
          : 'Meet in a well-lit public security lobby or campus help desk. Do not share home addresses.';

    db.prepare(
      `INSERT INTO recovery_cases (
        id, match_id, case_reference, status, timeline_json,
        owner_confirmed, finder_confirmed, safe_handover_instructions,
        case_summary, created_at, updated_at
      ) VALUES (?, ?, ?, 'users_notified', ?, 0, 0, ?, ?, ?, ?)`
    ).run(
      recoveryCaseId,
      matchId,
      caseRef,
      JSON.stringify(initialTimeline),
      handoverGuide,
      await generateRecoverySummary({
        caseReference: caseRef,
        itemName: lostItem.itemName,
        confidenceScore: match.confidenceScore,
        verificationStatus: 'pending',
        stage: 'users_notified',
      }),
      now,
      now
    );

    // Create private conversation linked to recovery case
    db.prepare('INSERT INTO conversations (id, recovery_case_id, created_at) VALUES (?, ?, ?)').run(
      crypto.randomUUID(),
      recoveryCaseId,
      now
    );

    logAgentAction({
      recoveryCaseId,
      action: 'create_recovery_case()',
      inputSummary: `Match ${matchId} (${match.confidenceScore}%)`,
      outputSummary: `Created recovery case ${caseRef} and private conversation channel`,
      executionStatus: 'success',
    });
  }

  if (existingVer) {
    return {
      verificationCase: mapVerificationRow(existingVer),
      recoveryCase: mapRecoveryRow(
        db.prepare('SELECT * FROM recovery_cases WHERE id = ?').get(recoveryCaseId)!
      ),
    };
  }

  // Generate questions from the FOUND item's confidential attributes (never exposed in question text)
  const { questions, aiSource } = await generateDetectiveQuestions(foundItem);

  const verId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO verification_cases (
      id, match_id, claimant_id, questions_json, verification_status,
      attempt_count, max_attempts, owner_confirmed, finder_confirmed, created_at, updated_at
    ) VALUES (?, ?, ?, ?, 'pending', 0, 5, 0, 0, ?, ?)`
  ).run(verId, matchId, lostItem.ownerId, JSON.stringify(questions), now, now);

  db.prepare("UPDATE matches SET status = 'verifying', updated_at = ? WHERE id = ?").run(
    now,
    matchId
  );

  // Advance recovery case timeline to ownership_questions_generated
  const recRow = db.prepare('SELECT * FROM recovery_cases WHERE id = ?').get(recoveryCaseId)!;
  const rec = mapRecoveryRow(recRow);
  const timeline = [
    ...rec.timeline,
    {
      stage: 'ownership_questions_generated' as RecoveryStage,
      label: 'Ownership Questions Generated',
      actor: 'FINDIGO Detective Agent',
      note: `Generated ${questions.length} private verification questions (${aiSource}).`,
      timestamp: now,
    },
  ];
  db.prepare(
    "UPDATE recovery_cases SET status = 'ownership_questions_generated', timeline_json = ?, updated_at = ? WHERE id = ?"
  ).run(JSON.stringify(timeline), now, recoveryCaseId);

  await toolSendUserNotification({
    userId: lostItem.ownerId,
    title: 'Ownership verification questions ready',
    message: `Answer ${questions.length} verification questions for "${lostItem.itemName}" to prove ownership.`,
    type: 'verification_requested',
    relatedCaseId: recoveryCaseId,
    deepLink: `/dashboard?tab=verification&case=${verId}`,
  });

  logAgentAction({
    recoveryCaseId,
    action: 'generate_verification_questions()',
    inputSummary: `Found report ${foundItem.referenceCode}`,
    outputSummary: `Generated ${questions.length} confidential verification questions (${aiSource})`,
    executionStatus: aiSource === 'gemini' ? 'success' : 'fallback',
  });

  recordAuditLog(actorUserId, 'VERIFICATION_STARTED', 'verification_case', verId, `Match ${matchId}`);

  return {
    verificationCase: mapVerificationRow(
      db.prepare('SELECT * FROM verification_cases WHERE id = ?').get(verId)!
    ),
    recoveryCase: mapRecoveryRow(
      db.prepare('SELECT * FROM recovery_cases WHERE id = ?').get(recoveryCaseId)!
    ),
  };
}

// Controlled Tool 5: evaluate_verification_answers
export async function toolEvaluateVerificationAnswers(params: {
  verificationCaseId: string;
  claimantUserId: string;
  answers: Record<string, string>;
  encryptedAnswers: string;
}) {
  const verRow = db
    .prepare('SELECT * FROM verification_cases WHERE id = ?')
    .get(params.verificationCaseId);
  if (!verRow) throw new Error('Verification case not found');
  const ver = mapVerificationRow(verRow);

  if (ver.claimantId !== params.claimantUserId) {
    throw new Error('Only the designated claimant can submit answers for this verification case');
  }

  const matchRow = db.prepare('SELECT * FROM matches WHERE id = ?').get(ver.matchId);
  if (!matchRow) throw new Error('Match not found');
  const match = mapMatchRow(matchRow);

  const foundRow = db.prepare('SELECT * FROM items WHERE id = ?').get(match.foundItemId);
  const lostRow = db.prepare('SELECT * FROM items WHERE id = ?').get(match.lostItemId);
  if (!foundRow || !lostRow) throw new Error('Items not found');
  const foundItem = mapItemRow(foundRow);
  const lostItem = mapItemRow(lostRow);

  const evaluation = await evaluateVerificationAnswersAI(
    foundItem.confidentialAttributes ?? '',
    ver.questions,
    params.answers
  );

  const now = new Date().toISOString();
  const nextAttempt = ver.attemptCount + 1;

  db.prepare(
    `UPDATE verification_cases
     SET encrypted_answers = ?, evaluation_json = ?, verification_status = ?,
         attempt_count = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    params.encryptedAnswers,
    JSON.stringify(evaluation),
    evaluation.recommendedStatus,
    nextAttempt,
    now,
    ver.id
  );

  const recRow = db.prepare('SELECT * FROM recovery_cases WHERE match_id = ?').get(match.id);
  if (recRow) {
    const rec = mapRecoveryRow(recRow);
    const updatedTimeline: TimelineEntry[] = [
      ...rec.timeline,
      {
        stage: 'claimant_submitted_answers',
        label: 'Claimant Submitted Answers',
        actor: 'Claimant',
        note: `Submitted encrypted answers (attempt ${nextAttempt}/${ver.maxAttempts}).`,
        timestamp: now,
      },
      {
        stage: 'answers_evaluated',
        label: 'Answers Evaluated',
        actor: 'FINDIGO Verification Evaluator',
        note: `Assessment: ${evaluation.recommendedStatus.replace(/_/g, ' ')} (${evaluation.overallScore}%).`,
        timestamp: now,
      },
    ];

    let nextStage: RecoveryStage = 'answers_evaluated';
    if (evaluation.recommendedStatus === 'provisionally_verified') {
      nextStage = 'human_confirmation_requested';
      updatedTimeline.push({
        stage: 'human_confirmation_requested',
        label: 'Human Confirmation Requested',
        actor: 'FINDIGO Recovery Agent',
        note: 'Awaiting explicit human confirmation from finder/owner before releasing custody.',
        timestamp: now,
      });
    }

    db.prepare(
      'UPDATE recovery_cases SET status = ?, timeline_json = ?, updated_at = ? WHERE id = ?'
    ).run(nextStage, JSON.stringify(updatedTimeline), now, rec.id);

    await toolSendUserNotification({
      userId: foundItem.ownerId,
      title: 'Verification response received',
      message: `Claimant answered verification questions for "${foundItem.itemName}" (${evaluation.overallScore}% alignment). Review and confirm.`,
      type: 'verification_response_received',
      relatedCaseId: rec.id,
      deepLink: `/dashboard?tab=verification&case=${ver.id}`,
    });

    await toolSendUserNotification({
      userId: lostItem.ownerId,
      title: `Verification status: ${evaluation.recommendedStatus.replace(/_/g, ' ')}`,
      message: evaluation.rationale,
      type: 'case_update',
      relatedCaseId: rec.id,
      deepLink: `/dashboard?tab=verification&case=${ver.id}`,
    });

    logAgentAction({
      recoveryCaseId: rec.id,
      action: 'evaluate_verification_answers()',
      inputSummary: `Verification case ${ver.id} (attempt ${nextAttempt})`,
      outputSummary: `Status -> ${evaluation.recommendedStatus} (${evaluation.overallScore}%) via ${evaluation.aiSource}`,
      executionStatus: evaluation.aiSource === 'gemini' ? 'success' : 'fallback',
    });
  }

  return mapVerificationRow(
    db.prepare('SELECT * FROM verification_cases WHERE id = ?').get(ver.id)!
  );
}

// Controlled Tool 7: send_user_notification
export async function toolSendUserNotification(input: {
  userId: string;
  title: string;
  message: string;
  type: NotificationItem['type'];
  relatedCaseId?: string | null;
  deepLink?: string;
}) {
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO notifications (id, user_id, title, message, type, related_case_id, deep_link, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.userId,
    input.title,
    input.message,
    input.type,
    input.relatedCaseId ?? null,
    input.deepLink ?? '/dashboard',
    new Date().toISOString()
  );
  return id;
}

// Controlled Tool 8 & 9: update_recovery_status + generate_case_summary (with human confirmation gate)
export async function toolUpdateRecoveryStage(params: {
  recoveryCaseId: string;
  targetStage: RecoveryStage;
  actorId: string;
  actorRole: 'user' | 'admin';
  note?: string;
}) {
  const recRow = db.prepare('SELECT * FROM recovery_cases WHERE id = ?').get(params.recoveryCaseId);
  if (!recRow) throw new Error('Recovery case not found');
  const rec = mapRecoveryRow(recRow);

  const matchRow = db.prepare('SELECT * FROM matches WHERE id = ?').get(rec.matchId);
  if (!matchRow) throw new Error('Match not found');
  const match = mapMatchRow(matchRow);

  const lostItem = mapItemRow(db.prepare('SELECT * FROM items WHERE id = ?').get(match.lostItemId)!);
  const foundItem = mapItemRow(db.prepare('SELECT * FROM items WHERE id = ?').get(match.foundItemId)!);

  if (
    params.actorRole !== 'admin' &&
    params.actorId !== lostItem.ownerId &&
    params.actorId !== foundItem.ownerId
  ) {
    throw new Error('Not authorized to modify this recovery case');
  }

  const verRow = db.prepare('SELECT * FROM verification_cases WHERE match_id = ?').get(match.id);
  const ver = verRow ? mapVerificationRow(verRow) : null;

  const check = canTransitionRecoveryStage({
    currentStage: rec.status,
    targetStage: params.targetStage,
    verificationStatus: ver?.verificationStatus ?? 'pending',
    ownerConfirmed: rec.ownerConfirmed,
    finderConfirmed: rec.finderConfirmed,
    actorRole: params.actorRole,
  });

  if (!check.allowed) {
    logAgentAction({
      recoveryCaseId: rec.id,
      action: 'update_recovery_status()',
      inputSummary: `Requested ${rec.status} -> ${params.targetStage}`,
      outputSummary: `Blocked by human-in-the-loop gate: ${check.reason}`,
      executionStatus: 'blocked',
    });
    throw new Error(check.reason || 'Transition blocked');
  }

  const now = new Date().toISOString();
  const stageLabelMap: Record<RecoveryStage, string> = {
    report_submitted: 'Report Submitted',
    ai_investigation_started: 'AI Investigation Started',
    potential_match_discovered: 'Potential Match Discovered',
    users_notified: 'Users Notified',
    ownership_questions_generated: 'Ownership Questions Generated',
    claimant_submitted_answers: 'Claimant Submitted Answers',
    answers_evaluated: 'Answers Evaluated',
    human_confirmation_requested: 'Human Confirmation Requested',
    recovery_coordination_started: 'Recovery Coordination Started',
    recovery_completed: 'Recovery Completed',
    case_archived: 'Case Archived',
  };

  const timeline: TimelineEntry[] = [
    ...rec.timeline,
    {
      stage: params.targetStage,
      label: stageLabelMap[params.targetStage],
      actor: params.actorRole === 'admin' ? 'Administrator' : 'Case Participant',
      note: params.note || `Stage updated to ${stageLabelMap[params.targetStage]}.`,
      timestamp: now,
    },
  ];

  const completedAt =
    params.targetStage === 'recovery_completed' ? now : rec.completedAt;

  const summary = await generateRecoverySummary({
    caseReference: rec.caseReference,
    itemName: lostItem.itemName,
    confidenceScore: match.confidenceScore,
    verificationStatus: ver?.verificationStatus ?? 'confirmed_by_human',
    stage: params.targetStage,
  });

  db.prepare(
    `UPDATE recovery_cases
     SET status = ?, timeline_json = ?, case_summary = ?, completed_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(params.targetStage, JSON.stringify(timeline), summary, completedAt, now, rec.id);

  if (params.targetStage === 'recovery_completed') {
    db.prepare("UPDATE matches SET status = 'recovered', updated_at = ? WHERE id = ?").run(now, match.id);
    db.prepare("UPDATE items SET status = 'recovered', found_at = COALESCE(found_at, ?), updated_at = ? WHERE id IN (?, ?)").run(
      now,
      now,
      lostItem.id,
      foundItem.id
    );
  }

  const notifType =
    params.targetStage === 'recovery_completed'
      ? 'recovery_completed'
      : params.targetStage === 'recovery_coordination_started'
        ? 'recovery_coordination_started'
        : 'case_update';

  for (const uid of [lostItem.ownerId, foundItem.ownerId]) {
    await toolSendUserNotification({
      userId: uid,
      title: `${rec.caseReference}: ${stageLabelMap[params.targetStage]}`,
      message: params.note || `Case status updated to ${stageLabelMap[params.targetStage]}.`,
      type: notifType,
      relatedCaseId: rec.id,
      deepLink: `/dashboard?tab=recovery&case=${rec.id}`,
    });
  }

  logAgentAction({
    recoveryCaseId: rec.id,
    action: 'update_recovery_status() + generate_case_summary()',
    inputSummary: `Stage ${rec.status} -> ${params.targetStage}`,
    outputSummary: summary,
    executionStatus: 'success',
  });

  recordAuditLog(params.actorId, 'RECOVERY_STAGE_UPDATED', 'recovery_case', rec.id, params.targetStage);

  return mapRecoveryRow(db.prepare('SELECT * FROM recovery_cases WHERE id = ?').get(rec.id)!);
}

export function getPublicItemForViewer(item: ItemReport, viewerId?: string, viewerRole?: string) {
  return sanitizePublicItem(item, viewerId, viewerRole);
}

export function getDecryptedAnswersForAuthorizedReviewer(
  encryptedAnswers: string | null | undefined
): Record<string, string> | null {
  if (!encryptedAnswers) return null;
  return decryptSensitiveJson<Record<string, string>>(encryptedAnswers);
}
