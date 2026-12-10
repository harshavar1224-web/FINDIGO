export type UserRole = 'user' | 'admin';

export type ReportType = 'lost' | 'found';

export const ITEM_CATEGORIES = [
  'Electronics',
  'Bags & Wallets',
  'Documents',
  'Clothing',
  'Accessories',
  'Jewelry',
  'Keys',
  'Books',
  'Personal Belongings',
  'Other',
] as const;

export type ItemCategory = (typeof ITEM_CATEGORIES)[number];

export type CustodyStatus =
  | 'with_finder'
  | 'security_desk'
  | 'authorized_office'
  | 'other_safe_custody'
  | 'owner_seeking';

export type ItemStatus =
  | 'LOST'
  | 'FOUND'
  | 'OWNER_ARCHIVE'
  | 'ARCHIVED'
  | 'active'
  | 'investigating'
  | 'matched'
  | 'recovered'
  | 'closed'
  | 'duplicate_merged'
  | 'flagged';

export type MatchClassification =
  | 'Strong potential match'
  | 'Likely match'
  | 'Possible match'
  | 'Low probability';

export type MatchStatus =
  | 'pending'
  | 'verifying'
  | 'verified'
  | 'rejected'
  | 'recovered';

export type VerificationStatus =
  | 'pending'
  | 'additional_information_required'
  | 'review_required'
  | 'provisionally_verified'
  | 'confirmed_by_human'
  | 'rejected';

export type RecoveryStage =
  | 'report_submitted'
  | 'ai_investigation_started'
  | 'potential_match_discovered'
  | 'users_notified'
  | 'ownership_questions_generated'
  | 'claimant_submitted_answers'
  | 'answers_evaluated'
  | 'human_confirmation_requested'
  | 'recovery_coordination_started'
  | 'recovery_completed'
  | 'case_archived';

export const RECOVERY_STAGES: { key: RecoveryStage; label: string; shortLabel: string }[] = [
  { key: 'report_submitted', label: 'Report Submitted', shortLabel: 'Reported' },
  { key: 'ai_investigation_started', label: 'AI Investigation Started', shortLabel: 'Analyzing' },
  { key: 'potential_match_discovered', label: 'Potential Match Discovered', shortLabel: 'Matched' },
  { key: 'users_notified', label: 'Users Notified', shortLabel: 'Notified' },
  { key: 'ownership_questions_generated', label: 'Ownership Questions Generated', shortLabel: 'Questions' },
  { key: 'claimant_submitted_answers', label: 'Claimant Submitted Answers', shortLabel: 'Answered' },
  { key: 'answers_evaluated', label: 'Answers Evaluated', shortLabel: 'Evaluated' },
  { key: 'human_confirmation_requested', label: 'Human Confirmation Requested', shortLabel: 'Confirming' },
  { key: 'recovery_coordination_started', label: 'Recovery Coordination Started', shortLabel: 'Handover' },
  { key: 'recovery_completed', label: 'Recovery Completed', shortLabel: 'Recovered' },
  { key: 'case_archived', label: 'Case Archived', shortLabel: 'Archived' },
];

export interface AiAnalysisResult {
  objectCategory: string;
  objectType: string;
  brand: string;
  mainColor: string;
  secondaryColor: string;
  shape: string;
  material: string;
  visibleText: string;
  distinctiveCharacteristics: string[];
  accessories: string[];
  visibleDamage: string;
  uniqueIdentifiers: string;
  summary: string;
  aiSource: 'gemini' | 'heuristic-fallback';
  analyzedAt: string;
}

export interface AiPhotoExtractionResult {
  itemName: string;
  category: ItemCategory;
  brand: string;
  primaryColor: string;
  secondaryColor: string;
  itemType: string;
  modelInfo: string;
  shape: string;
  material: string;
  distinctiveFeatures: string;
  accessories: string[];
  visibleDamage: string;
  visibleText: string;
  suggestedDescription: string;
  aiSource: 'gemini' | 'heuristic-fallback';
  analyzedAt: string;
  cached?: boolean;
  rateLimited?: boolean;
  statusNote?: string;
  requestId?: string;
  failureStage?: string;
}

