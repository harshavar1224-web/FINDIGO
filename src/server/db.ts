import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AgentLogEntry,
  AiAnalysisResult,
  AuditLogEntry,
  ItemReport,
  MatchRecord,
  MatchSignalBreakdown,
  NotificationItem,
  RecoveryActivityItem,
  RecoveryCaseView,
  TimelineEntry,
  UserProfile,
  VerificationCaseView,
  VerificationEvaluation,
  VerificationQuestion,
} from '../types/reclaim.ts';

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'reclaim.db');

function openDatabaseWithWalRecovery(targetPath: string): DatabaseSync {
  let instance = new DatabaseSync(targetPath);
  try {
    instance.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    return instance;
  } catch (err) {
    try {
      instance.close();
    } catch {
      // ignore close error
    }
    for (const suffix of ['-wal', '-shm']) {
      try {
        if (fs.existsSync(`${targetPath}${suffix}`)) {
          fs.unlinkSync(`${targetPath}${suffix}`);
        }
      } catch {
        // ignore unlink error
      }
    }
    instance = new DatabaseSync(targetPath);
    instance.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    return instance;
  }
}

export const db = openDatabaseWithWalRecovery(dbPath);

db.exec(`

  CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    avatar_url TEXT,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    contact_preference TEXT NOT NULL DEFAULT 'in_app_only',
    show_overview INTEGER NOT NULL DEFAULT 0,
    is_suspended INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS password_resets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    reference_code TEXT NOT NULL UNIQUE,
    owner_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    report_type TEXT NOT NULL CHECK (report_type IN ('lost', 'found')),
    item_name TEXT NOT NULL,
    category TEXT NOT NULL,
    custom_category TEXT NOT NULL DEFAULT '',
    brand TEXT NOT NULL DEFAULT 'Unknown',
    primary_color TEXT NOT NULL,
    secondary_color TEXT NOT NULL DEFAULT '',
    item_type TEXT NOT NULL DEFAULT '',
    model_info TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL,
    distinctive_features TEXT NOT NULL DEFAULT '',
    confidential_attributes TEXT NOT NULL DEFAULT '',
    image_urls_json TEXT NOT NULL DEFAULT '[]',
    ai_analysis_json TEXT,
    embedding_json TEXT,
    reported_at TEXT NOT NULL,
    approximate_time TEXT NOT NULL DEFAULT '',
    general_location TEXT NOT NULL,
    location_type TEXT NOT NULL DEFAULT '',
    latitude REAL,
    longitude REAL,
    formatted_address TEXT NOT NULL DEFAULT '',
    place_name TEXT NOT NULL DEFAULT '',
    street TEXT NOT NULL DEFAULT '',
    area TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    district TEXT NOT NULL DEFAULT '',
    state TEXT NOT NULL DEFAULT '',
    postal_code TEXT NOT NULL DEFAULT '',
    country TEXT NOT NULL DEFAULT '',
    location_selected_at TEXT,
    custody_status TEXT NOT NULL,
    reward_note TEXT,
    contact_method TEXT NOT NULL DEFAULT 'in_app_only',
    status TEXT NOT NULL DEFAULT 'active',
    public_visible INTEGER NOT NULL DEFAULT 1,
    found_at TEXT,
    archived_at TEXT,
    public_cleaned_at TEXT,
    search_index_text TEXT NOT NULL DEFAULT '',
    duplicate_of_id TEXT,
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_items_owner ON items(owner_id);
  CREATE INDEX IF NOT EXISTS idx_items_type_cat ON items(report_type, category);
  CREATE INDEX IF NOT EXISTS idx_items_status ON items(status);

  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    lost_item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    found_item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    confidence_score INTEGER NOT NULL,
    classification TEXT NOT NULL,
    matching_attributes_json TEXT NOT NULL DEFAULT '[]',
    conflicting_attributes_json TEXT NOT NULL DEFAULT '[]',
    missing_information_json TEXT NOT NULL DEFAULT '[]',
    explanation TEXT NOT NULL,
    recommended_action TEXT NOT NULL,
    signal_breakdown_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    is_demo INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(lost_item_id, found_item_id)
  );

  CREATE INDEX IF NOT EXISTS idx_matches_lost ON matches(lost_item_id);
  CREATE INDEX IF NOT EXISTS idx_matches_found ON matches(found_item_id);
  CREATE INDEX IF NOT EXISTS idx_matches_score ON matches(confidence_score DESC);

  CREATE TABLE IF NOT EXISTS verification_cases (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL UNIQUE REFERENCES matches(id) ON DELETE CASCADE,
    claimant_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    questions_json TEXT NOT NULL DEFAULT '[]',
    encrypted_answers TEXT,
    evaluation_json TEXT,
    verification_status TEXT NOT NULL DEFAULT 'pending',
    attempt_count INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 5,
    owner_confirmed INTEGER NOT NULL DEFAULT 0,
    finder_confirmed INTEGER NOT NULL DEFAULT 0,
    reviewed_by TEXT REFERENCES profiles(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS recovery_cases (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL UNIQUE REFERENCES matches(id) ON DELETE CASCADE,
    case_reference TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'report_submitted',
    timeline_json TEXT NOT NULL DEFAULT '[]',
    owner_confirmed INTEGER NOT NULL DEFAULT 0,
    finder_confirmed INTEGER NOT NULL DEFAULT 0,
    safe_handover_instructions TEXT NOT NULL DEFAULT '',
    case_summary TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    type TEXT NOT NULL,
    related_case_id TEXT,
    deep_link TEXT NOT NULL DEFAULT '/dashboard',
    read_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    recovery_case_id TEXT NOT NULL UNIQUE REFERENCES recovery_cases(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    sender_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    read_by_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at ASC);

  CREATE TABLE IF NOT EXISTS agent_logs (
    id TEXT PRIMARY KEY,
    recovery_case_id TEXT,
    action TEXT NOT NULL,
    input_summary TEXT NOT NULL,
    output_summary TEXT NOT NULL,
    execution_status TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor_id TEXT,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS processing_jobs (
    id TEXT PRIMARY KEY,
    job_type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS recovery_activities (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    action TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_recovery_activities_user ON recovery_activities(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS ai_analysis_cache (
    image_hash TEXT PRIMARY KEY,
    result_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  -- FINDIGO CONNECT: End-to-End Encrypted Finder-to-Owner Recovery System
  CREATE TABLE IF NOT EXISTS user_devices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    device_label TEXT NOT NULL,
    identity_dh_pub TEXT NOT NULL,
    identity_sig_pub TEXT NOT NULL,
    signed_prekey_pub TEXT NOT NULL,
    signed_prekey_sig TEXT NOT NULL,
    signed_prekey_id INTEGER NOT NULL DEFAULT 1,
    one_time_prekeys_json TEXT NOT NULL DEFAULT '[]',
    fingerprint TEXT NOT NULL,
    revoked_at TEXT,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_user_devices_user ON user_devices(user_id, revoked_at);

  CREATE TABLE IF NOT EXISTS connect_conversations (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    finder_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    owner_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending_owner'
      CHECK (status IN ('pending_owner', 'active', 'declined', 'closed', 'blocked', 'recovered')),
    owner_accepted_at TEXT,
    declined_at TEXT,
    closed_at TEXT,
    blocked_by TEXT REFERENCES profiles(id),
    verification_status TEXT NOT NULL DEFAULT 'not_started'
      CHECK (verification_status IN ('not_started', 'question_asked', 'evidence_submitted', 'confirmed', 'rejected')),
    recovery_status TEXT NOT NULL DEFAULT 'coordinating'
      CHECK (recovery_status IN ('coordinating', 'handover_proposed', 'handover_accepted', 'handed_over', 'owner_confirmed', 'closed')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(item_id, finder_id, owner_id)
  );

  CREATE INDEX IF NOT EXISTS idx_connect_conv_finder ON connect_conversations(finder_id, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_connect_conv_owner ON connect_conversations(owner_id, updated_at DESC);

  CREATE TABLE IF NOT EXISTS connect_messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES connect_conversations(id) ON DELETE CASCADE,
    sender_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    sender_device_id TEXT NOT NULL,
    message_kind TEXT NOT NULL CHECK (message_kind IN ('system', 'chat', 'verification', 'location', 'handover')),
    system_event TEXT,
    ciphertext_b64 TEXT NOT NULL,
    iv_b64 TEXT NOT NULL,
    wrapped_keys_json TEXT NOT NULL DEFAULT '{}',
    sender_sig_b64 TEXT NOT NULL DEFAULT '',
    seq_num INTEGER NOT NULL DEFAULT 0,
    reply_to_id TEXT,
    attachment_id TEXT,
    location_session_id TEXT,
    edited_at TEXT,
    edit_history_json TEXT NOT NULL DEFAULT '[]',
    deleted_scope TEXT CHECK (deleted_scope IN ('sender', 'everyone')),
    deleted_by TEXT,
    deleted_at TEXT,
    hidden_for_json TEXT NOT NULL DEFAULT '[]',
    reactions_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_connect_messages_conv ON connect_messages(conversation_id, created_at ASC);

  CREATE TABLE IF NOT EXISTS connect_receipts (
    message_id TEXT NOT NULL REFERENCES connect_messages(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    delivered_at TEXT,
    read_at TEXT,
    PRIMARY KEY (message_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS connect_attachments (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES connect_conversations(id) ON DELETE CASCADE,
    uploader_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    storage_name TEXT NOT NULL UNIQUE,
    ciphertext_bytes INTEGER NOT NULL,
    ciphertext_sha256 TEXT NOT NULL,
    media_class TEXT NOT NULL CHECK (media_class IN ('image', 'video', 'audio', 'document')),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS connect_location_sessions (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES connect_conversations(id) ON DELETE CASCADE,
    sender_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    mode TEXT NOT NULL CHECK (mode IN ('snapshot', 'live')),
    duration_minutes INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'stopped', 'expired')),
    latest_envelope_json TEXT NOT NULL,
    started_at TEXT NOT NULL,
    expires_at TEXT,
    stopped_at TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_connect_location_conv ON connect_location_sessions(conversation_id, status);

  CREATE TABLE IF NOT EXISTS connect_verifications (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES connect_conversations(id) ON DELETE CASCADE,
    created_by TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'question_asked'
      CHECK (status IN ('question_asked', 'evidence_submitted', 'confirmed', 'rejected')),
    question_envelope_json TEXT NOT NULL,
    evidence_envelope_json TEXT,
    decision_envelope_json TEXT,
    decided_by TEXT REFERENCES profiles(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS connect_handovers (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES connect_conversations(id) ON DELETE CASCADE,
    proposed_by TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'proposed'
      CHECK (status IN ('proposed', 'accepted', 'declined', 'handed_over', 'owner_confirmed', 'completed')),
    proposal_envelope_json TEXT NOT NULL,
    handed_over_at TEXT,
    owner_confirmed_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS connect_blocks (
    blocker_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    blocked_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    conversation_id TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY (blocker_id, blocked_id)
  );

  CREATE TABLE IF NOT EXISTS connect_reports (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES connect_conversations(id) ON DELETE CASCADE,
    reporter_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    reported_user_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    message_id TEXT,
    reason TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reviewing', 'resolved')),
    created_at TEXT NOT NULL
  );
`);

