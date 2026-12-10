import { z } from 'zod';
import { ITEM_CATEGORIES } from '../../types/reclaim.ts';

export const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(80),
  email: z.string().trim().email('Enter a valid email address').max(120),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(12, 'Invalid reset token'),
  newPassword: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export const updateProfileSchema = z.object({
  fullName: z.string().trim().min(2).max(80),
  contactPreference: z.enum(['in_app_only', 'email_after_confirmation', 'campus_security_desk']),
  showOverview: z.boolean().default(false),
});

export const lostReportSchema = z
  .object({
    itemName: z.string().trim().min(2, 'Item name is required').max(120),
    category: z.enum(ITEM_CATEGORIES),
    customCategory: z.string().trim().max(80).nullish().transform((val) => val ?? ''),
    brand: z.string().trim().max(80).nullish().transform((val) => val ?? 'Unknown'),
    primaryColor: z.string().trim().min(2, 'Primary color is required').max(40),
    secondaryColor: z.string().trim().max(40).nullish().transform((val) => val ?? ''),
    itemType: z.string().trim().max(80).nullish().transform((val) => val ?? ''),
    modelInfo: z.string().trim().max(80).nullish().transform((val) => val ?? ''),
    material: z.string().trim().max(80).nullish().transform((val) => val ?? ''),
    description: z.string().trim().min(10, 'Provide at least 10 characters describing the lost item').max(2000),
    distinctiveFeatures: z.string().trim().max(600).nullish().transform((val) => val ?? ''),
    confidentialAttributes: z.string().trim().max(1000).nullish().transform((val) => val ?? ''),
    imageUrls: z.array(z.string().max(500)).max(2, 'Maximum 2 photographs allowed').default([]),
    reportedAt: z.string().min(4, 'Approximate date is required'),
    approximateTime: z.string().trim().min(2, 'Approximate time is required').max(40),
    generalLocation: z.string().trim().min(2, 'Last known general area is required').max(140),
    locationType: z.string().trim().max(60).default('Campus / Public Space'),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    formattedAddress: z.string().trim().max(300).nullish().transform((val) => val ?? ''),
    placeName: z.string().trim().max(140).nullish().transform((val) => val ?? ''),
    street: z.string().trim().max(160).nullish().transform((val) => val ?? ''),
    area: z.string().trim().max(140).nullish().transform((val) => val ?? ''),
    city: z.string().trim().max(100).nullish().transform((val) => val ?? ''),
    district: z.string().trim().max(100).nullish().transform((val) => val ?? ''),
    state: z.string().trim().max(100).nullish().transform((val) => val ?? ''),
    postalCode: z.string().trim().max(20).nullish().transform((val) => val ?? ''),
    country: z.string().trim().max(100).nullish().transform((val) => val ?? ''),
    locationSelectedAt: z.string().nullish().transform((val) => val ?? undefined),
    contactMethod: z.enum(['in_app_only', 'email_after_confirmation', 'campus_security_desk']).default('in_app_only'),
  })
  .superRefine((data, ctx) => {
    if (data.category === 'Other' && data.customCategory.trim().length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customCategory'],
        message: 'Specify your item category when "Other" is selected.',
      });
    }
  });

export const foundReportSchema = z
  .object({
    itemName: z.string().trim().min(2, 'Item name is required').max(120),
    category: z.enum(ITEM_CATEGORIES),
    customCategory: z.string().trim().max(80).nullish().transform((val) => val ?? ''),
    brand: z.string().trim().max(80).nullish().transform((val) => val ?? 'Unknown'),
    primaryColor: z.string().trim().min(2, 'Primary color is required').max(40),
    secondaryColor: z.string().trim().max(40).nullish().transform((val) => val ?? ''),
    itemType: z.string().trim().max(80).nullish().transform((val) => val ?? ''),
    modelInfo: z.string().trim().max(80).nullish().transform((val) => val ?? ''),
    material: z.string().trim().max(80).nullish().transform((val) => val ?? ''),
    description: z.string().trim().min(10, 'Provide physical characteristics').max(2000),
    distinctiveFeatures: z.string().trim().max(600).nullish().transform((val) => val ?? ''),
    confidentialAttributes: z
      .string()
      .trim()
      .min(5, 'Add private hidden characteristics so only the real owner can verify')
      .max(1000),
    imageUrls: z.array(z.string().max(500)).max(5).default([]),
    reportedAt: z.string().min(4, 'Date found is required'),
    approximateTime: z.string().trim().max(40).default('12:00 PM'),
    generalLocation: z.string().trim().min(2, 'General location found is required').max(140),
    locationType: z.string().trim().max(60).default('Public Area'),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    formattedAddress: z.string().trim().max(300).nullish().transform((val) => val ?? ''),
    placeName: z.string().trim().max(140).nullish().transform((val) => val ?? ''),
    street: z.string().trim().max(160).nullish().transform((val) => val ?? ''),
    area: z.string().trim().max(140).nullish().transform((val) => val ?? ''),
    city: z.string().trim().max(100).nullish().transform((val) => val ?? ''),
    district: z.string().trim().max(100).nullish().transform((val) => val ?? ''),
    state: z.string().trim().max(100).nullish().transform((val) => val ?? ''),
    postalCode: z.string().trim().max(20).nullish().transform((val) => val ?? ''),
    country: z.string().trim().max(100).nullish().transform((val) => val ?? ''),
    locationSelectedAt: z.string().nullish().transform((val) => val ?? undefined),
    custodyStatus: z.enum(['with_finder', 'security_desk', 'authorized_office', 'other_safe_custody']),
    contactMethod: z.enum(['in_app_only', 'email_after_confirmation', 'campus_security_desk']).default('in_app_only'),
  })
  .superRefine((data, ctx) => {
    if (data.category === 'Other' && data.customCategory.trim().length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customCategory'],
        message: 'Specify the item category when "Other" is selected.',
      });
    }
  });

