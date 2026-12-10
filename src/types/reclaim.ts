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
  area?: string;
  city?: string;
  state?: string;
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
  area: string;
  city: string;
  state: string;
  country?: string;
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
    | 'case_update';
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
  emailConfigured: boolean;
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