export interface UserProfile {
  id: string;
  fullName: string;
  email: string;
  avatarUrl: string | null;
  role: UserRole;
  contactPreference: 'in_app_only' | 'email_after_confirmation' | 'campus_security_desk';
  showOverview: boolean;
  isSuspended: boolean;
  createdAt: string;
}

export interface ItemReport {
  id: string;
  referenceCode: string;
  ownerId: string;
  reportType: ReportType;
  itemName: string;
  category: ItemCategory;
  customCategory?: string;
  brand: string;
  primaryColor: string;
  secondaryColor: string;
  itemType?: string;
  modelInfo?: string;
  material?: string;
  description: string;
  distinctiveFeatures: string;
  confidentialAttributes?: string; // Stripped on public & non-owner responses
  imageUrls: string[];
  aiAnalysis: AiAnalysisResult | null;
  embedding?: number[] | null;
  reportedAt: string;
  approximateTime: string;
  generalLocation: string;
  locationType: string;
  latitude: number | null;
  longitude: number | null;
  formattedAddress?: string;
  placeName?: string;
  street?: string;
  area?: string;
  city?: string;
  district?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  locationSelectedAt?: string | null;
  custodyStatus: CustodyStatus;
  contactMethod: string;
  status: ItemStatus;
  publicVisible?: boolean;
  foundAt?: string | null;
  archivedAt?: string | null;
  publicCleanedAt?: string | null;
  duplicateOfId: string | null;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GeoLocationDetails {
  latitude: number;
  longitude: number;
  formattedAddress: string;
  placeName: string;
  street?: string;
  area: string;
  city: string;
  district?: string;
  state: string;
  postalCode?: string;
  country?: string;
  countryCode?: string;
  timestamp?: string;
}

export interface MatchSignalBreakdown {
  semanticSimilarity: number;
  visualCharacteristics: number;
  categoryAndBrand: number;
  distinctiveFeatures: number;
  locationProximity: number;
  timeProximity: number;
  availableWeightSum: number;
}

export interface MatchRecord {
  id: string;
  lostItemId: string;
  foundItemId: string;
  confidenceScore: number;
  classification: MatchClassification;
  matchingAttributes: string[];
  conflictingAttributes: string[];
  missingInformation: string[];
  explanation: string;
  recommendedAction: string;
  signalBreakdown: MatchSignalBreakdown;
  status: MatchStatus;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
  lostItem?: ItemReport;
  foundItem?: ItemReport;
  verificationCaseId?: string | null;
  recoveryCaseId?: string | null;
}

export interface VerificationQuestion {
  id: string;
  prompt: string;
  category: string;
  hint?: string;
}

export interface VerificationEvaluation {
  overallScore: number;
  correctDetails: string[];
  partialDetails: string[];
  contradictions: string[];
  missingAnswers: string[];
  recommendedStatus: VerificationStatus;
  rationale: string;
  aiSource: 'gemini' | 'heuristic-fallback';
}

export interface VerificationCaseView {
  id: string;
  matchId: string;
  claimantId: string;
  questions: VerificationQuestion[];
  hasSubmittedAnswers: boolean;
  submittedAnswersPreview?: Record<string, string>; // Only visible to claimant themselves or admin
  evaluation: VerificationEvaluation | null;
  verificationStatus: VerificationStatus;
  attemptCount: number;
  maxAttempts: number;
  ownerConfirmed: boolean;
  finderConfirmed: boolean;
  reviewedBy: string | null;
  createdAt: string;
  updatedAt: string;
  match?: MatchRecord;
}

export interface TimelineEntry {
  stage: RecoveryStage;
  label: string;
  actor: string;
  note: string;
  timestamp: string;
}

export interface RecoveryCaseView {
  id: string;
  matchId: string;
  caseReference: string;
  status: RecoveryStage;
  timeline: TimelineEntry[];
  ownerConfirmed: boolean;
  finderConfirmed: boolean;
  safeHandoverInstructions: string;
  caseSummary: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  match?: MatchRecord;
  conversationId?: string | null;
  agentLogs?: AgentLogEntry[];
}

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  message: string;
  type:
    | 'new_potential_match'
    | 'match_confidence_updated'
    | 'verification_requested'
    | 'verification_response_received'
    | 'recovery_coordination_started'
    | 'recovery_completed'
    | 'case_update'
    | 'new_recovery_chat'
    | 'new_encrypted_message'
    | 'verification_decision'
    | 'location_share_invite'
    | 'handover_proposal';
  relatedCaseId: string | null;
  deepLink: string;
  readAt: string | null;
  createdAt: string;
}

