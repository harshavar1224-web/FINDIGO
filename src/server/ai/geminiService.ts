import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import {
  ITEM_CATEGORIES,
  type AiAnalysisResult,
  type AiPhotoExtractionResult,
  type ItemCategory,
  type ItemReport,
  type VerificationEvaluation,
  type VerificationQuestion,
} from '../../types/reclaim.ts';
import {
  buildFallbackQuestions,
  evaluateAnswersHeuristically,
} from '../../lib/verification/evaluator.ts';
import { db } from '../db.ts';
import { resolveSafeUploadPath } from '../security.ts';

export type AiFailureStage =
  | 'IMAGE_VALIDATION_FAILED'
  | 'IMAGE_PROCESSING_FAILED'
  | 'AI_AUTHENTICATION_FAILED'
  | 'AI_MODEL_UNAVAILABLE'
  | 'AI_RATE_LIMITED'
  | 'AI_REQUEST_FAILED'
  | 'AI_RESPONSE_EMPTY'
  | 'AI_RESPONSE_PARSE_FAILED';

export class AiPhotoAnalysisError extends Error {
  httpStatus: number;
  failureStage: AiFailureStage;
  userMessage: string;
  requestId: string;
  rateLimited: boolean;
  diagnosticDetail?: string;

  constructor(params: {
    message: string;
    userMessage: string;
    httpStatus: number;
    failureStage: AiFailureStage;
    requestId: string;
    rateLimited?: boolean;
    diagnosticDetail?: string;
  }) {
    super(params.message);
    this.name = 'AiPhotoAnalysisError';
    this.httpStatus = params.httpStatus;
    this.failureStage = params.failureStage;
    this.userMessage = params.userMessage;
    this.requestId = params.requestId;
    this.rateLimited = Boolean(params.rateLimited);
    this.diagnosticDetail = params.diagnosticDetail;
  }
}

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const GEMINI_VISION_MODEL = 'gemini-4-hydrogen';
const PRIMARY_MODEL_TIMEOUT_MS = 10_000;
const FALLBACK_MODEL_TIMEOUT_MS = 18_000;

function logAiStage(
  requestId: string,
  stage: string,
  meta: Record<string, unknown> = {}
): void {
  const safeMeta: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    const lk = k.toLowerCase();
    if (lk.includes('key') || lk.includes('token') || lk.includes('cookie') || lk.includes('base64') || lk === 'data') {
      continue;
    }
    safeMeta[k] = v;
  }
  const line = JSON.stringify({
    scope: 'AI_IMAGE_ANALYSIS',
    requestId,
    timestamp: new Date().toISOString(),
    stage,
    ...safeMeta,
  });
  console.info(line);

  if (stage.endsWith('_FAILED') || stage === 'AI_RESPONSE_EMPTY' || stage === 'AI_ANALYSIS_COMPLETED') {
    try {
      db.prepare(
        'INSERT INTO agent_logs (id, recovery_case_id, action, input_summary, output_summary, execution_status, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?)'
      ).run(
        crypto.randomUUID(),
        `photo_analysis:${stage}`,
        `req=${requestId}`,
        JSON.stringify(safeMeta).slice(0, 400),
        stage === 'AI_ANALYSIS_COMPLETED' ? 'success' : 'error',
        new Date().toISOString()
      );
    } catch {
      // Never throw on telemetry logging
    }
  }
}

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY' && key.length > 10);
}

