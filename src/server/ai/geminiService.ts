import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, Type } from '@google/genai';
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

function loadLocalImageAsBase64(imageUrl: string): { mimeType: string; data: string } | null {
  try {
    if (imageUrl.startsWith('data:image/')) {
      const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(imageUrl.trim());
      if (match) {
        const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
        return { mimeType, data: match[2] };
      }
    }
    let filePath: string | null = null;
    if (imageUrl.startsWith('/uploads/')) {
      filePath = resolveSafeUploadPath(imageUrl.replace('/uploads/', ''));
    } else if (imageUrl.startsWith('/src/assets/images/')) {
      const cleanName = path.basename(imageUrl);
      const baseDir = path.resolve(process.cwd(), 'src', 'assets', 'images');
      const resolved = path.resolve(baseDir, cleanName);
      if (resolved.startsWith(baseDir + path.sep)) {
        filePath = resolved;
      }
    } else if (!imageUrl.startsWith('http')) {
      filePath = resolveSafeUploadPath(imageUrl);
    }
    if (!filePath || !fs.existsSync(filePath)) return null;
    const ext = path.extname(filePath).toLowerCase();
    const mimeType =
      ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    const data = fs.readFileSync(filePath).toString('base64');
    return { mimeType, data };
  } catch {
    return null;
  }
}

function normalizeExtractedCategory(rawCategory?: string): ItemCategory {
  if (!rawCategory) return 'Other';
  const clean = rawCategory.trim().toLowerCase();
  const exact = ITEM_CATEGORIES.find((c) => c.toLowerCase() === clean);
  if (exact) return exact;
  if (clean.includes('bag') || clean.includes('wallet') || clean.includes('backpack') || clean.includes('purse')) {
    return 'Bags & Wallets';
  }
  if (clean.includes('electron') || clean.includes('laptop') || clean.includes('phone') || clean.includes('headphone') || clean.includes('camera')) {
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
  if (clean.includes('accessor') || clean.includes('watch') || clean.includes('glasses')) return 'Accessories';
  if (clean.includes('personal') || clean.includes('bottle')) return 'Personal Belongings';
  return 'Other';
}

export async function extractItemDetailsFromPhotos(imageUrls: string[]): Promise<AiPhotoExtractionResult> {
  const validImages = imageUrls
    .slice(0, 2)
    .map((url) => ({ url, loaded: loadLocalImageAsBase64(url) }))
    .filter((entry): entry is { url: string; loaded: { mimeType: string; data: string } } => Boolean(entry.loaded));

  const now = new Date().toISOString();
  const emptyFallback: AiPhotoExtractionResult = {
    itemName: '',
    category: 'Other',
    brand: 'Unknown',
    primaryColor: '',
    secondaryColor: 'None',
    itemType: '',
    modelInfo: 'Unknown',
    shape: '',
    material: '',
    distinctiveFeatures: '',
    accessories: [],
    visibleDamage: '',
    visibleText: '',
    suggestedDescription: '',
    aiSource: 'heuristic-fallback',
    analyzedAt: now,
    cached: false,
    rateLimited: false,
  };

  if (validImages.length === 0) {
    return {
      ...emptyFallback,
      statusNote: 'No readable photograph provided. Enter item details manually.',
    };
  }

  const hash = crypto.createHash('sha256');
  for (const img of validImages) {
    hash.update(img.loaded.data);
  }
  const imageHash = hash.digest('hex');

  const cachedRow = db.prepare('SELECT result_json FROM ai_analysis_cache WHERE image_hash = ?').get(imageHash);
  if (cachedRow && cachedRow.result_json) {
    try {
      const parsed = JSON.parse(String(cachedRow.result_json)) as AiPhotoExtractionResult;
      return { ...parsed, cached: true };
    } catch {
      // Ignore corrupt cache row and recompute
    }
  }

  const ai = getGeminiClient();
  if (!ai) {
    return {
      ...emptyFallback,
      statusNote: 'AI photo extraction service is not configured. Please enter the visible item details manually.',
    };
  }

  try {
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = validImages.map(
      (img) => ({ inlineData: img.loaded })
    );

    parts.push({
      text: [
        'Inspect the uploaded lost-item photograph(s) carefully and extract ONLY clearly observable visual attributes.',
        `Choose category strictly from: ${ITEM_CATEGORIES.join(', ')}.`,
        'CRITICAL ACCURACY RULES:',
        '- NEVER invent or guess a brand or model if no logo, wordmark, or unmistakable design signature is visible; return "Unknown".',
        '- Return "None" for secondaryColor if only one color is visible.',
        '- Return concise, factual values for itemName (e.g. "Matte Black Over-Ear Headphones"), itemType, primaryColor, secondaryColor, shape, material, distinctiveFeatures, visibleDamage, visibleText.',
        '- Generate a brief factual suggestedDescription summarizing what is visible in the photo (this is an optional helper draft for the owner).',
      ].join('\n'),
    });

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: { parts },
      config: {
        systemInstruction:
          'You are an accurate visual lost-and-found analyst. Return strictly factual JSON describing only what is visibly present in the image(s). When uncertain about brand or model, output "Unknown".',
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
    });

    let rawJsonText = response.text ?? '{}';
    rawJsonText = rawJsonText.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/, '');
    const parsed = JSON.parse(rawJsonText.trim()) as {
      itemName?: string;
      category?: string;
      brand?: string;
      primaryColor?: string;
      secondaryColor?: string;
      itemType?: string;
      modelInfo?: string;
      shape?: string;
      material?: string;
      distinctiveFeatures?: string;
      accessories?: string[];
      visibleDamage?: string;
      visibleText?: string;
      suggestedDescription?: string;
    };

    const result: AiPhotoExtractionResult = {
      itemName: parsed.itemName?.trim() || '',
      category: normalizeExtractedCategory(parsed.category),
      brand: parsed.brand?.trim() || 'Unknown',
      primaryColor: parsed.primaryColor?.trim() || '',
      secondaryColor: parsed.secondaryColor?.trim() || 'None',
      itemType: parsed.itemType?.trim() || '',
      modelInfo: parsed.modelInfo?.trim() || 'Unknown',
      shape: parsed.shape?.trim() || '',
      material: parsed.material?.trim() || '',
      distinctiveFeatures: parsed.distinctiveFeatures?.trim() || '',
      accessories: Array.isArray(parsed.accessories) ? parsed.accessories : [],
      visibleDamage: parsed.visibleDamage?.trim() || '',
      visibleText: parsed.visibleText?.trim() || '',
      suggestedDescription: parsed.suggestedDescription?.trim() || '',
      aiSource: 'gemini',
      analyzedAt: now,
      cached: false,
      rateLimited: false,
      statusNote: 'AI visual analysis completed. Review and edit any detail before continuing.',
    };

    db.prepare(
      'INSERT OR REPLACE INTO ai_analysis_cache (image_hash, result_json, created_at) VALUES (?, ?, ?)'
    ).run(imageHash, JSON.stringify(result), now);

    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const rateLimited = message.includes('429') || message.toLowerCase().includes('quota') || message.toLowerCase().includes('rate');
    console.warn('Gemini photo auto-fill failed, returning honest fallback:', err);
    return {
      ...emptyFallback,
      rateLimited,
      statusNote: rateLimited
        ? 'AI image analysis is temporarily rate-limited. You can fill in the item details manually or retry shortly.'
        : 'AI image analysis was temporarily unavailable. Enter your item details manually to continue.',
    };
  }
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

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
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
    });

    let rawJsonText2 = response.text ?? '{}';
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