export interface MessageItem {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  content: string;
  createdAt: string;
}

export interface ConversationView {
  id: string;
  recoveryCaseId: string;
  caseReference: string;
  itemName: string;
  itemImage: string | null;
  status: RecoveryStage;
  participantNames: string[];
  lastMessage: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
}

// --- FINDIGO CONNECT: E2EE Person-to-Person Recovery Chat ---

export type ConnectConversationStatus =
  | 'pending_owner'
  | 'active'
  | 'declined'
  | 'closed'
  | 'blocked'
  | 'recovered';

export type ConnectVerificationStatus =
  | 'not_started'
  | 'question_asked'
  | 'evidence_submitted'
  | 'confirmed'
  | 'rejected';

export type ConnectRecoveryStatus =
  | 'coordinating'
  | 'handover_proposed'
  | 'handover_accepted'
  | 'handed_over'
  | 'owner_confirmed'
  | 'closed';

export interface E2eeWrappedDeviceKey {
  ephemeralPubB64: string;
  keyIvB64: string;
  wrappedKeyB64: string;
  spkId?: number | null;
  otpId?: number | null;
}

export interface E2eeEncryptedEnvelope {
  senderDeviceId: string;
  ciphertextB64: string;
  ivB64: string;
  wrappedKeys: Record<string, E2eeWrappedDeviceKey>;
  senderSigB64: string;
  seqNum: number;
}

export interface UserDevicePublic {
  id: string;
  userId: string;
  deviceLabel: string;
  identityDhPub: string;
  identitySigPub: string;
  signedPrekeyPub: string;
  signedPrekeySig: string;
  signedPrekeyId: number;
  oneTimePrekeyCount: number;
  fingerprint: string;
  revokedAt: string | null;
  createdAt: string;
  lastSeenAt: string;
}

export interface ConnectMessageReactionRecord {
  id: string;
  userId: string;
  deviceId: string;
  ciphertextB64: string;
  ivB64: string;
  wrappedKeys: Record<string, E2eeWrappedDeviceKey>;
  senderSigB64: string;
  createdAt: string;
}

export interface ConnectEditRevisionRecord {
  ciphertextB64: string;
  ivB64: string;
  wrappedKeys: Record<string, E2eeWrappedDeviceKey>;
  senderSigB64: string;
  senderDeviceId: string;
  seqNum: number;
  editedAt: string;
}

export interface ConnectMessageRecord {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderDeviceId: string;
  messageKind: 'system' | 'chat' | 'verification' | 'location' | 'handover';
  systemEvent: string | null;
  ciphertextB64: string;
  ivB64: string;
  wrappedKeys: Record<string, E2eeWrappedDeviceKey>;
  senderSigB64: string;
  seqNum: number;
  replyToId: string | null;
  attachmentId: string | null;
  locationSessionId: string | null;
  editedAt: string | null;
  editHistory: ConnectEditRevisionRecord[];
  deletedScope: 'sender' | 'everyone' | null;
  deletedBy: string | null;
  deletedAt: string | null;
  reactions: ConnectMessageReactionRecord[];
  deliveredTo: string[];
  readBy: string[];
  createdAt: string;
}