export function getGeminiClient(): GoogleGenAI | null {
  if (!isGeminiConfigured()) return null;
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function verifyImageMagicBytes(buffer: Buffer, declaredMime?: string): string | null {
  if (buffer.length < 12) return null;
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng =
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47;
  const isWebp =
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';

  const detected = isJpeg ? 'image/jpeg' : isPng ? 'image/png' : isWebp ? 'image/webp' : null;
  if (!detected) return null;

  if (declaredMime) {
    const normalizedDeclared = declaredMime.toLowerCase() === 'image/jpg' ? 'image/jpeg' : declaredMime.toLowerCase();
    if (normalizedDeclared !== detected) {
      return null;
    }
  }
  return detected;
}

function loadAndValidateImage(
  imageUrl: string,
  requestId: string
): { mimeType: string; data: string; byteLength: number } {
  const trimmed = imageUrl.trim();
  if (!trimmed) {
    throw new AiPhotoAnalysisError({
      message: 'Empty image reference.',
      userMessage: 'No readable image was provided. Upload a JPG, JPEG, PNG, or WEBP photo.',
      httpStatus: 400,
      failureStage: 'IMAGE_VALIDATION_FAILED',
      requestId,
    });
  }

  if (trimmed.startsWith('data:')) {
    const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([\s\S]+)$/i.exec(trimmed);
    if (!match) {
      throw new AiPhotoAnalysisError({
        message: 'Unsupported data URL format or MIME type.',
        userMessage: 'Only JPG, JPEG, PNG, and WEBP image uploads are supported.',
        httpStatus: 400,
        failureStage: 'IMAGE_VALIDATION_FAILED',
        requestId,
      });
    }
    const declaredMime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
    const cleanedBase64 = match[2].replace(/\s+/g, '');
    if (!cleanedBase64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanedBase64)) {
      throw new AiPhotoAnalysisError({
        message: 'Malformed Base64 image payload.',
        userMessage: 'The uploaded image data appears corrupted. Please re-upload the photograph.',
        httpStatus: 422,
        failureStage: 'IMAGE_PROCESSING_FAILED',
        requestId,
      });
    }
    const buffer = Buffer.from(cleanedBase64, 'base64');
    if (buffer.length === 0) {
      throw new AiPhotoAnalysisError({
        message: 'Decoded image buffer is empty.',
        userMessage: 'The uploaded image file is empty. Please choose another photograph.',
        httpStatus: 422,
        failureStage: 'IMAGE_VALIDATION_FAILED',
        requestId,
      });
    }
    if (buffer.length > MAX_IMAGE_BYTES) {
      throw new AiPhotoAnalysisError({
        message: `Image exceeds max size (${buffer.length} bytes).`,
        userMessage: 'Image exceeds the 5 MB size limit.',
        httpStatus: 400,
        failureStage: 'IMAGE_VALIDATION_FAILED',
        requestId,
      });
    }
    const verifiedMime = verifyImageMagicBytes(buffer, declaredMime);
    if (!verifiedMime) {
      throw new AiPhotoAnalysisError({
        message: 'Image magic bytes do not match declared MIME type.',
        userMessage: 'Image file appears corrupted or does not match a valid JPG, PNG, or WEBP image.',
        httpStatus: 422,
        failureStage: 'IMAGE_VALIDATION_FAILED',
        requestId,
      });
    }
    return { mimeType: verifiedMime, data: buffer.toString('base64'), byteLength: buffer.length };
  }

  let filePath: string | null = null;
  if (trimmed.startsWith('/uploads/')) {
    filePath = resolveSafeUploadPath(trimmed.replace('/uploads/', ''));
  } else if (trimmed.startsWith('/src/assets/images/')) {
    const cleanName = path.basename(trimmed);
    const baseDir = path.resolve(process.cwd(), 'src', 'assets', 'images');
    const resolved = path.resolve(baseDir, cleanName);
    if (resolved.startsWith(baseDir + path.sep)) {
      filePath = resolved;
    }
  } else if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    filePath = resolveSafeUploadPath(trimmed);
  }

  if (!filePath || !fs.existsSync(filePath)) {
    throw new AiPhotoAnalysisError({
      message: `Image file not found on server for path reference.`,
      userMessage: 'The uploaded photograph could not be located on the server. Please upload it again.',
      httpStatus: 404,
      failureStage: 'IMAGE_PROCESSING_FAILED',
      requestId,
    });
  }

  const stat = fs.statSync(filePath);
  if (stat.size === 0) {
    throw new AiPhotoAnalysisError({
      message: 'Image file on disk is empty (0 bytes).',
      userMessage: 'The uploaded image file is empty. Please choose another photograph.',
      httpStatus: 422,
      failureStage: 'IMAGE_VALIDATION_FAILED',
      requestId,
    });
  }
  if (stat.size > MAX_IMAGE_BYTES) {
    throw new AiPhotoAnalysisError({
      message: `Image file exceeds max size (${stat.size} bytes).`,
      userMessage: 'Image exceeds the 5 MB size limit.',
      httpStatus: 400,
      failureStage: 'IMAGE_VALIDATION_FAILED',
      requestId,
    });
  }

  const buffer = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const expectedMime =
    ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : undefined;
  const verifiedMime = verifyImageMagicBytes(buffer, expectedMime);
  if (!verifiedMime) {
    throw new AiPhotoAnalysisError({
      message: 'Image file on disk failed magic-byte verification.',
      userMessage: 'Image file appears corrupted or is not a valid JPG, PNG, or WEBP photograph.',
      httpStatus: 422,
      failureStage: 'IMAGE_VALIDATION_FAILED',
      requestId,
    });
  }

  return { mimeType: verifiedMime, data: buffer.toString('base64'), byteLength: buffer.length };
}

function loadLocalImageAsBase64(imageUrl: string): { mimeType: string; data: string } | null {
  try {
    const loaded = loadAndValidateImage(imageUrl, 'internal');
    return { mimeType: loaded.mimeType, data: loaded.data };
  } catch {
    return null;
  }
}

