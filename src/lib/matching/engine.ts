import type {
  ItemReport,
  MatchClassification,
  MatchSignalBreakdown,
} from '../../types/reclaim.ts';

export interface MatchingWeights {
  semanticSimilarity: number;
  visualCharacteristics: number;
  categoryAndBrand: number;
  distinctiveFeatures: number;
  locationProximity: number;
  timeProximity: number;
}

export const DEFAULT_MATCHING_WEIGHTS: MatchingWeights = {
  semanticSimilarity: 0.25,
  visualCharacteristics: 0.25,
  categoryAndBrand: 0.15,
  distinctiveFeatures: 0.15,
  locationProximity: 0.10,
  timeProximity: 0.10,
};

export interface CandidateMatchResult {
  confidenceScore: number;
  classification: MatchClassification;
  matchingAttributes: string[];
  conflictingAttributes: string[];
  missingInformation: string[];
  explanation: string;
  recommendedAction: string;
  signalBreakdown: MatchSignalBreakdown;
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of',
  'with', 'by', 'from', 'is', 'was', 'were', 'are', 'my', 'i', 'it', 'near',
  'lost', 'found', 'item', 'very', 'some', 'has', 'have', 'had', 'this', 'that',
]);

const COLOR_FAMILIES: Record<string, string[]> = {
  black: ['black', 'matte black', 'charcoal', 'obsidian', 'graphite', 'dark', 'onyx'],
  silver: ['silver', 'aluminum', 'aluminium', 'metallic', 'grey', 'gray', 'space gray', 'chrome', 'steel'],
  blue: ['blue', 'navy', 'cobalt', 'slate blue', 'denim', 'indigo'],
  brown: ['brown', 'tan', 'leather', 'cognac', 'chestnut', 'walnut', 'camel'],
  white: ['white', 'ivory', 'cream', 'pearl', 'off-white'],
  red: ['red', 'crimson', 'burgundy', 'maroon'],
  green: ['green', 'olive', 'emerald', 'forest', 'sage'],
};

const SYNONYMS: Record<string, string> = {
  headphones: 'headset',
  headphone: 'headset',
  earphones: 'earbuds',
  earbud: 'earbuds',
  airpods: 'earbuds',
  notebook: 'laptop',
  ultrabook: 'laptop',
  macbook: 'laptop',
  bag: 'backpack',
  rucksack: 'backpack',
  satchel: 'backpack',
  billfold: 'wallet',
  cardholder: 'wallet',
  watch: 'smartwatch',
  timepiece: 'smartwatch',
  flask: 'bottle',
  tumbler: 'bottle',
  thermos: 'bottle',
  badge: 'id',
  card: 'id',
  campus: 'university',
  uni: 'university',
  college: 'university',
};

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((t) => SYNONYMS[t] ?? t)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