// Safe additive migration for existing SQLite databases without resetting records
const itemColumns = db.prepare('PRAGMA table_info(items)').all() as Array<{ name: string }>;
const existingColNames = new Set(itemColumns.map((col) => col.name));
const additiveCols: Array<[string, string]> = [
  ['found_at', 'TEXT'],
  ['custom_category', "TEXT NOT NULL DEFAULT ''"],
  ['item_type', "TEXT NOT NULL DEFAULT ''"],
  ['model_info', "TEXT NOT NULL DEFAULT ''"],
  ['material', "TEXT NOT NULL DEFAULT ''"],
  ['public_visible', 'INTEGER NOT NULL DEFAULT 1'],
  ['archived_at', 'TEXT'],
  ['public_cleaned_at', 'TEXT'],
  ['search_index_text', "TEXT NOT NULL DEFAULT ''"],
  ['formatted_address', "TEXT NOT NULL DEFAULT ''"],
  ['place_name', "TEXT NOT NULL DEFAULT ''"],
  ['street', "TEXT NOT NULL DEFAULT ''"],
  ['area', "TEXT NOT NULL DEFAULT ''"],
  ['city', "TEXT NOT NULL DEFAULT ''"],
  ['district', "TEXT NOT NULL DEFAULT ''"],
  ['state', "TEXT NOT NULL DEFAULT ''"],
  ['postal_code', "TEXT NOT NULL DEFAULT ''"],
  ['country', "TEXT NOT NULL DEFAULT ''"],
  ['location_selected_at', 'TEXT'],
];
for (const [colName, colDef] of additiveCols) {
  if (!existingColNames.has(colName)) {
    db.exec(`ALTER TABLE items ADD COLUMN ${colName} ${colDef}`);
  }
}

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_items_public_visible ON items(public_visible, status);
  UPDATE items SET found_at = updated_at WHERE found_at IS NULL AND status IN ('FOUND', 'recovered', 'OWNER_ARCHIVE');
  UPDATE items SET category = 'Bags & Wallets' WHERE category = 'Bags and wallets';
  UPDATE items SET category = 'Personal Belongings' WHERE category = 'Personal belongings';
  UPDATE items SET public_visible = 0, search_index_text = '' WHERE status IN ('FOUND', 'recovered', 'OWNER_ARCHIVE', 'ARCHIVED', 'closed', 'duplicate_merged', 'flagged');
  UPDATE items SET reward_note = NULL WHERE reward_note IS NOT NULL;
  DELETE FROM ai_analysis_cache WHERE result_json NOT LIKE '%"aiSource":"gemini"%';