function normalizeExtractedCategory(rawCategory?: string | null): ItemCategory {
  if (!rawCategory) return 'Other';
  const clean = rawCategory.trim().toLowerCase();
  const exact = ITEM_CATEGORIES.find((c) => c.toLowerCase() === clean);
  if (exact) return exact;
  if (clean.includes('bag') || clean.includes('wallet') || clean.includes('backpack') || clean.includes('purse')) {
    return 'Bags & Wallets';
  }
  if (
    clean.includes('electron') ||
    clean.includes('laptop') ||
    clean.includes('phone') ||
    clean.includes('smartphone') ||
    clean.includes('headphone') ||
    clean.includes('earbud') ||
    clean.includes('camera') ||
    clean.includes('tablet') ||
    clean.includes('charger')
  ) {
    return 'Electronics';
  }
  if (clean.includes('doc') || clean.includes('id') || clean.includes('passport') || clean.includes('card')) {
    return 'Documents';
  }
  if (clean.includes('cloth') || clean.includes('jacket') || clean.includes('coat') || clean.includes('apparel')) {
    return 'Clothing';
  }
  if (clean.includes('jewel') || clean.includes('ring') || clean.includes('necklace') || clean.includes('bracelet')) {
    return 'Jewelry';
  }
  if (clean.includes('key')) return 'Keys';
  if (clean.includes('book') || clean.includes('notebook')) return 'Books';
  if (clean.includes('accessor') || clean.includes('watch') || clean.includes('glasses') || clean.includes('sunglass')) {
    return 'Accessories';
  }
  if (clean.includes('personal') || clean.includes('bottle')) return 'Personal Belongings';
  return 'Other';
}

const cleanNullableStr = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((v) => {
    if (v === null || v === undefined) return '';
    const trimmed = v.trim();
    if (trimmed.toLowerCase() === 'null') return '';
    return trimmed;
  });

const geminiPhotoResponseSchema = z.object({
  itemName: cleanNullableStr,
  category: cleanNullableStr,
  brand: cleanNullableStr,
  primaryColor: cleanNullableStr,
  secondaryColor: cleanNullableStr,
  itemType: cleanNullableStr,
  modelInfo: cleanNullableStr,
  shape: cleanNullableStr,
  material: cleanNullableStr,
  distinctiveFeatures: cleanNullableStr,
  accessories: z
    .union([z.array(z.string()), z.null(), z.undefined()])
    .transform((arr) =>
      Array.isArray(arr) ? arr.map((s) => s.trim()).filter(Boolean) : []
    ),
  visibleDamage: cleanNullableStr,
  visibleText: cleanNullableStr,
  suggestedDescription: cleanNullableStr,
});

export function parseGeminiJsonPayload(rawText: string): unknown {
  let cleaned = rawText.trim();
  cleaned = cleaned
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Malformed JSON payload in Gemini response.');
  }
}