export interface ConnectConversationItemSummary {
  id: string;
  referenceCode: string;
  itemName: string;
  category: string;
  primaryColor: string;
  generalLocation: string;
  status: ItemStatus;
  imageUrl: string | null;
  reportedAt: string;
}

export interface ConnectParticipantSummary {
  id: string;
  fullName: string;
  roleInChat: 'finder' | 'owner';
}

export interface ConnectConversationView {
  id: string;
  itemId: string;
  finderId: string;
  ownerId: string;
  myRole: 'finder' | 'owner';
  status: ConnectConversationStatus;
  verificationStatus: ConnectVerificationStatus;
  recoveryStatus: ConnectRecoveryStatus;
  ownerAcceptedAt: string | null;
  declinedAt: string | null;
  closedAt: string | null;
  blockedBy: string | null;
  createdAt: string;
  updatedAt: string;
  unreadCount: number;
  item: ConnectConversationItemSummary;
  counterparty: ConnectParticipantSummary;
  lastMessage: ConnectMessageRecord | null;
}

export interface ConnectLocationSessionRecord {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  mode: 'snapshot' | 'live';
  durationMinutes: number;
  status: 'active' | 'stopped' | 'expired';
  latestEnvelope: E2eeEncryptedEnvelope;
  startedAt: string;
  expiresAt: string | null;
  stoppedAt: string | null;
  updatedAt: string;
}