`);

// Safe additive migration for profiles table
const profileColumns = db.prepare('PRAGMA table_info(profiles)').all() as Array<{ name: string }>;
const existingProfileColNames = new Set(profileColumns.map((col) => col.name));
const additiveProfileCols: Array<[string, string]> = [
  ['show_overview', 'INTEGER NOT NULL DEFAULT 0'],
];
for (const [colName, colDef] of additiveProfileCols) {
  if (!existingProfileColNames.has(colName)) {
    db.exec(`ALTER TABLE profiles ADD COLUMN ${colName} ${colDef}`);
  }
}
db.exec(`
  DROP INDEX IF EXISTS idx_profiles_google_sub;
  DROP TABLE IF EXISTS oauth_states;
`);

export function buildSearchIndexText(input: {
  itemName: string;
  category: string;
  customCategory?: string;
  brand: string;
  primaryColor: string;
  secondaryColor?: string;
  itemType?: string;
  modelInfo?: string;
  material?: string;
  description: string;
  distinctiveFeatures?: string;
  generalLocation: string;
  formattedAddress?: string;
  area?: string;
  city?: string;
  district?: string;
  state?: string;
  postalCode?: string;
  referenceCode: string;
}): string {
  return [
    input.itemName,
    input.category,
    input.customCategory ?? '',
    input.brand,
    input.primaryColor,
    input.secondaryColor ?? '',
    input.itemType ?? '',
    input.modelInfo ?? '',
    input.material ?? '',
    input.description,
    input.distinctiveFeatures ?? '',
    input.generalLocation,
    input.formattedAddress ?? '',
    input.area ?? '',
    input.city ?? '',
    input.district ?? '',
    input.state ?? '',
    input.postalCode ?? '',
    input.referenceCode,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

export function mapProfileRow(row: Record<string, unknown>): UserProfile {
  return {
    id: String(row.id),
    fullName: String(row.full_name),
    email: String(row.email),
    avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
    role: row.role === 'admin' ? 'admin' : 'user',
    contactPreference: (row.contact_preference as UserProfile['contactPreference']) ?? 'in_app_only',
    showOverview: Boolean(row.show_overview ?? 0),
    isSuspended: Boolean(row.is_suspended),
    createdAt: String(row.created_at),
  };
}

export function mapItemRow(row: Record<string, unknown>, includeEmbedding = false): ItemReport {
  const aiAnalysis = row.ai_analysis_json
    ? (JSON.parse(String(row.ai_analysis_json)) as AiAnalysisResult)
    : null;
  const embedding =
    includeEmbedding && row.embedding_json
      ? (JSON.parse(String(row.embedding_json)) as number[])
      : null;

  return {
    id: String(row.id),
    referenceCode: String(row.reference_code),
    ownerId: String(row.owner_id),
    reportType: row.report_type === 'found' ? 'found' : 'lost',
    itemName: String(row.item_name),
    category: row.category as ItemReport['category'],
    customCategory: String(row.custom_category ?? ''),
    brand: String(row.brand ?? 'Unknown'),
    primaryColor: String(row.primary_color),
    secondaryColor: String(row.secondary_color ?? ''),
    itemType: String(row.item_type ?? ''),
    modelInfo: String(row.model_info ?? ''),
    material: String(row.material ?? ''),
    description: String(row.description),
    distinctiveFeatures: String(row.distinctive_features ?? ''),
    confidentialAttributes: String(row.confidential_attributes ?? ''),
    imageUrls: JSON.parse(String(row.image_urls_json ?? '[]')) as string[],
    aiAnalysis,
    embedding,
    reportedAt: String(row.reported_at),
    approximateTime: String(row.approximate_time ?? ''),
    generalLocation: String(row.general_location),
    locationType: String(row.location_type ?? ''),
    latitude: row.latitude !== null && row.latitude !== undefined ? Number(row.latitude) : null,
    longitude: row.longitude !== null && row.longitude !== undefined ? Number(row.longitude) : null,
    formattedAddress: String(row.formatted_address ?? ''),
    placeName: String(row.place_name ?? ''),
    street: String(row.street ?? ''),
    area: String(row.area ?? ''),
    city: String(row.city ?? ''),
    district: String(row.district ?? ''),
    state: String(row.state ?? ''),
    postalCode: String(row.postal_code ?? ''),
    country: String(row.country ?? ''),
    locationSelectedAt: row.location_selected_at ? String(row.location_selected_at) : null,
    custodyStatus: row.custody_status as ItemReport['custodyStatus'],
    contactMethod: String(row.contact_method ?? 'in_app_only'),
    status: row.status as ItemReport['status'],
    publicVisible: row.public_visible === undefined ? true : Boolean(row.public_visible),
    foundAt: row.found_at ? String(row.found_at) : null,
    archivedAt: row.archived_at ? String(row.archived_at) : null,
    publicCleanedAt: row.public_cleaned_at ? String(row.public_cleaned_at) : null,
    duplicateOfId: row.duplicate_of_id ? String(row.duplicate_of_id) : null,
    isDemo: Boolean(row.is_demo),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapRecoveryActivityRow(row: Record<string, unknown>): RecoveryActivityItem {
  return {
    id: String(row.id),
    itemId: String(row.item_id),
    userId: String(row.user_id),
    action: String(row.action),
    note: String(row.note ?? ''),
    createdAt: String(row.created_at),
  };
}

export function mapMatchRow(row: Record<string, unknown>): MatchRecord {
  return {
    id: String(row.id),
    lostItemId: String(row.lost_item_id),
    foundItemId: String(row.found_item_id),
    confidenceScore: Number(row.confidence_score),
    classification: row.classification as MatchRecord['classification'],
    matchingAttributes: JSON.parse(String(row.matching_attributes_json ?? '[]')) as string[],
    conflictingAttributes: JSON.parse(String(row.conflicting_attributes_json ?? '[]')) as string[],
    missingInformation: JSON.parse(String(row.missing_information_json ?? '[]')) as string[],
    explanation: String(row.explanation),
    recommendedAction: String(row.recommended_action),
    signalBreakdown: JSON.parse(String(row.signal_breakdown_json)) as MatchSignalBreakdown,
    status: row.status as MatchRecord['status'],
    isDemo: Boolean(row.is_demo),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapVerificationRow(row: Record<string, unknown>): VerificationCaseView {
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    claimantId: String(row.claimant_id),
    questions: JSON.parse(String(row.questions_json ?? '[]')) as VerificationQuestion[],
    hasSubmittedAnswers: Boolean(row.encrypted_answers),
    evaluation: row.evaluation_json
      ? (JSON.parse(String(row.evaluation_json)) as VerificationEvaluation)
      : null,
    verificationStatus: row.verification_status as VerificationCaseView['verificationStatus'],
    attemptCount: Number(row.attempt_count ?? 0),
    maxAttempts: Number(row.max_attempts ?? 5),
    ownerConfirmed: Boolean(row.owner_confirmed),
    finderConfirmed: Boolean(row.finder_confirmed),
    reviewedBy: row.reviewed_by ? String(row.reviewed_by) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapRecoveryRow(row: Record<string, unknown>): RecoveryCaseView {
  return {
    id: String(row.id),
    matchId: String(row.match_id),
    caseReference: String(row.case_reference),
    status: row.status as RecoveryCaseView['status'],
    timeline: JSON.parse(String(row.timeline_json ?? '[]')) as TimelineEntry[],
    ownerConfirmed: Boolean(row.owner_confirmed),
    finderConfirmed: Boolean(row.finder_confirmed),
    safeHandoverInstructions: String(row.safe_handover_instructions ?? ''),
    caseSummary: row.case_summary ? String(row.case_summary) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    completedAt: row.completed_at ? String(row.completed_at) : null,
  };
}

export function mapNotificationRow(row: Record<string, unknown>): NotificationItem {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    title: String(row.title),
    message: String(row.message),
    type: row.type as NotificationItem['type'],
    relatedCaseId: row.related_case_id ? String(row.related_case_id) : null,
    deepLink: String(row.deep_link ?? '/dashboard'),
    readAt: row.read_at ? String(row.read_at) : null,
    createdAt: String(row.created_at),
  };
}

export function mapAgentLogRow(row: Record<string, unknown>): AgentLogEntry {
  return {
    id: String(row.id),
    recoveryCaseId: row.recovery_case_id ? String(row.recovery_case_id) : null,
    action: String(row.action),
    inputSummary: String(row.input_summary),
    outputSummary: String(row.output_summary),
    executionStatus: row.execution_status as AgentLogEntry['executionStatus'],
    createdAt: String(row.created_at),
  };
}

export function mapAuditLogRow(row: Record<string, unknown>): AuditLogEntry {
  return {
    id: String(row.id),
    actorId: row.actor_id ? String(row.actor_id) : null,
    actorEmail: row.actor_email ? String(row.actor_email) : undefined,
    action: String(row.action),
    entityType: String(row.entity_type),
    entityId: String(row.entity_id),
    detail: String(row.detail ?? ''),
    createdAt: String(row.created_at),
  };
}