function classifyGeminiApiError(err: unknown, requestId: string): AiPhotoAnalysisError {
  if (err instanceof AiPhotoAnalysisError) return err;

  const rawMsg = err instanceof Error ? err.message : String(err);
  const lower = rawMsg.toLowerCase();
  const statusMatch = /\b(400|401|403|404|429|500|502|503|504)\b/.exec(rawMsg);
  const code = statusMatch ? Number(statusMatch[1]) : 0;

  if (
    code === 401 ||
    code === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('unauthorized')
  ) {
    return new AiPhotoAnalysisError({
      message: `Gemini auth failure: ${rawMsg}`,
      userMessage: 'Unable to analyze this image because AI authentication failed. Please check the configured API key.',
      httpStatus: 502,
      failureStage: 'AI_AUTHENTICATION_FAILED',
      requestId,
    });
  }

  if (code === 404 || lower.includes('not_found') || lower.includes('model') && lower.includes('not found')) {
    return new AiPhotoAnalysisError({
      message: `Gemini model unavailable: ${rawMsg}`,
      userMessage: 'Unable to analyze this image because the configured vision model is unavailable.',
      httpStatus: 502,
      failureStage: 'AI_MODEL_UNAVAILABLE',
      requestId,
    });
  }

  if (code === 429 || lower.includes('resource_exhausted') || lower.includes('quota') || lower.includes('rate limit')) {
    return new AiPhotoAnalysisError({
      message: `Gemini rate limited: ${rawMsg}`,
      userMessage: 'AI image analysis is temporarily rate-limited. Please wait a moment and retry.',
      httpStatus: 429,
      failureStage: 'AI_RATE_LIMITED',
      requestId,
      rateLimited: true,
    });
  }

  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('aborted') || code === 504) {
    return new AiPhotoAnalysisError({
      message: `Gemini request timed out: ${rawMsg}`,
      userMessage: 'Unable to analyze this image because the AI service timed out. Please try again.',
      httpStatus: 504,
      failureStage: 'AI_REQUEST_FAILED',
      requestId,
      diagnosticDetail: rawMsg.slice(0, 200),
    });
  }

  if (
    code === 503 ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded')
  ) {
    const sanitized = rawMsg
      .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
      .slice(0, 260);
    return new AiPhotoAnalysisError({
      message: `Gemini temporarily unavailable (503): ${sanitized}`,
      userMessage: 'AI vision service is temporarily experiencing high demand. Please try again in a moment.',
      httpStatus: 503,
      failureStage: 'AI_MODEL_UNAVAILABLE',
      requestId,
      diagnosticDetail: sanitized,
    });
  }

  const sanitizedDetail = rawMsg
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .slice(0, 260);

  return new AiPhotoAnalysisError({
    message: `Gemini request failed: ${sanitizedDetail}`,
    userMessage: 'Unable to analyze this image. Please try again.',
    httpStatus: 502,
    failureStage: 'AI_REQUEST_FAILED',
    requestId,
    diagnosticDetail: sanitizedDetail,
  });
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function extractItemDetailsFromPhotos(
  imageUrls: string[],
  options: { bypassCache?: boolean; requestId?: string } = {}
): Promise<AiPhotoExtractionResult> {
  const requestId = options.requestId || crypto.randomUUID().slice(0, 8);
  const startTime = Date.now();

  logAiStage(requestId, 'IMAGE_PROCESSING_STARTED', {
    imageCount: imageUrls.length,
    bypassCache: Boolean(options.bypassCache),
  });

  const validImages: Array<{ url: string; loaded: { mimeType: string; data: string; byteLength: number } }> = [];
  for (const url of imageUrls.slice(0, 2)) {
    try {
      const loaded = loadAndValidateImage(url, requestId);
      validImages.push({ url, loaded });
    } catch (err) {
      const mapped = classifyGeminiApiError(err, requestId);
      logAiStage(requestId, mapped.failureStage, {
        error: mapped.message,
        httpStatus: mapped.httpStatus,
      });
      throw mapped;
    }
  }

  if (validImages.length === 0) {
    const err = new AiPhotoAnalysisError({
      message: 'No valid images provided.',
      userMessage: 'Please upload at least one valid JPG, JPEG, PNG, or WEBP image.',
      httpStatus: 400,
      failureStage: 'IMAGE_VALIDATION_FAILED',
      requestId,
    });
    logAiStage(requestId, err.failureStage, { error: err.message });
    throw err;
  }

  logAiStage(requestId, 'IMAGE_PROCESSING_COMPLETED', {
    imageCount: validImages.length,
    mimeTypes: validImages.map((i) => i.loaded.mimeType),
    byteSizes: validImages.map((i) => i.loaded.byteLength),
  });

  const hash = crypto.createHash('sha256');
  for (const img of validImages) {
    hash.update(img.loaded.data);
  }
  const imageHash = hash.digest('hex');

  if (!options.bypassCache) {
    const cachedRow = db.prepare('SELECT result_json FROM ai_analysis_cache WHERE image_hash = ?').get(imageHash);
    if (cachedRow && cachedRow.result_json) {
      try {
        const parsed = JSON.parse(String(cachedRow.result_json)) as AiPhotoExtractionResult;
        if (parsed.aiSource === 'gemini' && (parsed.itemName || parsed.itemType || parsed.primaryColor)) {
          logAiStage(requestId, 'AI_ANALYSIS_COMPLETED', {
            cached: true,
            durationMs: Date.now() - startTime,
            category: parsed.category,
          });
          return { ...parsed, cached: true, requestId };
        }
      } catch {
        // Ignore corrupt cache row and recompute
      }
    }
  }

  const ai = getGeminiClient();
  if (!ai) {
    const err = new AiPhotoAnalysisError({
      message: 'GEMINI_API_KEY is missing or unconfigured on the server.',
      userMessage: 'AI image analysis is not configured on the server.',
      httpStatus: 503,
      failureStage: 'AI_AUTHENTICATION_FAILED',
      requestId,
    });
    logAiStage(requestId, err.failureStage, { error: err.message });
    throw err;
  }

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = validImages.map(
    (img) => ({
      inlineData: {
        mimeType: img.loaded.mimeType,
        data: img.loaded.data,
      },
    })
  );

  parts.push({
    text: [
      'Inspect the uploaded lost-item photograph(s) carefully and extract ONLY clearly observable visual attributes.',
      `Choose category strictly from: ${ITEM_CATEGORIES.join(', ')}.`,
      'CRITICAL ACCURACY RULES:',
      '- NEVER invent or guess a brand or model if no logo, wordmark, or unmistakable design signature is visible; return "Unknown".',
      '- Return "None" for secondaryColor if only one color is visible.',
      '- Return concise, factual values for itemName (e.g. "Black Over-Ear Wireless Headphones", "Black Smartphone"), itemType, primaryColor, secondaryColor, shape, material, distinctiveFeatures, visibleDamage, visibleText.',
      '- Generate a brief factual suggestedDescription summarizing what is visible in the photo.',
    ].join('\n'),
  });

  const modelCandidates: Array<{
    model: string;
    useLowThinking: boolean;
    backoffMs: number;
    timeoutMs: number;
  }> = [
    { model: GEMINI_VISION_MODEL, useLowThinking: true, backoffMs: 0, timeoutMs: PRIMARY_MODEL_TIMEOUT_MS },
    { model: 'gemini-3.5-flash-lite', useLowThinking: false, backoffMs: 250, timeoutMs: FALLBACK_MODEL_TIMEOUT_MS },
    { model: 'gemini-3.5-flash-lite', useLowThinking: false, backoffMs: 1200, timeoutMs: FALLBACK_MODEL_TIMEOUT_MS },
  ];

  let lastErr: unknown = null;
  for (let idx = 0; idx < modelCandidates.length; idx++) {
    const candidate = modelCandidates[idx];
    if (candidate.backoffMs > 0) {
      await new Promise((r) => setTimeout(r, candidate.backoffMs));
    }

    logAiStage(requestId, 'AI_REQUEST_SENT', {
      attempt: idx + 1,
      model: candidate.model,
      imageCount: validImages.length,
      mimeTypes: validImages.map((i) => i.loaded.mimeType),
      byteSizes: validImages.map((i) => i.loaded.byteLength),
    });

    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: candidate.model,
          contents: { parts },
          config: {
            systemInstruction:
              'You are an accurate visual lost-and-found analyst. Return strictly factual JSON describing only what is visibly present in the image(s). When uncertain about brand or model, output "Unknown".',
            ...(candidate.useLowThinking ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                itemName: { type: Type.STRING },
                category: { type: Type.STRING },
                brand: { type: Type.STRING },
                primaryColor: { type: Type.STRING },
                secondaryColor: { type: Type.STRING },
                itemType: { type: Type.STRING },
                modelInfo: { type: Type.STRING },
                shape: { type: Type.STRING },
                material: { type: Type.STRING },
                distinctiveFeatures: { type: Type.STRING },
                accessories: { type: Type.ARRAY, items: { type: Type.STRING } },
                visibleDamage: { type: Type.STRING },
                visibleText: { type: Type.STRING },
                suggestedDescription: { type: Type.STRING },
              },
              required: [
                'itemName',
                'category',
                'brand',
                'primaryColor',
                'secondaryColor',
                'itemType',
                'modelInfo',
                'shape',
                'material',
                'distinctiveFeatures',
                'accessories',
                'visibleDamage',
                'visibleText',
                'suggestedDescription',
              ],
            },
          },
        }),
        candidate.timeoutMs,
        `Gemini vision generateContent (${candidate.model})`
      );

      const finishReason = response.candidates?.[0]?.finishReason;
      const rawText = (response.text ?? '').trim();

      logAiStage(requestId, 'AI_RESPONSE_RECEIVED', {
        attempt: idx + 1,
        model: candidate.model,
        durationMs: Date.now() - startTime,
        finishReason: finishReason ?? 'UNKNOWN',
        textLength: rawText.length,
      });

      if (!rawText) {
        const emptyErr = new AiPhotoAnalysisError({
          message: `Gemini returned an empty response (finishReason=${String(finishReason ?? 'none')}).`,
          userMessage: 'Unable to analyze this image because the AI returned an empty response. Please try again.',
          httpStatus: 502,
          failureStage: 'AI_RESPONSE_EMPTY',
          requestId,
        });
        logAiStage(requestId, emptyErr.failureStage, { finishReason, model: candidate.model });
        throw emptyErr;
      }

      let parsedJson: unknown;
      try {
        parsedJson = parseGeminiJsonPayload(rawText);
      } catch (parseErr) {
        const err = new AiPhotoAnalysisError({
          message: `Failed to parse Gemini JSON output: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`,
          userMessage: 'Unable to analyze this image due to an unexpected AI response format. Please try again.',
          httpStatus: 502,
          failureStage: 'AI_RESPONSE_PARSE_FAILED',
          requestId,
        });
        logAiStage(requestId, err.failureStage, { error: err.message, model: candidate.model });
        throw err;
      }

      logAiStage(requestId, 'AI_RESPONSE_PARSED', { attempt: idx + 1, model: candidate.model });

      const validated = geminiPhotoResponseSchema.safeParse(parsedJson);
      if (!validated.success) {
        const err = new AiPhotoAnalysisError({
          message: `Gemini response failed schema validation: ${validated.error.issues[0]?.message ?? 'Invalid schema'}`,
          userMessage: 'Unable to analyze this image due to incomplete AI attributes. Please try again.',
          httpStatus: 502,
          failureStage: 'AI_RESPONSE_PARSE_FAILED',
          requestId,
        });
        logAiStage(requestId, err.failureStage, { error: err.message, model: candidate.model });
        throw err;
      }

      const d = validated.data;
      if (!d.itemName && !d.itemType && !d.primaryColor) {
        const err = new AiPhotoAnalysisError({
          message: 'Gemini returned empty object attributes.',
          userMessage: 'Could not identify item details from this image. Try a clearer photograph.',
          httpStatus: 422,
          failureStage: 'AI_RESPONSE_EMPTY',
          requestId,
        });
        logAiStage(requestId, err.failureStage, { error: err.message, model: candidate.model });
        throw err;
      }

      logAiStage(requestId, 'AI_RESPONSE_VALIDATED', {
        model: candidate.model,
        category: normalizeExtractedCategory(d.category),
        hasItemName: Boolean(d.itemName),
        hasPrimaryColor: Boolean(d.primaryColor),
      });

      const now = new Date().toISOString();
      const result: AiPhotoExtractionResult = {
        itemName: d.itemName || d.itemType || '',
        category: normalizeExtractedCategory(d.category),
        brand: d.brand || 'Unknown',
        primaryColor: d.primaryColor || '',
        secondaryColor: d.secondaryColor || 'None',
        itemType: d.itemType || '',
        modelInfo: d.modelInfo || 'Unknown',
        shape: d.shape || '',
        material: d.material || '',
        distinctiveFeatures: d.distinctiveFeatures || '',
        accessories: d.accessories,
        visibleDamage: d.visibleDamage || '',
        visibleText: d.visibleText || '',
        suggestedDescription: d.suggestedDescription || '',
        aiSource: 'gemini',
        analyzedAt: now,
        cached: false,
        rateLimited: false,
        requestId,
        statusNote: 'AI analysis completed. Please review the suggested details.',
      };

      db.prepare(
        'INSERT OR REPLACE INTO ai_analysis_cache (image_hash, result_json, created_at) VALUES (?, ?, ?)'
      ).run(imageHash, JSON.stringify(result), now);

      logAiStage(requestId, 'AI_ANALYSIS_COMPLETED', {
        model: candidate.model,
        durationMs: Date.now() - startTime,
        cached: false,
        category: result.category,
      });

      return result;
    } catch (err) {
      lastErr = err;
      const classified = classifyGeminiApiError(err, requestId);
      const isRetryable =
        classified.failureStage === 'AI_MODEL_UNAVAILABLE' ||
        classified.failureStage === 'AI_REQUEST_FAILED';
      if (idx < modelCandidates.length - 1 && isRetryable) {
        logAiStage(requestId, 'AI_REQUEST_RETRY', {
          attempt: idx + 1,
          failedModel: candidate.model,
          nextModel: modelCandidates[idx + 1].model,
          error: classified.message,
        });
        continue;
      }
      logAiStage(requestId, classified.failureStage, {
        attempt: idx + 1,
        model: candidate.model,
        durationMs: Date.now() - startTime,
        httpStatus: classified.httpStatus,
        error: classified.message,
      });
      throw classified;
    }
  }

  throw classifyGeminiApiError(lastErr, requestId);
}

