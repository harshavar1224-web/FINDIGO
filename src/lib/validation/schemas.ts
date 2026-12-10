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