export const verificationStartSchema = z.object({
  matchId: z.string().min(1),
});

export const verificationAnswerSchema = z.object({
  verificationCaseId: z.string().min(1),
  answers: z.record(z.string(), z.string().trim().min(1, 'Answer cannot be empty').max(600)),
});

export const verificationReviewSchema = z.object({
  verificationCaseId: z.string().min(1),
  decision: z.enum(['confirm_ownership', 'request_more_info', 'reject']),
  note: z.string().trim().max(500).optional(),
});

export const recoveryUpdateSchema = z.object({
  stage: z.enum([
    'recovery_coordination_started',
    'recovery_completed',
    'case_archived',
  ]),
  note: z.string().trim().max(500).optional(),
});

export const sendMessageSchema = z.object({
  conversationId: z.string().min(1),
  content: z.string().trim().min(1, 'Message cannot be empty').max(2000),
});

export const updateReportSchema = z
  .object({
    itemName: z.string().trim().min(2, 'Item name must be at least 2 characters').max(120).optional(),
    category: z.enum(ITEM_CATEGORIES).optional(),
    customCategory: z.string().trim().max(80).nullish().transform((val) => val ?? ''),
    brand: z.string().trim().max(80).nullish().transform((val) => val ?? 'Unknown'),
    primaryColor: z.string().trim().min(2).max(40).optional(),
    secondaryColor: z.string().trim().max(40).nullish().transform((val) => val ?? ''),
    itemType: z.string().trim().max(80).nullish().transform((val) => val ?? ''),
    modelInfo: z.string().trim().max(80).nullish().transform((val) => val ?? ''),
    material: z.string().trim().max(80).nullish().transform((val) => val ?? ''),
    description: z.string().trim().min(10, 'Description must be at least 10 characters').max(2000).optional(),
    distinctiveFeatures: z.string().trim().max(600).nullish().transform((val) => val ?? ''),
    generalLocation: z.string().trim().min(2).max(140).optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
    formattedAddress: z.string().trim().max(300).nullish().transform((val) => val ?? ''),
    placeName: z.string().trim().max(140).nullish().transform((val) => val ?? ''),
    street: z.string().trim().max(160).nullish().transform((val) => val ?? ''),
    area: z.string().trim().max(140).nullish().transform((val) => val ?? ''),
    city: z.string().trim().max(100).nullish().transform((val) => val ?? ''),
    district: z.string().trim().max(100).nullish().transform((val) => val ?? ''),
    state: z.string().trim().max(100).nullish().transform((val) => val ?? ''),
    postalCode: z.string().trim().max(20).nullish().transform((val) => val ?? ''),
    country: z.string().trim().max(100).nullish().transform((val) => val ?? ''),
    locationSelectedAt: z.string().nullish().transform((val) => val ?? undefined),
    reportedAt: z.string().min(4).optional(),
    approximateTime: z.string().trim().max(40).optional(),
    status: z.enum(['LOST', 'active', 'ARCHIVED', 'OWNER_ARCHIVE']).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.category === 'Other' && data.customCategory !== undefined && data.customCategory.trim().length < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customCategory'],
        message: 'Specify your item category when "Other" is selected.',
      });
    }
  });

// --- FINDIGO CONNECT E2EE SCHEMAS ---