export async function analyzeItemWithGemini(input: {
  itemName: string;
  category: string;
  brand: string;
  primaryColor: string;
  secondaryColor: string;
  description: string;
  distinctiveFeatures: string;
  imageUrls: string[];
}): Promise<AiAnalysisResult> {
  const fallback: AiAnalysisResult = {
    objectCategory: input.category || 'unknown',
    objectType: input.itemName || 'unknown',
    brand: input.brand && input.brand.trim() ? input.brand.trim() : 'unknown',
    mainColor: input.primaryColor || 'unknown',
    secondaryColor: input.secondaryColor || 'unknown',
    shape: 'unknown',
    material: 'unknown',
    visibleText: 'unknown',
    distinctiveCharacteristics: input.distinctiveFeatures
      ? input.distinctiveFeatures
          .split(/[.;,]+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 5)
      : [],
    accessories: [],
    visibleDamage: 'unknown',
    uniqueIdentifiers: 'unknown',
    summary: `${input.primaryColor} ${input.brand !== 'Unknown' ? input.brand : ''} ${input.itemName}`.trim(),
    aiSource: 'heuristic-fallback',
    analyzedAt: new Date().toISOString(),
  };

  const ai = getGeminiClient();
  if (!ai) {
    return fallback;
  }

  try {
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    for (const url of input.imageUrls.slice(0, 2)) {
      const img = loadLocalImageAsBase64(url);
      if (img) {
        parts.push({ inlineData: img });
      }
    }

    parts.push({
      text: [
        'Analyze this lost/found item report and any attached photographs.',
        'Extract only observable or stated public attributes. Do NOT guess brands, text, or damage if not clearly visible or stated—use "unknown".',
        `Item name: ${input.itemName}`,
        `Category: ${input.category}`,
        `Stated brand: ${input.brand || 'unknown'}`,
        `Primary color: ${input.primaryColor}`,
        `Secondary color: ${input.secondaryColor || 'unknown'}`,
        `Description: ${input.description}`,
        `Public distinctive marks: ${input.distinctiveFeatures || 'none provided'}`,
      ].join('\n'),
    });

    let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
    for (const model of ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const) {
      try {
        response = await withTimeout(
          ai.models.generateContent({
            model,
            contents: { parts },
            config: {
              systemInstruction:
                'You are a forensic lost-and-found analyst. Return strictly factual structured JSON. If an attribute cannot be determined confidently, return "unknown" or an empty list.',
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  objectCategory: { type: Type.STRING },
                  objectType: { type: Type.STRING },
                  brand: { type: Type.STRING },
                  mainColor: { type: Type.STRING },
                  secondaryColor: { type: Type.STRING },
                  shape: { type: Type.STRING },
                  material: { type: Type.STRING },
                  visibleText: { type: Type.STRING },
                  distinctiveCharacteristics: { type: Type.ARRAY, items: { type: Type.STRING } },
                  accessories: { type: Type.ARRAY, items: { type: Type.STRING } },
                  visibleDamage: { type: Type.STRING },
                  uniqueIdentifiers: { type: Type.STRING },
                  summary: { type: Type.STRING },
                },
                required: [
                  'objectCategory',
                  'objectType',
                  'brand',
                  'mainColor',
                  'secondaryColor',
                  'shape',
                  'material',
                  'visibleText',
                  'distinctiveCharacteristics',
                  'accessories',
                  'visibleDamage',
                  'uniqueIdentifiers',
                  'summary',
                ],
              },
            },
          }),
          model === 'gemini-4-hydrogen' ? PRIMARY_MODEL_TIMEOUT_MS : FALLBACK_MODEL_TIMEOUT_MS,
          `analyzeItemWithGemini (${model})`
        );
        break;
      } catch (modelErr) {
        const msg = modelErr instanceof Error ? modelErr.message.toLowerCase() : String(modelErr).toLowerCase();
        if (
          model === 'gemini-4-hydrogen' &&
          (msg.includes('503') || msg.includes('unavailable') || msg.includes('timed out') || msg.includes('timeout'))
        ) {
          continue;
        }
        throw modelErr;
      }
    }

    let rawJsonText2 = response?.text ?? '{}';
    rawJsonText2 = rawJsonText2.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/, '');
    const parsed = JSON.parse(rawJsonText2.trim()) as Omit<
      AiAnalysisResult,
      'aiSource' | 'analyzedAt'
    >;

    return {
      ...fallback,
      ...parsed,
      aiSource: 'gemini',
      analyzedAt: new Date().toISOString(),
    };
  } catch (err) {
    console.warn('Gemini image/text analysis failed, using structured heuristic fallback:', err);
    return fallback;
  }
}