export interface ConnectVerificationRecord {
  id: string;
  conversationId: string;
  createdBy: string;
  status: 'question_asked' | 'evidence_submitted' | 'confirmed' | 'rejected';
  questionEnvelope: E2eeEncryptedEnvelope;
  evidenceEnvelope: E2eeEncryptedEnvelope | null;
  decisionEnvelope: E2eeEncryptedEnvelope | null;
  decidedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectHandoverRecord {
  id: string;
  conversationId: string;
  proposedBy: string;
  status: 'proposed' | 'accepted' | 'declined' | 'handed_over' | 'owner_confirmed' | 'completed';
  proposalEnvelope: E2eeEncryptedEnvelope;
  handedOverAt: string | null;
  ownerConfirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DecryptedConnectPayload {
  v: 1;
  type: 'text' | 'attachment' | 'location' | 'verification_question' | 'verification_evidence' | 'verification_decision' | 'handover_proposal';
  text?: string;
  attachment?: {
    attachmentId: string;
    fileName: string;
    mimeType: string;
    byteSize: number;
    mediaClass: 'image' | 'video' | 'audio' | 'document';
    fileKeyB64: string;
    fileIvB64: string;
    durationSec?: number;
  };
  location?: {
    mode: 'snapshot' | 'live';
    latitude: number;
    longitude: number;
    label: string;
    area?: string;
    city?: string;
    durationMinutes?: number;
    expiresAt?: string | null;
    updatedAt: string;
  };
  verification?: {
    verificationId: string;
    prompt?: string;
    hint?: string;
    answerText?: string;
    decision?: 'confirmed' | 'rejected';
    note?: string;
    attachmentId?: string;
    fileKeyB64?: string;
    fileIvB64?: string;
    fileName?: string;
    mimeType?: string;
  };
  handover?: {
    handoverId: string;
    locationLabel: string;
    area?: string;
    city?: string;
    latitude?: number | null;
    longitude?: number | null;
    proposedTime: string;
    note?: string;
  };
}

export interface AgentLogEntry {
  id: string;
  recoveryCaseId: string | null;
  action: string;
  inputSummary: string;
  outputSummary: string;
  executionStatus: 'success' | 'blocked' | 'fallback' | 'error';
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorId: string | null;
  actorEmail?: string;
  action: string;
  entityType: string;
  entityId: string;
  detail: string;
  createdAt: string;
}

export interface PlatformStats {
  totalReports: number;
  liveReports: number;
  demoReports: number;
  activeInvestigations: number;
  potentialMatches: number;
  recoveredItems: number;
  geminiConfigured: boolean;
}

export interface UserDashboardStats {
  totalLostReports: number;
  activeReports: number;
  potentialAiMatches: number;
  successfullyFoundItems: number;
}

export interface RecoveryActivityItem {
  id: string;
  itemId: string;
  userId: string;
  action: string;
  note: string;
  createdAt: string;
}

export const INDIA_BOUNDS = {
  north: 35.6745,
  south: 6.7471,
  west: 68.1623,
  east: 97.3955,
} as const;

export const INDIA_DEFAULT_CENTER = {
  lat: 20.5937,
  lng: 78.9629,
} as const;

// Mainland India polygon [lat, lng] covering Kashmir/Ladakh, Gujarat, South tip, Northeast states, excluding neighboring countries
const INDIA_MAINLAND_POLYGON: ReadonlyArray<readonly [number, number]> = [
  [23.75, 68.15],
  [22.75, 68.85],
  [20.20, 72.65],
  [18.85, 72.75],
  [15.40, 73.75],
  [12.85, 74.78],
  [8.02, 77.55],
  [9.25, 79.35],
  [10.25, 79.92],
  [13.10, 80.36],
  [16.50, 82.35],
  [17.75, 83.40],
  [20.80, 87.05],
  [21.55, 88.35],
  [22.60, 88.95],
  [24.20, 88.82],
  [25.25, 88.92],
  [26.32, 89.82],
  [25.15, 89.85],
  [25.05, 92.35],
  [24.45, 92.20],
  [23.85, 91.10],
  [22.90, 91.25],
  [23.25, 92.15],
  [21.90, 92.75],
  [23.80, 93.42],
  [24.30, 94.32],
  [26.10, 95.25],
  [27.55, 97.45],
  [29.35, 96.10],
  [28.10, 92.05],
  [27.95, 91.55],
  [26.82, 92.05],
  [26.82, 88.92],
  [27.20, 88.92],
  [28.15, 88.62],
  [27.22, 87.98],
  [26.55, 88.12],
  [26.35, 87.45],
  [26.78, 84.90],
  [27.55, 83.40],
  [28.60, 80.08],
  [31.20, 79.10],
  [32.65, 79.22],
  [34.65, 79.92],
  [35.65, 77.95],
  [35.90, 76.50],
  [35.05, 74.50],
  [34.45, 73.72],
  [33.20, 74.08],
  [32.50, 74.68],
  [31.70, 74.55],
  [30.80, 74.45],
  [29.90, 73.82],
  [27.80, 70.05],
  [26.80, 69.48],
  [24.60, 70.95],
  [23.95, 68.45],
];

function pointInPolygon(lat: number, lng: number, polygon: ReadonlyArray<readonly [number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0];
    const yi = polygon[i][1];
    const xj = polygon[j][0];
    const yj = polygon[j][1];
    const intersect =
      yi > lng !== yj > lng &&
      lat < ((xj - xi) * (lng - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isWithinIndia(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < INDIA_BOUNDS.south || lat > INDIA_BOUNDS.north || lng < INDIA_BOUNDS.west || lng > INDIA_BOUNDS.east) {
    return false;
  }
  // Andaman & Nicobar Islands
  if (lat >= 6.74 && lat <= 13.75 && lng >= 92.15 && lng <= 94.15) {
    return true;
  }
  // Lakshadweep Islands
  if (lat >= 8.20 && lat <= 12.45 && lng >= 71.65 && lng <= 73.80) {
    return true;
  }
  return pointInPolygon(lat, lng, INDIA_MAINLAND_POLYGON);
}

export function isIndiaCountry(country?: string | null, countryCode?: string | null): boolean {
  const code = (countryCode || '').trim().toLowerCase();
  if (code) return code === 'in';
  const name = (country || '').trim().toLowerCase();
  if (!name) return true; // If omitted on manual text entry, rely on coordinates when present
  return name === 'india' || name === 'republic of india' || name === 'bharat' || name === 'in';
}