export function jaccardSimilarity(tokensA: string[], tokensB: string[]): number {
  if (tokensA.length === 0 || tokensB.length === 0) return 0;
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function cosineSimilarity(vecA?: number[] | null, vecB?: number[] | null): number | null {
  if (!vecA || !vecB || vecA.length === 0 || vecA.length !== vecB.length) {
    return null;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }
  if (normA === 0 || normB === 0) return null;
  const raw = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Math.max(0, Math.min(1, raw));
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function normalizeColor(color: string): string {
  const clean = color.trim().toLowerCase();
  if (!clean || clean === 'unknown') return 'unknown';
  for (const [family, variants] of Object.entries(COLOR_FAMILIES)) {
    if (variants.some((v) => clean.includes(v))) return family;
  }
  return clean;
}

function isKnown(val?: string | null): boolean {
  if (!val) return false;
  const clean = val.trim().toLowerCase();
  return clean.length > 0 && clean !== 'unknown' && clean !== 'n/a' && clean !== 'none';
}

export function classifyMatchScore(score: number): MatchClassification {
  if (score >= 85) return 'Strong potential match';
  if (score >= 70) return 'Likely match';
  if (score >= 50) return 'Possible match';
  return 'Low probability';
}

export function calculateCandidateMatch(
  lostItem: ItemReport,
  foundItem: ItemReport,
  weights: MatchingWeights = DEFAULT_MATCHING_WEIGHTS
): CandidateMatchResult {
  const matchingAttributes: string[] = [];
  const conflictingAttributes: string[] = [];
  const missingInformation: string[] = [];

  // 1. Semantic similarity (0..1)
  const lostSemanticText = [
    lostItem.itemName,
    lostItem.itemType ?? '',
    lostItem.modelInfo ?? '',
    lostItem.customCategory ?? '',
    lostItem.description,
    lostItem.aiAnalysis?.summary ?? '',
    lostItem.aiAnalysis?.objectType ?? '',
  ].join(' ');
  const foundSemanticText = [
    foundItem.itemName,
    foundItem.itemType ?? '',
    foundItem.modelInfo ?? '',
    foundItem.customCategory ?? '',
    foundItem.description,
    foundItem.aiAnalysis?.summary ?? '',
    foundItem.aiAnalysis?.objectType ?? '',
  ].join(' ');

  const embedSim = cosineSimilarity(lostItem.embedding, foundItem.embedding);
  const tokenSim = jaccardSimilarity(tokenize(lostSemanticText), tokenize(foundSemanticText));
  const semanticScore = embedSim !== null ? embedSim * 0.65 + tokenSim * 0.35 : tokenSim;

  // 2. Visual characteristics (0..1): primary color, secondary color, material/shape/objectType
  const lostPrimary = normalizeColor(lostItem.primaryColor || lostItem.aiAnalysis?.mainColor || '');
  const foundPrimary = normalizeColor(foundItem.primaryColor || foundItem.aiAnalysis?.mainColor || '');
  const lostSecondary = normalizeColor(lostItem.secondaryColor || lostItem.aiAnalysis?.secondaryColor || '');
  const foundSecondary = normalizeColor(foundItem.secondaryColor || foundItem.aiAnalysis?.secondaryColor || '');

  let visualScore = 0;
  let visualSignals = 0;

  if (lostPrimary !== 'unknown' && foundPrimary !== 'unknown') {
    visualSignals += 1.5;
    if (lostPrimary === foundPrimary) {
      visualScore += 1.5;
      matchingAttributes.push(`Matching primary color (${foundItem.primaryColor || foundPrimary})`);
    } else {
      conflictingAttributes.push(
        `Primary color differs (${lostItem.primaryColor} vs ${foundItem.primaryColor})`
      );
    }
  } else {
    missingInformation.push('Primary color missing on one report');
  }

  if (lostSecondary !== 'unknown' && foundSecondary !== 'unknown') {
    visualSignals += 0.75;
    if (lostSecondary === foundSecondary) {
      visualScore += 0.75;
      matchingAttributes.push(`Matching secondary accent (${foundItem.secondaryColor || foundSecondary})`);
    } else {
      visualScore += 0.15;
    }
  }

  const lostVisualTokens = tokenize(
    [
      lostItem.itemType ?? '',
      lostItem.modelInfo ?? '',
      lostItem.aiAnalysis?.objectType ?? '',
      lostItem.aiAnalysis?.material ?? '',
      lostItem.aiAnalysis?.shape ?? '',
      lostItem.itemName,
    ].join(' ')
  );
  const foundVisualTokens = tokenize(
    [
      foundItem.itemType ?? '',
      foundItem.modelInfo ?? '',
      foundItem.aiAnalysis?.objectType ?? '',
      foundItem.aiAnalysis?.material ?? '',
      foundItem.aiAnalysis?.shape ?? '',
      foundItem.itemName,
    ].join(' ')
  );
  if (lostVisualTokens.length > 0 && foundVisualTokens.length > 0) {
    visualSignals += 1;
    const typeMatch = jaccardSimilarity(lostVisualTokens, foundVisualTokens);
    visualScore += typeMatch;
    if (typeMatch >= 0.35) {
      matchingAttributes.push(`Consistent object form (${foundItem.itemType || foundItem.aiAnalysis?.objectType || foundItem.itemName})`);
    }
  }
  const normalizedVisual = visualSignals > 0 ? Math.min(1, visualScore / visualSignals) : 0;

  // 3. Category & Brand compatibility (0..1)
  const sameCategory = lostItem.category === foundItem.category;
  const lostBrand = lostItem.brand || lostItem.aiAnalysis?.brand || '';
  const foundBrand = foundItem.brand || foundItem.aiAnalysis?.brand || '';
  let catBrandScore = sameCategory ? 0.55 : 0.05;

  if (sameCategory) {
    matchingAttributes.push(`Same category (${lostItem.category})`);
  } else {
    conflictingAttributes.push(`Category mismatch (${lostItem.category} vs ${foundItem.category})`);
  }

  if (isKnown(lostBrand) && isKnown(foundBrand)) {
    if (lostBrand.trim().toLowerCase() === foundBrand.trim().toLowerCase()) {
      catBrandScore = sameCategory ? 1.0 : 0.65;
      matchingAttributes.push(`Matching brand (${foundBrand})`);
    } else {
      catBrandScore = sameCategory ? 0.2 : 0;
      conflictingAttributes.push(`Brand differs (${lostBrand} vs ${foundBrand})`);
    }
  } else {
    missingInformation.push('Brand unconfirmed on at least one report');
  }

  // 4. Distinctive features (0..1) — NEVER inspect confidentialAttributes in public explanation!
  const lostDistinctText = [
    lostItem.distinctiveFeatures,
    ...(lostItem.aiAnalysis?.distinctiveCharacteristics ?? []),
    lostItem.aiAnalysis?.visibleDamage ?? '',
    lostItem.aiAnalysis?.visibleText ?? '',
  ].join(' ');
  const foundDistinctText = [
    foundItem.distinctiveFeatures,
    ...(foundItem.aiAnalysis?.distinctiveCharacteristics ?? []),
    foundItem.aiAnalysis?.visibleDamage ?? '',
    foundItem.aiAnalysis?.visibleText ?? '',
  ].join(' ');

  const lostDistinctTokens = tokenize(lostDistinctText);
  const foundDistinctTokens = tokenize(foundDistinctText);
  let distinctiveScore: number | null = null;
  if (lostDistinctTokens.length > 0 && foundDistinctTokens.length > 0) {
    distinctiveScore = jaccardSimilarity(lostDistinctTokens, foundDistinctTokens);
    const shared = lostDistinctTokens.filter((t) => foundDistinctTokens.includes(t));
    if (shared.length > 0) {
      const uniqueShared = Array.from(new Set(shared)).slice(0, 4);
      matchingAttributes.push(`Shared visible markings (${uniqueShared.join(', ')})`);
    }
  } else {
    missingInformation.push('Limited public distinctive mark details');
  }

  // 5. Location proximity (0..1)
  let locationScore: number | null = null;
  if (
    lostItem.latitude !== null &&
    lostItem.longitude !== null &&
    foundItem.latitude !== null &&
    foundItem.longitude !== null
  ) {
    const distKm = haversineKm(
      lostItem.latitude,
      lostItem.longitude,
      foundItem.latitude,
      foundItem.longitude
    );
    if (distKm <= 0.4) {
      locationScore = 1.0;
      matchingAttributes.push(`Same immediate vicinity (${foundItem.generalLocation})`);
    } else if (distKm <= 1.5) {
      locationScore = 0.82;
      matchingAttributes.push(`Close geographic proximity (~${distKm.toFixed(1)} km apart)`);
    } else if (distKm <= 5) {
      locationScore = 0.55;
    } else if (distKm <= 20) {
      locationScore = 0.25;
    } else {
      locationScore = 0.05;
      conflictingAttributes.push(`Distant locations (~${Math.round(distKm)} km apart)`);
    }
  } else if (lostItem.generalLocation && foundItem.generalLocation) {
    const locSim = jaccardSimilarity(
      tokenize(lostItem.generalLocation),
      tokenize(foundItem.generalLocation)
    );
    locationScore = locSim > 0 ? Math.min(1, 0.35 + locSim * 0.65) : 0.2;
    if (locSim >= 0.4) {
      matchingAttributes.push(`Same general area (${foundItem.generalLocation})`);
    }
  } else {
    missingInformation.push('Precise area coordinates unavailable');
  }

  // 6. Time proximity (0..1)
  let timeScore: number | null = null;
  const lostDate = Date.parse(lostItem.reportedAt);
  const foundDate = Date.parse(foundItem.reportedAt);
  if (!Number.isNaN(lostDate) && !Number.isNaN(foundDate)) {
    const diffHours = (foundDate - lostDate) / (1000 * 60 * 60);
    // Found item reported slightly before lost report (>48h prior) is suspicious/conflicting
    if (diffHours < -48) {
      timeScore = 0.1;
      conflictingAttributes.push('Found date precedes reported loss window by more than 48h');
    } else {
      const absDays = Math.abs(diffHours) / 24;
      if (absDays <= 1) {
        timeScore = 1.0;
        matchingAttributes.push('Reported within the same 24-hour window');
      } else if (absDays <= 3) {
        timeScore = 0.8;
        matchingAttributes.push('Reported within a 3-day window');
      } else if (absDays <= 7) {
        timeScore = 0.55;
      } else if (absDays <= 21) {
        timeScore = 0.3;
      } else {
        timeScore = 0.1;
        conflictingAttributes.push('Reports separated by more than 3 weeks');
      }
    }
  } else {
    missingInformation.push('Timeline timestamps incomplete');
  }

  // Normalize available signals
  let weightedSum = 0;
  let availableWeightSum = 0;

  weightedSum += semanticScore * weights.semanticSimilarity;
  availableWeightSum += weights.semanticSimilarity;

  if (visualSignals > 0) {
    weightedSum += normalizedVisual * weights.visualCharacteristics;
    availableWeightSum += weights.visualCharacteristics;
  }

  weightedSum += catBrandScore * weights.categoryAndBrand;
  availableWeightSum += weights.categoryAndBrand;

  if (distinctiveScore !== null) {
    weightedSum += distinctiveScore * weights.distinctiveFeatures;
    availableWeightSum += weights.distinctiveFeatures;
  }

  if (locationScore !== null) {
    weightedSum += locationScore * weights.locationProximity;
    availableWeightSum += weights.locationProximity;
  }

  if (timeScore !== null) {
    weightedSum += timeScore * weights.timeProximity;
    availableWeightSum += weights.timeProximity;
  }

  let rawScore = availableWeightSum > 0 ? (weightedSum / availableWeightSum) * 100 : 0;

  // Anti-inflation guard: do NOT assign >= 50 simply because category matches
  const nonCategoryStrength =
    semanticScore * 0.4 +
    normalizedVisual * 0.35 +
    (distinctiveScore ?? 0) * 0.25;

  if (sameCategory && nonCategoryStrength < 0.24) {
    rawScore = Math.min(rawScore, 44);
  }
  if (!sameCategory && semanticScore < 0.35) {
    rawScore = Math.min(rawScore, 46);
  }

  // Penalty for explicit brand or primary color conflict
  if (
    isKnown(lostBrand) &&
    isKnown(foundBrand) &&
    lostBrand.trim().toLowerCase() !== foundBrand.trim().toLowerCase()
  ) {
    rawScore = Math.min(rawScore, 47);
  }
  if (lostPrimary !== 'unknown' && foundPrimary !== 'unknown' && lostPrimary !== foundPrimary) {
    rawScore = Math.max(0, rawScore - 18);
  }

  const confidenceScore = Math.round(Math.max(0, Math.min(100, rawScore)));
  const classification = classifyMatchScore(confidenceScore);

  const signalBreakdown: MatchSignalBreakdown = {
    semanticSimilarity: Math.round(semanticScore * 100),
    visualCharacteristics: Math.round(normalizedVisual * 100),
    categoryAndBrand: Math.round(catBrandScore * 100),
    distinctiveFeatures: distinctiveScore !== null ? Math.round(distinctiveScore * 100) : 0,
    locationProximity: locationScore !== null ? Math.round(locationScore * 100) : 0,
    timeProximity: timeScore !== null ? Math.round(timeScore * 100) : 0,
    availableWeightSum: Number(availableWeightSum.toFixed(2)),
  };

  const explanation = buildPrivacySafeExplanation(
    lostItem,
    foundItem,
    confidenceScore,
    classification,
    matchingAttributes,
    conflictingAttributes
  );

  const recommendedAction =
    confidenceScore >= 85
      ? 'Start detective ownership verification immediately.'
      : confidenceScore >= 70
        ? 'Review visual evidence and initiate ownership questions.'
        : confidenceScore >= 50
          ? 'Inspect potential clues before requesting verification.'
          : 'Confidence below recommendation threshold; keep monitoring incoming reports.';

  return {
    confidenceScore,
    classification,
    matchingAttributes,
    conflictingAttributes,
    missingInformation,
    explanation,
    recommendedAction,
    signalBreakdown,
  };
}

function buildPrivacySafeExplanation(
  lostItem: ItemReport,
  foundItem: ItemReport,
  score: number,
  classification: MatchClassification,
  matches: string[],
  conflicts: string[]
): string {
  const lead =
    score >= 50
      ? `${classification} (${score}%) identified between "${lostItem.itemName}" and "${foundItem.itemName}".`
      : `Low compatibility (${score}%) between "${lostItem.itemName}" and "${foundItem.itemName}".`;

  const positivePart =
    matches.length > 0
      ? ` Supporting signals: ${matches.slice(0, 3).join('; ')}.`
      : '';

  const conflictPart =
    conflicts.length > 0
      ? ` Note conflicts: ${conflicts.slice(0, 2).join('; ')}.`
      : '';

  return `${lead}${positivePart}${conflictPart}`;
}

export function detectPotentialDuplicates(
  candidate: Pick<ItemReport, 'id' | 'ownerId' | 'reportType' | 'category' | 'itemName' | 'description' | 'primaryColor'>,
  existingItems: ItemReport[]
): ItemReport[] {
  const candidateTokens = tokenize(`${candidate.itemName} ${candidate.description} ${candidate.primaryColor}`);
  return existingItems.filter((item) => {
    if (item.id === candidate.id) return false;
    if (item.ownerId !== candidate.ownerId) return false;
    if (item.reportType !== candidate.reportType) return false;
    if (item.status === 'duplicate_merged' || item.status === 'closed') return false;
    if (item.category !== candidate.category) return false;
    const itemTokens = tokenize(`${item.itemName} ${item.description} ${item.primaryColor}`);
    return jaccardSimilarity(candidateTokens, itemTokens) >= 0.45;
  });
}