export async function generateItemEmbedding(text: string): Promise<number[] | null> {
  const ai = getGeminiClient();
  if (!ai) return null;
  try {
    const res = await ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: text,
    });
    const values = res.embeddings?.[0]?.values;
    return Array.isArray(values) && values.length > 0 ? values : null;
  } catch (err) {
    console.warn('Gemini embedding generation failed, using token similarity fallback:', err);
    return null;
  }
}

export async function generateDetectiveQuestions(
  targetItem: ItemReport
): Promise<{ questions: VerificationQuestion[]; aiSource: 'gemini' | 'heuristic-fallback' }> {
  const confidential = targetItem.confidentialAttributes ?? '';
  const fallback = buildFallbackQuestions(
    confidential,
    targetItem.itemName,
    targetItem.category
  );

  const ai = getGeminiClient();
  if (!ai || !confidential.trim()) {
    return { questions: fallback, aiSource: 'heuristic-fallback' };
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: [
        `Generate 3 to 4 ownership verification questions for a ${targetItem.itemName} (${targetItem.category}).`,
        `Use ONLY these confidential details as ground truth for what to ask about, WITHOUT revealing or hinting at the answers in the questions:`,
        `CONFIDENTIAL RECORD: ${confidential}`,
        `PUBLIC DESCRIPTION: ${targetItem.description}`,
      ].join('\n'),
      config: {
        systemInstruction:
          'You are an impartial lost-and-found detective. Generate 3 to 4 open-ended ownership verification questions. NEVER leak, quote, or hint at the confidential answers inside the question text.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              category: { type: Type.STRING },
              prompt: { type: Type.STRING },
            },
            required: ['id', 'category', 'prompt'],
          },
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '[]').trim()) as VerificationQuestion[];
    if (Array.isArray(parsed) && parsed.length >= 3) {
      return {
        questions: parsed.slice(0, 5).map((q, idx) => ({
          id: q.id || `q${idx + 1}`,
          category: q.category || 'Ownership Detail',
          prompt: q.prompt,
        })),
        aiSource: 'gemini',
      };
    }
    return { questions: fallback, aiSource: 'heuristic-fallback' };
  } catch (err) {
    console.warn('Gemini question generation failed, using fallback:', err);
    return { questions: fallback, aiSource: 'heuristic-fallback' };
  }
}