export const wrappedDeviceKeySchema = z.object({
  ephemeralPubB64: z.string().min(32).max(200),
  keyIvB64: z.string().min(12).max(64),
  wrappedKeyB64: z.string().min(32).max(200),
  spkId: z.number().int().positive().nullable().optional(),
  otpId: z.number().int().nonnegative().nullable().optional(),
});

export const e2eeEnvelopeSchema = z.object({
  senderDeviceId: z.string().min(4).max(120),
  ciphertextB64: z.string().min(8).max(400_000),
  ivB64: z.string().min(12).max(64),
  wrappedKeys: z.record(z.string(), wrappedDeviceKeySchema).refine((obj) => Object.keys(obj).length >= 1, {
    message: 'At least one wrapped device key is required.',
  }),
  senderSigB64: z.string().min(32).max(256),
  seqNum: z.number().int().nonnegative(),
});

export const registerDeviceSchema = z.object({
  deviceId: z.string().min(8).max(120),
  deviceLabel: z.string().trim().min(2).max(80),
  identityDhPub: z.string().min(32).max(128),
  identitySigPub: z.string().min(32).max(128),
  signedPrekeyPub: z.string().min(32).max(128),
  signedPrekeySig: z.string().min(32).max(256),
  signedPrekeyId: z.number().int().positive(),
  oneTimePrekeys: z
    .array(
      z.object({
        id: z.number().int().positive(),
        pubKey: z.string().min(32).max(128),
      })
    )
    .max(50)
    .default([]),
  fingerprint: z.string().min(12).max(128),
});

export const rotateDeviceKeysSchema = z.object({
  deviceId: z.string().min(8).max(120),
  signedPrekeyPub: z.string().min(32).max(128),
  signedPrekeySig: z.string().min(32).max(256),
  signedPrekeyId: z.number().int().positive(),
  oneTimePrekeys: z
    .array(
      z.object({
        id: z.number().int().positive(),
        pubKey: z.string().min(32).max(128),
      })
    )
    .max(50)
    .default([]),
});

export const initiateConnectConversationSchema = z.object({
  itemId: z.string().min(1).max(120),
  initialMessageId: z.string().min(8).max(120).optional(),
  initialEnvelope: e2eeEnvelopeSchema.optional(),
});

export const sendConnectMessageSchema = z.object({
  messageId: z.string().min(8).max(120).optional(),
  messageKind: z.enum(['chat', 'verification', 'location', 'handover']).default('chat'),
  envelope: e2eeEnvelopeSchema,
  replyToId: z.string().max(120).nullable().optional(),
  attachmentId: z.string().max(120).nullable().optional(),
  locationSessionId: z.string().max(120).nullable().optional(),
});

export const editConnectMessageSchema = z.object({
  envelope: e2eeEnvelopeSchema,
});

export const deleteConnectMessageSchema = z.object({
  scope: z.enum(['sender', 'everyone']),
});

export const reactConnectMessageSchema = z.object({
  reactionId: z.string().min(4).max(120),
  envelope: e2eeEnvelopeSchema,
});

export const uploadEncryptedAttachmentSchema = z.object({
  conversationId: z.string().min(1).max(120),
  mediaClass: z.enum(['image', 'video', 'audio', 'document']),
  ciphertextB64: z.string().min(16).max(22_000_000),
});

export const startLocationShareSchema = z.object({
  mode: z.enum(['snapshot', 'live']),
  durationMinutes: z.number().int().min(0).max(480),
  envelope: e2eeEnvelopeSchema,
});

export const updateLocationShareSchema = z.object({
  envelope: e2eeEnvelopeSchema,
});

export const connectVerificationAskSchema = z.object({
  envelope: e2eeEnvelopeSchema,
});

export const connectVerificationEvidenceSchema = z.object({
  verificationId: z.string().min(1).max(120),
  envelope: e2eeEnvelopeSchema,
});

export const connectVerificationDecisionSchema = z.object({
  verificationId: z.string().min(1).max(120),
  decision: z.enum(['confirmed', 'rejected']),
  envelope: e2eeEnvelopeSchema,
});

export const connectHandoverProposeSchema = z.object({
  envelope: e2eeEnvelopeSchema,
});

export const connectHandoverActionSchema = z.object({
  action: z.enum(['accept', 'decline', 'mark_handed_over', 'owner_confirm_receipt']),
});

export const connectReportSchema = z.object({
  messageId: z.string().max(120).nullable().optional(),
  reason: z.enum([
    'harassment_or_threats',
    'extortion_or_ransom',
    'suspicious_link_or_scam',
    'fake_claim_or_impersonation',
    'unsafe_handover_location',
    'other',
  ]),
  details: z.string().trim().max(800).default(''),
});