export async function evaluateVerificationAnswersAI(
  confidentialAttributes: string,
  questions: VerificationQuestion[],
  submittedAnswers: Record<string, string>
): Promise<VerificationEvaluation> {
  const fallback = evaluateAnswersHeuristically(
    confidentialAttributes,
    questions,
    submittedAnswers
  );

  const ai = getGeminiClient();
  if (!ai || !confidentialAttributes.trim()) {
    return fallback;
  }

  try {
    const qaText = questions
      .map((q) => `Q (${q.category}): ${q.prompt}\nClaimant Answer: ${submittedAnswers[q.id] ?? '(missing)'}`)
      .join('\n\n');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: [
        `Compare the claimant's answers against the confidential item record.`,
        `CONFIDENTIAL RECORD: ${confidentialAttributes}`,
        `CLAIMANT RESPONSES:\n${qaText}`,
      ].join('\n\n'),
      config: {
        systemInstruction:
          'Evaluate ownership verification answers strictly against the confidential record. Never recommend final ownership release without human confirmation—use provisionally_verified when strong, review_required when partial, additional_information_required when incomplete, or rejected when contradictory.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            overallScore: { type: Type.INTEGER },
            correctDetails: { type: Type.ARRAY, items: { type: Type.STRING } },
            partialDetails: { type: Type.ARRAY, items: { type: Type.STRING } },
            contradictions: { type: Type.ARRAY, items: { type: Type.STRING } },
            missingAnswers: { type: Type.ARRAY, items: { type: Type.STRING } },
            recommendedStatus: { type: Type.STRING },
            rationale: { type: Type.STRING },
          },
          required: [
            'overallScore',
            'correctDetails',
            'partialDetails',
            'contradictions',
            'missingAnswers',
            'recommendedStatus',
            'rationale',
          ],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as Omit<VerificationEvaluation, 'aiSource'>;
    const allowedStatuses = new Set([
      'additional_information_required',
      'review_required',
      'provisionally_verified',
      'rejected',
    ]);
    const safeStatus = allowedStatuses.has(parsed.recommendedStatus)
      ? parsed.recommendedStatus
      : fallback.recommendedStatus;

    return {
      ...parsed,
      overallScore: Math.max(0, Math.min(100, Number(parsed.overallScore ?? fallback.overallScore))),
      recommendedStatus: safeStatus,
      aiSource: 'gemini',
    };
  } catch (err) {
    console.warn('Gemini answer evaluation failed, using structured heuristic fallback:', err);
    return fallback;
  }
}

export async function generateRecoverySummary(context: {
  caseReference: string;
  itemName: string;
  confidenceScore: number;
  verificationStatus: string;
  stage: string;
}): Promise<string> {
  const fallback = `Case ${context.caseReference} tracks recovery of "${context.itemName}" (AI confidence ${context.confidenceScore}%, verification: ${context.verificationStatus.replace(/_/g, ' ')}, current stage: ${context.stage.replace(/_/g, ' ')}).`;
  const ai = getGeminiClient();
  if (!ai) return fallback;
  try {
    const res = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Write a concise 2-sentence factual recovery case brief (no confidential details) for: ${JSON.stringify(context)}`,
    });
    return res.text?.trim() || fallback;
  } catch {
    return fallback;
  }
}
