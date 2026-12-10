import crypto from 'node:crypto';
import fs from 'node:fs';
import { Router } from 'express';
import {
  buildSearchIndexText,
  db,
  mapAgentLogRow,
  mapAuditLogRow,
  mapItemRow,
  mapMatchRow,
  mapNotificationRow,
  mapProfileRow,
  mapRecoveryActivityRow,
  mapRecoveryRow,
  mapVerificationRow,
} from './db.ts';
import {
  clearSessionCookie,
  createSessionToken,
  encryptSensitiveJson,
  hashPassword,
  optionalAuth,
  rateLimit,
  recordAuditLog,
  requireAdmin,
  requireAuth,
  resolveSafeUploadPath,
  setSessionCookie,
  validateAndSaveBase64Image,
  verifyPassword,
  type AuthedRequest,
} from './security.ts';
import {
  forgotPasswordSchema,
  foundReportSchema,
  loginSchema,
  lostReportSchema,
  recoveryUpdateSchema,
  registerSchema,
  resetPasswordSchema,
  sendMessageSchema,
  updateProfileSchema,
  updateReportSchema,
  verificationAnswerSchema,
  verificationReviewSchema,
  verificationStartSchema,
} from '../lib/validation/schemas.ts';
import {
  AiPhotoAnalysisError,
  analyzeItemWithGemini,
  extractItemDetailsFromPhotos,
  getGeminiClient,
  isGeminiConfigured,
} from './ai/geminiService.ts';
import {
  getDecryptedAnswersForAuthorizedReviewer,
  getPublicItemForViewer,
  toolAnalyzeItemReport,
  toolEvaluateVerificationAnswers,
  toolSearchAndScoreMatches,
  toolSendUserNotification,
  toolStartVerificationAndRecovery,
  toolUpdateRecoveryStage,
} from './agents/recoveryAgent.ts';
import {
  enqueueItemInvestigationJob,
  getCachedPublicQuery,
  invalidatePublicQueryCache,
  setCachedPublicQuery,
} from './jobs.ts';
import {
  canSubmitVerificationAttempt,
  canUserArchiveFoundItem,
  canUserDeleteItem,
  canUserMarkItemFound,
  canUserModifyItem,
  computeUserDashboardStats,
} from '../lib/verification/evaluator.ts';
import type { MatchRecord, PlatformStats } from '../types/reclaim.ts';
import { isIndiaCountry, isWithinIndia } from '../types/reclaim.ts';
import { connectRouter } from './connectRoutes.ts';

function validateIndianLocation(d: {
  latitude?: number | null;
  longitude?: number | null;
  country?: string;
}): string | null {
  if (
    d.latitude !== null &&
    d.latitude !== undefined &&
    d.longitude !== null &&
    d.longitude !== undefined
  ) {
    if (!isWithinIndia(d.latitude, d.longitude)) {
      return 'Please select a location within India.';
    }
  }
  if (d.country && !isIndiaCountry(d.country)) {
    return 'Please select a location within India.';
  }
  return null;
}

export const apiRouter = Router();

// --- AUTHENTICATION ---
apiRouter.post('/auth/register', rateLimit('auth', 15, 60_000), (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const existing = db.prepare('SELECT id FROM profiles WHERE email = ?').get(email);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const userId = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO profiles (id, full_name, email, password_hash, role, contact_preference, is_suspended, created_at)
     VALUES (?, ?, ?, ?, 'user', 'in_app_only', 0, ?)`
  ).run(userId, parsed.data.fullName, email, hashPassword(parsed.data.password), now);

  const user = mapProfileRow(
    db
      .prepare(
        'SELECT id, full_name, email, avatar_url, role, contact_preference, show_overview, is_suspended, created_at FROM profiles WHERE id = ?'
      )
      .get(userId)!
  );

  const token = createSessionToken(user.id, user.role);
  setSessionCookie(res, req, token);
  recordAuditLog(user.id, 'USER_REGISTERED', 'profile', user.id, email);
  res.status(201).json({ user });
});

apiRouter.post('/auth/login', rateLimit('auth', 20, 60_000), (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid credentials' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const row = db.prepare('SELECT * FROM profiles WHERE email = ?').get(email);
  if (!row) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  if (!verifyPassword(parsed.data.password, String(row.password_hash))) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  if (Boolean(row.is_suspended)) {
    res.status(403).json({ error: 'This account has been suspended by an administrator.' });
    return;
  }

  const user = mapProfileRow(row);
  const token = createSessionToken(user.id, user.role);
  setSessionCookie(res, req, token);
  recordAuditLog(user.id, 'USER_LOGIN', 'profile', user.id, user.role);
  res.json({ user });
});

apiRouter.post('/auth/logout', (req, res) => {
  const hasCustomHeader = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
  let originMatchesHost = false;
  if (origin && host) {
    try {
      originMatchesHost = new URL(origin).host === host;
    } catch {
      originMatchesHost = false;
    }
  }
  const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
  if (!hasCustomHeader && !originMatchesHost && !hasBearer) {
    res.status(403).json({ error: 'Request origin verification failed.' });
    return;
  }
  clearSessionCookie(res, req);
  res.json({ ok: true });
});

apiRouter.get('/auth/me', optionalAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user ?? null });
});

apiRouter.patch('/auth/profile', requireAuth, (req: AuthedRequest, res) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid profile data' });
    return;
  }
  db.prepare('UPDATE profiles SET full_name = ?, contact_preference = ?, show_overview = ? WHERE id = ?').run(
    parsed.data.fullName,
    parsed.data.contactPreference,
    parsed.data.showOverview ? 1 : 0,
    req.user!.id
  );
  const updated = mapProfileRow(
    db
      .prepare(
        'SELECT id, full_name, email, avatar_url, role, contact_preference, show_overview, is_suspended, created_at FROM profiles WHERE id = ?'
      )
      .get(req.user!.id)!
  );
  res.json({ user: updated });
});

apiRouter.post('/auth/forgot-password', rateLimit('auth-reset', 5, 60_000), (req, res) => {
  const parsed = forgotPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const userRow = db.prepare('SELECT id FROM profiles WHERE email = ?').get(email);
  let devResetToken: string | undefined;

  if (userRow) {
    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
    db.prepare(
      'INSERT INTO password_resets (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(crypto.randomUUID(), String(userRow.id), tokenHash, expiresAt, new Date().toISOString());

    const isProd = process.env.NODE_ENV === 'production';
    // Only surface preview reset token in non-production environments since outbound email is unavailable
    if (!isProd) {
      devResetToken = rawToken;
    }
  }

  const isProd = process.env.NODE_ENV === 'production';
  res.json({
    message: isProd
      ? 'Password-reset email delivery is currently unavailable. Please contact an administrator.'
      : 'Password-reset email delivery is currently unavailable. A development reset token has been generated for local testing.',
    devResetToken,
  });
});

apiRouter.post('/auth/reset-password', rateLimit('auth-reset', 10, 60_000), (req, res) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid reset request' });
    return;
  }
  const tokenHash = crypto.createHash('sha256').update(parsed.data.token).digest('hex');
  const row = db
    .prepare('SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL')
    .get(tokenHash);
  if (!row || Date.parse(String(row.expires_at)) < Date.now()) {
    res.status(400).json({ error: 'Reset token is invalid or has expired.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE profiles SET password_hash = ? WHERE id = ?').run(
    hashPassword(parsed.data.newPassword),
    String(row.user_id)
  );
  db.prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').run(now, String(row.id));
  recordAuditLog(String(row.user_id), 'PASSWORD_RESET', 'profile', String(row.user_id));
  res.json({ ok: true, message: 'Password updated. You can now sign in.' });
});

// --- PUBLIC PLATFORM STATS (HONEST SEED VS LIVE BREAKDOWN) ---
apiRouter.get('/stats', (_req, res) => {
  const totalReports = Number(db.prepare('SELECT COUNT(*) as c FROM items').get()?.c ?? 0);
  const liveReports = Number(db.prepare('SELECT COUNT(*) as c FROM items WHERE is_demo = 0').get()?.c ?? 0);
  const demoReports = Number(db.prepare('SELECT COUNT(*) as c FROM items WHERE is_demo = 1').get()?.c ?? 0);
  const activeInvestigations = Number(
    db
      .prepare(
        "SELECT COUNT(*) as c FROM items WHERE status IN ('LOST', 'active', 'investigating', 'matched')"
      )
      .get()?.c ?? 0
  );
  const potentialMatches = Number(
    db.prepare('SELECT COUNT(*) as c FROM matches WHERE confidence_score >= 50').get()?.c ?? 0
  );
  const recoveredByCases = Number(
    db
      .prepare(
        "SELECT COUNT(*) as c FROM recovery_cases WHERE status IN ('recovery_completed', 'case_archived')"
      )
      .get()?.c ?? 0
  );
  const markedFoundDirectly = Number(
    db.prepare("SELECT COUNT(*) as c FROM items WHERE status IN ('FOUND', 'OWNER_ARCHIVE')").get()?.c ?? 0
  );

  const stats: PlatformStats = {
    totalReports,
    liveReports,
    demoReports,
    activeInvestigations,
    potentialMatches,
    recoveredItems: recoveredByCases + markedFoundDirectly,
    geminiConfigured: isGeminiConfigured(),
  };
  res.json(stats);
});

function buildUserDashboardStats(userId: string) {
  const itemRows = db
    .prepare("SELECT report_type, status FROM items WHERE owner_id = ? AND status != 'duplicate_merged'")
    .all(userId);
  const matchRows = db
    .prepare(
      `SELECT m.status, m.confidence_score
       FROM matches m
       JOIN items li ON li.id = m.lost_item_id
       JOIN items fi ON fi.id = m.found_item_id
       WHERE li.owner_id = ? OR fi.owner_id = ?`
    )
    .all(userId, userId);

  return computeUserDashboardStats({
    userItems: itemRows.map((r) => ({
      reportType: String(r.report_type),
      status: String(r.status),
    })),
    userMatches: matchRows.map((r) => ({
      status: String(r.status),
      confidenceScore: Number(r.confidence_score),
    })),
  });
}

// --- AUTHENTICATED USER DASHBOARD STATS & RECOVERY ACTIVITIES ---
apiRouter.get('/dashboard/stats', requireAuth, (req: AuthedRequest, res) => {
  res.json({ stats: buildUserDashboardStats(req.user!.id) });
});

apiRouter.get('/recovery-activities', requireAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM recovery_activities WHERE user_id = ? ORDER BY created_at DESC LIMIT 30')
    .all(req.user!.id);
  res.json({ activities: rows.map(mapRecoveryActivityRow) });
});

// --- SECURE IMAGE UPLOADS ---
apiRouter.post('/uploads', requireAuth, rateLimit('uploads', 20, 60_000), (req: AuthedRequest, res) => {
  try {
    const { dataUrl } = req.body as { dataUrl?: string };
    if (!dataUrl || typeof dataUrl !== 'string') {
      res.status(400).json({ error: 'Missing image payload.' });
      return;
    }
    const saved = validateAndSaveBase64Image(dataUrl);
    res.status(201).json(saved);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Upload rejected.' });
  }
});

// --- REPORTS (LOST & FOUND) ---
apiRouter.post('/reports/lost', requireAuth, rateLimit('reports', 20, 60_000), async (req: AuthedRequest, res) => {
  const parsed = lostReportSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid lost report payload' });
    return;
  }

  const d = parsed.data;
  const indiaErr = validateIndianLocation(d);
  if (indiaErr) {
    res.status(400).json({ error: indiaErr });
    return;
  }

  const id = crypto.randomUUID();
  const ref = `REC-${Math.floor(3000 + Math.random() * 6900)}`;
  const now = new Date().toISOString();
  const searchIndexText = buildSearchIndexText({
    itemName: d.itemName,
    category: d.category,
    customCategory: d.customCategory,
    brand: d.brand || 'Unknown',
    primaryColor: d.primaryColor,
    secondaryColor: d.secondaryColor,
    itemType: d.itemType,
    modelInfo: d.modelInfo,
    material: d.material,
    description: d.description,
    distinctiveFeatures: d.distinctiveFeatures,
    generalLocation: d.generalLocation,
    formattedAddress: d.formattedAddress,
    area: d.area,
    city: d.city,
    district: d.district,
    state: d.state,
    postalCode: d.postalCode,
    referenceCode: ref,
  });

  db.prepare(
    `INSERT INTO items (
      id, reference_code, owner_id, report_type, item_name, category, custom_category, brand,
      primary_color, secondary_color, item_type, model_info, material, description, distinctive_features,
      confidential_attributes, image_urls_json, reported_at, approximate_time, general_location,
      location_type, latitude, longitude, formatted_address, place_name, street, area, city, district, state, postal_code, country,
      location_selected_at, custody_status, contact_method, status,
      public_visible, search_index_text, is_demo, created_at, updated_at
    ) VALUES (?, ?, ?, 'lost', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'owner_seeking', ?, 'LOST', 1, ?, 0, ?, ?)`
  ).run(
    id,
    ref,
    req.user!.id,
    d.itemName,
    d.category,
    d.category === 'Other' ? d.customCategory : '',
    d.brand || 'Unknown',
    d.primaryColor,
    d.secondaryColor || '',
    d.itemType || '',
    d.modelInfo || '',
    d.material || '',
    d.description,
    d.distinctiveFeatures || '',
    d.confidentialAttributes || '',
    JSON.stringify(d.imageUrls.slice(0, 2)),
    d.reportedAt,
    d.approximateTime,
    d.generalLocation,
    d.locationType,
    d.latitude ?? null,
    d.longitude ?? null,
    d.formattedAddress || '',
    d.placeName || '',
    d.street || '',
    d.area || '',
    d.city || '',
    d.district || '',
    d.state || '',
    d.postalCode || '',
    d.country || (d.latitude !== null && d.latitude !== undefined ? 'India' : ''),
    d.locationSelectedAt || (d.latitude ? now : null),
    d.contactMethod,
    searchIndexText,
    now,
    now
  );

  invalidatePublicQueryCache();
  recordAuditLog(req.user!.id, 'LOST_REPORT_CREATED', 'item', id, ref);
  enqueueItemInvestigationJob(id);

  // Immediately run synchronous lightweight match check so newly submitted report returns matches cleanly if fast
  try {
    await toolAnalyzeItemReport(id);
    await toolSearchAndScoreMatches(id);
    invalidatePublicQueryCache();
  } catch {
    // Background job queue handles retries if initial pass encountered transient error
  }

  const saved = mapItemRow(db.prepare('SELECT * FROM items WHERE id = ?').get(id)!);
  res.status(201).json({ item: saved });
});

apiRouter.post('/reports/found', requireAuth, rateLimit('reports', 20, 60_000), async (req: AuthedRequest, res) => {
  const parsed = foundReportSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid found report payload' });
    return;
  }

  const d = parsed.data;
  const indiaErr = validateIndianLocation(d);
  if (indiaErr) {
    res.status(400).json({ error: indiaErr });
    return;
  }

  const id = crypto.randomUUID();
  const ref = `REC-${Math.floor(3000 + Math.random() * 6900)}`;
  const now = new Date().toISOString();
  const searchIndexText = buildSearchIndexText({
    itemName: d.itemName,
    category: d.category,
    customCategory: d.customCategory,
    brand: d.brand || 'Unknown',
    primaryColor: d.primaryColor,
    secondaryColor: d.secondaryColor,
    itemType: d.itemType,
    modelInfo: d.modelInfo,
    material: d.material,
    description: d.description,
    distinctiveFeatures: d.distinctiveFeatures,
    generalLocation: d.generalLocation,
    formattedAddress: d.formattedAddress,
    area: d.area,
    city: d.city,
    district: d.district,
    state: d.state,
    postalCode: d.postalCode,
    referenceCode: ref,
  });

  db.prepare(
    `INSERT INTO items (
      id, reference_code, owner_id, report_type, item_name, category, custom_category, brand,
      primary_color, secondary_color, item_type, model_info, material, description, distinctive_features,
      confidential_attributes, image_urls_json, reported_at, approximate_time, general_location,
      location_type, latitude, longitude, formatted_address, place_name, street, area, city, district, state, postal_code, country,
      location_selected_at, custody_status, contact_method, status,
      public_visible, search_index_text, is_demo, created_at, updated_at
    ) VALUES (?, ?, ?, 'found', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, 0, ?, ?)`
  ).run(
    id,
    ref,
    req.user!.id,
    d.itemName,
    d.category,
    d.category === 'Other' ? d.customCategory : '',
    d.brand || 'Unknown',
    d.primaryColor,
    d.secondaryColor || '',
    d.itemType || '',
    d.modelInfo || '',
    d.material || '',
    d.description,
    d.distinctiveFeatures || '',
    d.confidentialAttributes,
    JSON.stringify(d.imageUrls),
    d.reportedAt,
    d.approximateTime,
    d.generalLocation,
    d.locationType,
    d.latitude ?? null,
    d.longitude ?? null,
    d.formattedAddress || '',
    d.placeName || '',
    d.street || '',
    d.area || '',
    d.city || '',
    d.district || '',
    d.state || '',
    d.postalCode || '',
    d.country || (d.latitude !== null && d.latitude !== undefined ? 'India' : ''),
    d.locationSelectedAt || (d.latitude ? now : null),
    d.custodyStatus,
    d.contactMethod,
    searchIndexText,
    now,
    now
  );

  invalidatePublicQueryCache();
  recordAuditLog(req.user!.id, 'FOUND_REPORT_CREATED', 'item', id, ref);
  enqueueItemInvestigationJob(id);

  try {
    await toolAnalyzeItemReport(id);
    await toolSearchAndScoreMatches(id);
    invalidatePublicQueryCache();
  } catch {
    // Background job queue handles retries
  }

  const saved = mapItemRow(db.prepare('SELECT * FROM items WHERE id = ?').get(id)!);
  res.status(201).json({ item: saved });
});

apiRouter.get('/reports', optionalAuth, (req: AuthedRequest, res) => {
  const {
    q = '',
    category = 'all',
    reportType = 'all',
    location = '',
    dateFrom = '',
    dateTo = '',
    matchStatus = 'all',
    statusFilter = 'all',
    sort = 'newest',
    mine = 'false',
    page = '1',
    limit = '12',
  } = req.query as Record<string, string>;

  const isPersonalScope = mine === 'true';
  if (isPersonalScope && !req.user) {
    res.status(401).json({ error: 'Authentication required to view personal reports.' });
    return;
  }

  // Public Explore / community queries exclude FOUND, OWNER_ARCHIVE, ARCHIVED, recovered, closed, flagged, & hidden items
  const cacheKey = !isPersonalScope
    ? JSON.stringify({ q, category, reportType, location, dateFrom, dateTo, matchStatus, statusFilter, sort, page, limit, uid: req.user?.id ?? 'anon' })
    : null;
  if (cacheKey) {
    const cached = getCachedPublicQuery<{ items: unknown[]; total: number; page: number; totalPages: number }>(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }
  }

  const where: string[] = ["status != 'duplicate_merged'"];
  const params: unknown[] = [];

  if (isPersonalScope) {
    where.push('owner_id = ?');
    params.push(req.user!.id);
  } else {
    // Strict public discovery invariant: ONLY active LOST reports with public_visible = 1
    where.push('public_visible = 1');
    where.push("status IN ('LOST', 'active', 'investigating', 'matched')");
  }

  if (category && category !== 'all') {
    where.push('category = ?');
    params.push(category);
  }
  if (reportType && reportType !== 'all') {
    where.push('report_type = ?');
    params.push(reportType);
  }
  if (location && location.trim()) {
    const locTerm = `%${location.trim().toLowerCase()}%`;
    where.push(
      '(LOWER(general_location) LIKE ? OR LOWER(formatted_address) LIKE ? OR LOWER(place_name) LIKE ? OR LOWER(area) LIKE ? OR LOWER(city) LIKE ? OR LOWER(district) LIKE ? OR LOWER(state) LIKE ?)'
    );
    params.push(locTerm, locTerm, locTerm, locTerm, locTerm, locTerm, locTerm);
  }
  if (dateFrom) {
    where.push('reported_at >= ?');
    params.push(dateFrom);
  }
  if (dateTo) {
    where.push('reported_at <= ?');
    params.push(dateTo);
  }

  if (isPersonalScope) {
    if (statusFilter && statusFilter !== 'all') {
      if (statusFilter === 'active') {
        where.push("status IN ('LOST', 'active', 'investigating', 'matched')");
      } else if (statusFilter === 'found') {
        where.push("status IN ('FOUND', 'recovered')");
      } else if (statusFilter === 'owner_archive') {
        where.push("status = 'OWNER_ARCHIVE'");
      } else if (statusFilter === 'archived') {
        where.push("status IN ('ARCHIVED', 'OWNER_ARCHIVE', 'closed')");
      }
    } else if (matchStatus && matchStatus !== 'all') {
      if (matchStatus === 'active') {
        where.push("status IN ('LOST', 'active')");
      } else if (matchStatus === 'recovered' || matchStatus === 'FOUND') {
        where.push("status IN ('FOUND', 'recovered')");
      } else if (matchStatus === 'OWNER_ARCHIVE') {
        where.push("status = 'OWNER_ARCHIVE'");
      } else if (matchStatus === 'archived' || matchStatus === 'ARCHIVED') {
        where.push("status IN ('ARCHIVED', 'OWNER_ARCHIVE', 'closed')");
      } else {
        where.push('status = ?');
        params.push(matchStatus);
      }
    }
  } else {
    // Public filters can only narrow among active LOST statuses
    if (statusFilter === 'matched' || matchStatus === 'matched') {
      where.push("status = 'matched'");
    } else if (statusFilter === 'active' || matchStatus === 'active') {
      where.push("status IN ('LOST', 'active', 'investigating')");
    }
  }

  const orderBy =
    sort === 'oldest'
      ? 'created_at ASC'
      : sort === 'lost_date'
        ? 'reported_at DESC, created_at DESC'
        : sort === 'name_asc'
          ? 'LOWER(item_name) ASC'
          : 'created_at DESC';

  const rows = db
    .prepare(`SELECT * FROM items WHERE ${where.join(' AND ')} ORDER BY ${orderBy}`)
    .all(...params);

  let items = rows.map((r) => getPublicItemForViewer(mapItemRow(r), req.user?.id, req.user?.role));

  if (q && q.trim()) {
    const terms = q
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 1 && !['near', 'lost', 'found', 'the', 'yesterday', 'a', 'an'].includes(t));
    if (terms.length > 0) {
      items = items
        .map((item) => {
          const hay = `${item.itemName} ${item.category} ${item.customCategory ?? ''} ${item.brand} ${item.primaryColor} ${item.itemType ?? ''} ${item.modelInfo ?? ''} ${item.description} ${item.distinctiveFeatures} ${item.generalLocation} ${item.formattedAddress ?? ''} ${item.placeName ?? ''} ${item.area ?? ''} ${item.city ?? ''} ${item.district ?? ''} ${item.state ?? ''} ${item.postalCode ?? ''} ${item.referenceCode}`.toLowerCase();
          const hits = terms.filter((t) => hay.includes(t)).length;
          return { item, hits };
        })
        .filter((entry) => entry.hits > 0)
        .sort((a, b) => b.hits - a.hits)
        .map((entry) => entry.item);
    }
  }

  const pageNum = Math.max(1, Number(page) || 1);
  const pageSize = Math.min(60, Math.max(1, Number(limit) || 12));
  const total = items.length;
  const paged = items.slice((pageNum - 1) * pageSize, pageNum * pageSize);

  const responsePayload = {
    items: paged,
    total,
    page: pageNum,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
  if (cacheKey) {
    setCachedPublicQuery(cacheKey, responsePayload);
  }
  res.json(responsePayload);
});

apiRouter.get('/reports/:id', optionalAuth, (req: AuthedRequest, res) => {
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id);
  if (!row) {
    res.status(404).json({ error: 'Report not found.' });
    return;
  }
  const rawItem = mapItemRow(row);
  const isOwnerOrAdmin = Boolean(
    req.user && (req.user.id === rawItem.ownerId || req.user.role === 'admin')
  );
  if (
    !isOwnerOrAdmin &&
    (rawItem.publicVisible === false ||
      ['FOUND', 'OWNER_ARCHIVE', 'ARCHIVED', 'recovered', 'closed', 'duplicate_merged', 'flagged'].includes(rawItem.status))
  ) {
    res.status(403).json({ error: 'This item report is private or has already been recovered by its owner.' });
    return;
  }
  const item = getPublicItemForViewer(rawItem, req.user?.id, req.user?.role);
  res.json({ item });
});

// CRITICAL OWNER-ONLY WORKFLOW: Mark lost item as FOUND (immediate public visibility removal + matched user alert)
apiRouter.post('/reports/:id/mark-found', requireAuth, async (req: AuthedRequest, res) => {
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id);
  if (!row) {
    res.status(404).json({ error: 'Lost item report not found.' });
    return;
  }

  const existing = mapItemRow(row);
  const check = canUserMarkItemFound({
    itemOwnerId: existing.ownerId,
    actorUserId: req.user?.id,
    reportType: existing.reportType,
    status: existing.status,
  });

  if (!check.allowed) {
    if (check.httpStatus === 403) {
      recordAuditLog(
        req.user!.id,
        'UNAUTHORIZED_MARK_FOUND_ATTEMPT',
        'item',
        existing.id,
        `User ${req.user!.id} attempted to mark report owned by ${existing.ownerId} as found`
      );
    }
    res.status(check.httpStatus).json({ error: check.reason });
    return;
  }

  const now = new Date().toISOString();

  // Collect matched counterparties before closing pending matches so they can be notified
  const linkedMatches = db
    .prepare(
      `SELECT m.id, li.owner_id as lost_owner_id, fi.owner_id as found_owner_id
       FROM matches m
       JOIN items li ON li.id = m.lost_item_id
       JOIN items fi ON fi.id = m.found_item_id
       WHERE (m.lost_item_id = ? OR m.found_item_id = ?)
         AND m.confidence_score >= 50
         AND m.status IN ('pending', 'verifying', 'verified')`
    )
    .all(existing.id, existing.id);

  // Immediately set status = FOUND, hide from public Explore/search, and clear public search index text
  db.prepare(
    `UPDATE items
     SET status = 'FOUND',
         public_visible = 0,
         search_index_text = '',
         found_at = ?,
         updated_at = ?
     WHERE id = ? AND owner_id = ?`
  ).run(now, now, existing.id, req.user!.id);

  db.prepare(
    "UPDATE matches SET status = 'recovered', updated_at = ? WHERE (lost_item_id = ? OR found_item_id = ?) AND status IN ('pending', 'verifying', 'verified')"
  ).run(now, existing.id, existing.id);

  invalidatePublicQueryCache();

  const activityId = crypto.randomUUID();
  const activityNote = `Owner confirmed recovery of "${existing.itemName}" (${existing.referenceCode}). Public visibility removed immediately.`;
  db.prepare(
    'INSERT INTO recovery_activities (id, item_id, user_id, action, note, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(activityId, existing.id, existing.ownerId, 'MARKED_FOUND', activityNote, now);

  await toolSendUserNotification({
    userId: existing.ownerId,
    title: `Item Found: ${existing.itemName}`,
    message: `Congratulations! Your item "${existing.itemName}" (${existing.referenceCode}) has been moved to My Recovered Items and removed from public search.`,
    type: 'recovery_completed',
    relatedCaseId: existing.id,
    deepLink: '/dashboard?tab=lost',
  });

  // Notify any users who had active matches or recovery threads involving this item
  const notifiedCounterparties = new Set<string>([existing.ownerId]);
  for (const lm of linkedMatches) {
    for (const uid of [String(lm.lost_owner_id), String(lm.found_owner_id)]) {
      if (!notifiedCounterparties.has(uid)) {
        notifiedCounterparties.add(uid);
        await toolSendUserNotification({
          userId: uid,
          title: `Matched report resolved: ${existing.itemName}`,
          message: `The owner of "${existing.itemName}" (${existing.referenceCode}) confirmed their item has been found and closed this match.`,
          type: 'case_update',
          relatedCaseId: String(lm.id),
          deepLink: '/dashboard?tab=matches',
        });
      }
    }
  }

  recordAuditLog(req.user!.id, 'ITEM_MARKED_FOUND', 'item', existing.id, existing.referenceCode);

  const updated = mapItemRow(db.prepare('SELECT * FROM items WHERE id = ?').get(existing.id)!);
  const activity = mapRecoveryActivityRow(
    db.prepare('SELECT * FROM recovery_activities WHERE id = ?').get(activityId)!
  );

  res.json({
    item: updated,
    activity,
    stats: buildUserDashboardStats(req.user!.id),
    message: 'Congratulations! Your item has been marked as found and removed from public listings.',
  });
});

// OWNER-ONLY LIFECYCLE: Move a FOUND item into OWNER_ARCHIVE (LOST -> FOUND -> OWNER_ARCHIVE)
apiRouter.post('/reports/:id/archive', requireAuth, (req: AuthedRequest, res) => {
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id);
  if (!row) {
    res.status(404).json({ error: 'Report not found.' });
    return;
  }
  const existing = mapItemRow(row);
  const check = canUserArchiveFoundItem({
    itemOwnerId: existing.ownerId,
    actorUserId: req.user?.id,
    status: existing.status,
  });
  if (!check.allowed) {
    res.status(check.httpStatus).json({ error: check.reason });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE items
     SET status = 'OWNER_ARCHIVE',
         public_visible = 0,
         search_index_text = '',
         archived_at = ?,
         updated_at = ?
     WHERE id = ? AND owner_id = ?`
  ).run(now, now, existing.id, req.user!.id);

  db.prepare(
    'INSERT INTO recovery_activities (id, item_id, user_id, action, note, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    crypto.randomUUID(),
    existing.id,
    existing.ownerId,
    'MOVED_TO_OWNER_ARCHIVE',
    `Moved recovered item "${existing.itemName}" (${existing.referenceCode}) to private Owner Archive.`,
    now
  );

  invalidatePublicQueryCache();
  recordAuditLog(req.user!.id, 'ITEM_OWNER_ARCHIVED', 'item', existing.id, existing.referenceCode);

  const updated = mapItemRow(db.prepare('SELECT * FROM items WHERE id = ?').get(existing.id)!);
  res.json({ item: updated, stats: buildUserDashboardStats(req.user!.id) });
});

apiRouter.patch('/reports/:id', requireAuth, (req: AuthedRequest, res) => {
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id);
  if (!row) {
    res.status(404).json({ error: 'Report not found.' });
    return;
  }
  const existing = mapItemRow(row);
  if (!canUserModifyItem({ itemOwnerId: existing.ownerId, actorUserId: req.user?.id })) {
    recordAuditLog(
      req.user!.id,
      'UNAUTHORIZED_REPORT_EDIT_ATTEMPT',
      'item',
      existing.id,
      `Blocked unauthorized edit by ${req.user!.id}`
    );
    res.status(403).json({ error: 'Only the original creator of this report can modify it.' });
    return;
  }

  const body = req.body as Record<string, unknown>;
  const now = new Date().toISOString();

  if (body.action === 'merge_duplicate') {
    db.prepare(
      "UPDATE items SET status = 'duplicate_merged', public_visible = 0, search_index_text = '', updated_at = ? WHERE id = ? AND owner_id = ?"
    ).run(now, existing.id, req.user!.id);
    invalidatePublicQueryCache();
    recordAuditLog(req.user!.id, 'DUPLICATE_MERGED', 'item', existing.id);
    res.json({ ok: true });
    return;
  }

  // Prevent bypassing /mark-found authorization/validation via generic PATCH status mutation
  if (
    typeof body.status === 'string' &&
    ['FOUND', 'recovered'].includes(body.status)
  ) {
    res.status(400).json({ error: 'Use the dedicated recovery confirmation workflow to mark an item as found.' });
    return;
  }

  const parsed = updateReportSchema.safeParse(body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid report update data.' });
    return;
  }

  const d = parsed.data;
  const isAlreadyRecovered = ['FOUND', 'recovered', 'OWNER_ARCHIVE'].includes(existing.status);
  // Recovered items never automatically return to LOST
  const nextStatus =
    d.status && !isAlreadyRecovered
      ? d.status
      : existing.status;

  const nextPublicVisible = ['LOST', 'active', 'investigating', 'matched'].includes(nextStatus) ? 1 : 0;
  const nextItemName = d.itemName ?? existing.itemName;
  const nextCategory = d.category ?? existing.category;
  const nextCustomCategory =
    nextCategory === 'Other'
      ? (d.customCategory ?? existing.customCategory ?? '')
      : '';
  const nextBrand = d.brand ?? existing.brand;
  const nextPrimary = d.primaryColor ?? existing.primaryColor;
  const nextSecondary = d.secondaryColor ?? existing.secondaryColor;
  const nextItemType = d.itemType ?? existing.itemType ?? '';
  const nextModelInfo = d.modelInfo ?? existing.modelInfo ?? '';
  const nextMaterial = d.material ?? existing.material ?? '';
  const nextDesc = d.description ?? existing.description;
  const nextFeatures = d.distinctiveFeatures ?? existing.distinctiveFeatures;
  const nextLoc = d.generalLocation ?? existing.generalLocation;
  const nextReportedAt = d.reportedAt ?? existing.reportedAt;
  const nextApproxTime = d.approximateTime ?? existing.approximateTime;

  const nextLat = d.latitude !== undefined ? d.latitude : existing.latitude;
  const nextLng = d.longitude !== undefined ? d.longitude : existing.longitude;
  const nextFormattedAddress = d.formattedAddress !== undefined ? d.formattedAddress : (existing.formattedAddress || '');
  const nextPlaceName = d.placeName !== undefined ? d.placeName : (existing.placeName || '');
  const nextStreet = d.street !== undefined ? d.street : (existing.street || '');
  const nextArea = d.area !== undefined ? d.area : (existing.area || '');
  const nextCity = d.city !== undefined ? d.city : (existing.city || '');
  const nextDistrict = d.district !== undefined ? d.district : (existing.district || '');
  const nextState = d.state !== undefined ? d.state : (existing.state || '');
  const nextPostalCode = d.postalCode !== undefined ? d.postalCode : (existing.postalCode || '');
  const nextCountry = d.country !== undefined ? d.country : (existing.country || '');
  const nextLocTimestamp = d.locationSelectedAt !== undefined ? d.locationSelectedAt : (existing.locationSelectedAt || null);

  const indiaErr = validateIndianLocation({
    latitude: nextLat,
    longitude: nextLng,
    country: nextCountry,
  });
  if (indiaErr) {
    res.status(400).json({ error: indiaErr });
    return;
  }

  const nextSearchIndex = nextPublicVisible
    ? buildSearchIndexText({
        itemName: nextItemName,
        category: nextCategory,
        customCategory: nextCustomCategory,
        brand: nextBrand,
        primaryColor: nextPrimary,
        secondaryColor: nextSecondary,
        itemType: nextItemType,
        modelInfo: nextModelInfo,
        material: nextMaterial,
        description: nextDesc,
        distinctiveFeatures: nextFeatures,
        generalLocation: nextLoc,
        formattedAddress: nextFormattedAddress,
        area: nextArea,
        city: nextCity,
        district: nextDistrict,
        state: nextState,
        postalCode: nextPostalCode,
        referenceCode: existing.referenceCode,
      })
    : '';

  db.prepare(
    `UPDATE items
     SET item_name = ?, category = ?, custom_category = ?, brand = ?, primary_color = ?, secondary_color = ?,
         item_type = ?, model_info = ?, material = ?, description = ?, distinctive_features = ?, general_location = ?,
         latitude = ?, longitude = ?, formatted_address = ?, place_name = ?, street = ?, area = ?, city = ?, district = ?, state = ?, postal_code = ?, country = ?, location_selected_at = ?,
         reported_at = ?, approximate_time = ?, status = ?, public_visible = ?, search_index_text = ?,
         archived_at = CASE WHEN ? IN ('ARCHIVED', 'OWNER_ARCHIVE') THEN COALESCE(archived_at, ?) ELSE archived_at END,
         updated_at = ?
     WHERE id = ? AND owner_id = ?`
  ).run(
    nextItemName,
    nextCategory,
    nextCustomCategory,
    nextBrand,
    nextPrimary,
    nextSecondary,
    nextItemType,
    nextModelInfo,
    nextMaterial,
    nextDesc,
    nextFeatures,
    nextLoc,
    nextLat,
    nextLng,
    nextFormattedAddress,
    nextPlaceName,
    nextStreet,
    nextArea,
    nextCity,
    nextDistrict,
    nextState,
    nextPostalCode,
    nextCountry,
    nextLocTimestamp,
    nextReportedAt,
    nextApproxTime,
    nextStatus,
    nextPublicVisible,
    nextSearchIndex,
    nextStatus,
    now,
    now,
    existing.id,
    req.user!.id
  );

  invalidatePublicQueryCache();
  recordAuditLog(req.user!.id, 'REPORT_UPDATED', 'item', existing.id, existing.referenceCode);
  const updated = mapItemRow(db.prepare('SELECT * FROM items WHERE id = ?').get(existing.id)!);
  res.json({ item: updated, stats: buildUserDashboardStats(req.user!.id) });
});

apiRouter.delete('/reports/:id', requireAuth, (req: AuthedRequest, res) => {
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id);
  if (!row) {
    res.status(404).json({ error: 'Report not found.' });
    return;
  }
  const existing = mapItemRow(row);
  const check = canUserDeleteItem({
    itemOwnerId: existing.ownerId,
    actorUserId: req.user?.id,
  });

  if (!check.allowed) {
    if (check.httpStatus === 403) {
      recordAuditLog(
        req.user!.id,
        'UNAUTHORIZED_REPORT_DELETE_ATTEMPT',
        'item',
        existing.id,
        `Blocked unauthorized delete by ${req.user!.id}`
      );
    }
    res.status(check.httpStatus).json({ error: check.reason });
    return;
  }

  // Gather linked match and recovery_case IDs to clean up related notifications safely
  const linkedMatches = db
    .prepare('SELECT id FROM matches WHERE lost_item_id = ? OR found_item_id = ?')
    .all(existing.id, existing.id);
  const relatedIds = new Set<string>([existing.id]);
  for (const m of linkedMatches) {
    const mid = String(m.id);
    relatedIds.add(mid);
    const rec = db.prepare('SELECT id FROM recovery_cases WHERE match_id = ?').get(mid);
    if (rec) relatedIds.add(String(rec.id));
  }

  // Delete item row (cascades matches, verification_cases, recovery_cases, conversations, messages, recovery_activities)
  const result = db.prepare('DELETE FROM items WHERE id = ? AND owner_id = ?').run(existing.id, req.user!.id);
  if (result.changes === 0) {
    res.status(403).json({ error: 'Only the original creator of this report can delete it.' });
    return;
  }

  for (const relId of relatedIds) {
    db.prepare('DELETE FROM notifications WHERE related_case_id = ?').run(relId);
  }

  // Remove orphaned uploaded image files under /uploads/ that are no longer referenced by any item
  for (const imgUrl of existing.imageUrls) {
    if (!imgUrl.startsWith('/uploads/')) continue;
    const stillReferenced = db
      .prepare('SELECT id FROM items WHERE image_urls_json LIKE ? LIMIT 1')
      .get(`%${imgUrl}%`);
    if (!stillReferenced) {
      const safePath = resolveSafeUploadPath(imgUrl.replace('/uploads/', ''));
      if (safePath && fs.existsSync(safePath)) {
        try {
          fs.unlinkSync(safePath);
        } catch {
          // Best-effort file cleanup
        }
      }
    }
  }

  invalidatePublicQueryCache();
  recordAuditLog(req.user!.id, 'REPORT_DELETED', 'item', existing.id, existing.referenceCode);
  res.json({ ok: true, deletedId: existing.id, stats: buildUserDashboardStats(req.user!.id) });
});

// --- AI PHOTO AUTO-FILL & ANALYSIS ---
apiRouter.post('/ai/analyze-photo', requireAuth, rateLimit('ai-photo', 20, 60_000), async (req: AuthedRequest, res) => {
  const requestId = crypto.randomUUID().slice(0, 8);
  const body = req.body as {
    imageUrls?: unknown;
    imageUrl?: unknown;
    dataUrl?: unknown;
    forceRefresh?: unknown;
    bypassCache?: unknown;
  };

  let rawInputs: unknown[] = [];
  if (Array.isArray(body.imageUrls)) {
    rawInputs = body.imageUrls;
  } else if (typeof body.imageUrl === 'string') {
    rawInputs = [body.imageUrl];
  } else if (typeof body.dataUrl === 'string') {
    rawInputs = [body.dataUrl];
  }

  if (rawInputs.length === 0 || rawInputs.length > 2) {
    res.status(400).json({
      error: 'Provide 1 or 2 uploaded image URLs or image data payloads to analyze.',
      failureStage: 'IMAGE_VALIDATION_FAILED',
      requestId,
    });
    return;
  }

  const MAX_URL_OR_DATAURL_CHARS = 7_500_000; // Covers up to 5 MB binary as Base64 data URL
  const cleanUrls = rawInputs.filter(
    (u): u is string =>
      typeof u === 'string' &&
      u.trim().length > 0 &&
      u.length <= MAX_URL_OR_DATAURL_CHARS &&
      (u.trim().startsWith('/uploads/') ||
        u.trim().startsWith('/src/assets/images/') ||
        u.trim().startsWith('data:image/'))
  );

  if (cleanUrls.length === 0) {
    res.status(400).json({
      error: 'Invalid or unsupported image reference provided. Upload a JPG, JPEG, PNG, or WEBP image.',
      failureStage: 'IMAGE_VALIDATION_FAILED',
      requestId,
    });
    return;
  }

  try {
    const extraction = await extractItemDetailsFromPhotos(cleanUrls, {
      bypassCache: Boolean(body.forceRefresh || body.bypassCache),
      requestId,
    });
    res.json({ extraction });
  } catch (err) {
    if (err instanceof AiPhotoAnalysisError) {
      res.status(err.httpStatus).json({
        error: err.userMessage,
        failureStage: err.failureStage,
        requestId: err.requestId,
        rateLimited: err.rateLimited,
        ...(process.env.NODE_ENV !== 'production' && err.diagnosticDetail
          ? { diagnosticDetail: err.diagnosticDetail }
          : {}),
      });
      return;
    }
    res.status(502).json({
      error: 'Unable to analyze this image. Please try again.',
      failureStage: 'AI_REQUEST_FAILED',
      requestId,
    });
  }
});

apiRouter.post('/ai/analyze', requireAuth, rateLimit('ai-analyze', 15, 60_000), async (req: AuthedRequest, res) => {
  const { itemId, preview } = req.body as {
    itemId?: string;
    preview?: {
      itemName: string;
      category: string;
      brand?: string;
      primaryColor: string;
      secondaryColor?: string;
      description: string;
      distinctiveFeatures?: string;
      imageUrls?: string[];
    };
  };

  if (itemId) {
    const row = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
    if (!row) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    const item = mapItemRow(row);
    if (item.ownerId !== req.user!.id && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'Unauthorized.' });
      return;
    }
    const result = await toolAnalyzeItemReport(itemId);
    res.json(result);
    return;
  }

  if (preview) {
    const analysis = await analyzeItemWithGemini({
      itemName: preview.itemName || 'Item',
      category: preview.category || 'Other',
      brand: preview.brand || 'Unknown',
      primaryColor: preview.primaryColor || 'Unknown',
      secondaryColor: preview.secondaryColor || '',
      description: preview.description || '',
      distinctiveFeatures: preview.distinctiveFeatures || '',
      imageUrls: preview.imageUrls ?? [],
    });
    res.json({ analysis });
    return;
  }

  res.status(400).json({ error: 'Provide itemId or preview payload.' });
});

apiRouter.post('/matches/run', requireAuth, rateLimit('matches-run', 15, 60_000), async (req: AuthedRequest, res) => {
  const { itemId } = req.body as { itemId?: string };
  if (!itemId) {
    res.status(400).json({ error: 'itemId is required.' });
    return;
  }
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId);
  if (!row) {
    res.status(404).json({ error: 'Report not found.' });
    return;
  }
  const item = mapItemRow(row);
  if (item.ownerId !== req.user!.id && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Unauthorized.' });
    return;
  }
  const matches = await toolSearchAndScoreMatches(itemId);
  res.json({ matches });
});

function hydrateMatchForViewer(match: MatchRecord, viewerId: string, viewerRole: string): MatchRecord {
  const lostRow = db.prepare('SELECT * FROM items WHERE id = ?').get(match.lostItemId);
  const foundRow = db.prepare('SELECT * FROM items WHERE id = ?').get(match.foundItemId);
  const verRow = db.prepare('SELECT id FROM verification_cases WHERE match_id = ?').get(match.id);
  const recRow = db.prepare('SELECT id FROM recovery_cases WHERE match_id = ?').get(match.id);

  return {
    ...match,
    lostItem: lostRow ? getPublicItemForViewer(mapItemRow(lostRow), viewerId, viewerRole) : undefined,
    foundItem: foundRow ? getPublicItemForViewer(mapItemRow(foundRow), viewerId, viewerRole) : undefined,
    verificationCaseId: verRow ? String(verRow.id) : null,
    recoveryCaseId: recRow ? String(recRow.id) : null,
  };
}

apiRouter.get('/matches', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const isAdmin = req.user!.role === 'admin';

  const rows = isAdmin
    ? db.prepare('SELECT * FROM matches WHERE confidence_score >= 50 ORDER BY confidence_score DESC').all()
    : db
        .prepare(
          `SELECT m.* FROM matches m
           JOIN items li ON li.id = m.lost_item_id
           JOIN items fi ON fi.id = m.found_item_id
           WHERE m.confidence_score >= 50 AND (li.owner_id = ? OR fi.owner_id = ?)
           ORDER BY m.confidence_score DESC`
        )
        .all(userId, userId);

  const matches = rows.map((r) => hydrateMatchForViewer(mapMatchRow(r), userId, req.user!.role));
  res.json({ matches });
});

apiRouter.get('/matches/:id', requireAuth, (req: AuthedRequest, res) => {
  const row = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
  if (!row) {
    res.status(404).json({ error: 'Match not found.' });
    return;
  }
  const match = hydrateMatchForViewer(mapMatchRow(row), req.user!.id, req.user!.role);
  if (
    req.user!.role !== 'admin' &&
    match.lostItem?.ownerId !== req.user!.id &&
    match.foundItem?.ownerId !== req.user!.id
  ) {
    res.status(403).json({ error: 'Access denied to this investigation.' });
    return;
  }
  res.json({ match });
});

apiRouter.post('/matches/:id/dismiss', requireAuth, (req: AuthedRequest, res) => {
  const row = db.prepare('SELECT * FROM matches WHERE id = ?').get(req.params.id);
  if (!row) {
    res.status(404).json({ error: 'Match not found.' });
    return;
  }
  const match = hydrateMatchForViewer(mapMatchRow(row), req.user!.id, req.user!.role);
  if (
    req.user!.role !== 'admin' &&
    match.lostItem?.ownerId !== req.user!.id &&
    match.foundItem?.ownerId !== req.user!.id
  ) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  db.prepare("UPDATE matches SET status = 'rejected', updated_at = ? WHERE id = ?").run(
    new Date().toISOString(),
    match.id
  );
  recordAuditLog(req.user!.id, 'MATCH_DISMISSED', 'match', match.id);
  res.json({ ok: true });
});

// --- OWNERSHIP VERIFICATION ---
apiRouter.get('/verification', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const isAdmin = req.user!.role === 'admin';

  const rows = isAdmin
    ? db.prepare('SELECT * FROM verification_cases ORDER BY updated_at DESC').all()
    : db
        .prepare(
          `SELECT vc.* FROM verification_cases vc
           JOIN matches m ON m.id = vc.match_id
           JOIN items li ON li.id = m.lost_item_id
           JOIN items fi ON fi.id = m.found_item_id
           WHERE vc.claimant_id = ? OR li.owner_id = ? OR fi.owner_id = ?
           ORDER BY vc.updated_at DESC`
        )
        .all(userId, userId, userId);

  const cases = rows.map((r) => {
    const v = mapVerificationRow(r);
    const matchRow = db.prepare('SELECT * FROM matches WHERE id = ?').get(v.matchId);
    const match = matchRow
      ? hydrateMatchForViewer(mapMatchRow(matchRow), userId, req.user!.role)
      : undefined;

    // Only show claimant's own answers to claimant or admin; never leak confidential found answers
    if (v.claimantId === userId || isAdmin) {
      const preview = getDecryptedAnswersForAuthorizedReviewer(
        r.encrypted_answers ? String(r.encrypted_answers) : null
      );
      if (preview) {
        v.submittedAnswersPreview = preview;
      }
    }
    return { ...v, match };
  });

  res.json({ cases });
});

apiRouter.post('/verification/start', requireAuth, rateLimit('ver-start', 10, 60_000), async (req: AuthedRequest, res) => {
  const parsed = verificationStartSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid matchId is required.' });
    return;
  }
  try {
    const result = await toolStartVerificationAndRecovery(parsed.data.matchId, req.user!.id);
    res.status(201).json(result);
  } catch (err) {
    res.status(403).json({ error: err instanceof Error ? err.message : 'Unable to start verification.' });
  }
});

apiRouter.post('/verification/answer', requireAuth, rateLimit('ver-answer', 10, 60_000), async (req: AuthedRequest, res) => {
  const parsed = verificationAnswerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Please answer all verification questions.' });
    return;
  }

  const verRow = db
    .prepare('SELECT * FROM verification_cases WHERE id = ?')
    .get(parsed.data.verificationCaseId);
  if (!verRow) {
    res.status(404).json({ error: 'Verification case not found.' });
    return;
  }
  const existing = mapVerificationRow(verRow);
  const limitCheck = canSubmitVerificationAttempt(existing.attemptCount);
  if (!limitCheck.allowed) {
    res.status(429).json({
      error: 'Maximum verification attempts reached. An administrator or finder must manually review this claim.',
    });
    return;
  }

  try {
    const encryptedAnswers = encryptSensitiveJson(parsed.data.answers);
    const updated = await toolEvaluateVerificationAnswers({
      verificationCaseId: parsed.data.verificationCaseId,
      claimantUserId: req.user!.id,
      answers: parsed.data.answers,
      encryptedAnswers,
    });
    res.json({ verificationCase: updated });
  } catch (err) {
    res.status(403).json({ error: err instanceof Error ? err.message : 'Verification answer rejected.' });
  }
});

apiRouter.post('/verification/review', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = verificationReviewSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid verification review payload.' });
    return;
  }

  const verRow = db
    .prepare('SELECT * FROM verification_cases WHERE id = ?')
    .get(parsed.data.verificationCaseId);
  if (!verRow) {
    res.status(404).json({ error: 'Verification case not found.' });
    return;
  }
  const ver = mapVerificationRow(verRow);
  const match = mapMatchRow(db.prepare('SELECT * FROM matches WHERE id = ?').get(ver.matchId)!);
  const lostItem = mapItemRow(db.prepare('SELECT * FROM items WHERE id = ?').get(match.lostItemId)!);
  const foundItem = mapItemRow(db.prepare('SELECT * FROM items WHERE id = ?').get(match.foundItemId)!);

  const isFinder = req.user!.id === foundItem.ownerId;
  const isOwner = req.user!.id === lostItem.ownerId;
  const isAdmin = req.user!.role === 'admin';

  if (!isFinder && !isOwner && !isAdmin) {
    res.status(403).json({ error: 'Not authorized to review this verification case.' });
    return;
  }

  const now = new Date().toISOString();
  if (parsed.data.decision === 'confirm_ownership') {
    const nextOwnerConfirmed = ver.ownerConfirmed || isOwner || isAdmin ? 1 : 0;
    const nextFinderConfirmed = ver.finderConfirmed || isFinder || isAdmin ? 1 : 0;
    const nextStatus =
      nextFinderConfirmed && nextOwnerConfirmed ? 'confirmed_by_human' : 'provisionally_verified';

    db.prepare(
      `UPDATE verification_cases
       SET owner_confirmed = ?, finder_confirmed = ?, verification_status = ?, reviewed_by = ?, updated_at = ?
       WHERE id = ?`
    ).run(nextOwnerConfirmed, nextFinderConfirmed, nextStatus, req.user!.id, now, ver.id);

    const recRow = db.prepare('SELECT * FROM recovery_cases WHERE match_id = ?').get(match.id);
    if (recRow) {
      db.prepare(
        'UPDATE recovery_cases SET owner_confirmed = ?, finder_confirmed = ?, updated_at = ? WHERE id = ?'
      ).run(nextOwnerConfirmed, nextFinderConfirmed, now, String(recRow.id));

      if (nextFinderConfirmed && nextOwnerConfirmed) {
        db.prepare("UPDATE matches SET status = 'verified', updated_at = ? WHERE id = ?").run(
          now,
          match.id
        );
        try {
          await toolUpdateRecoveryStage({
            recoveryCaseId: String(recRow.id),
            targetStage: 'recovery_coordination_started',
            actorId: req.user!.id,
            actorRole: req.user!.role,
            note: 'Both parties confirmed ownership verification. Safe handover coordination started.',
          });
        } catch {
          // Stage may already be coordination_started
        }
      }
    }
    recordAuditLog(req.user!.id, 'VERIFICATION_CONFIRMED', 'verification_case', ver.id);
  } else if (parsed.data.decision === 'request_more_info') {
    db.prepare(
      "UPDATE verification_cases SET verification_status = 'additional_information_required', reviewed_by = ?, updated_at = ? WHERE id = ?"
    ).run(req.user!.id, now, ver.id);
    await toolSendUserNotification({
      userId: lostItem.ownerId,
      title: 'Additional verification details requested',
      message: parsed.data.note || 'Please provide additional details in the Verification Center.',
      type: 'verification_requested',
      deepLink: `/dashboard?tab=verification&case=${ver.id}`,
    });
  } else {
    db.prepare(
      "UPDATE verification_cases SET verification_status = 'rejected', reviewed_by = ?, updated_at = ? WHERE id = ?"
    ).run(req.user!.id, now, ver.id);
    db.prepare("UPDATE matches SET status = 'rejected', updated_at = ? WHERE id = ?").run(
      now,
      match.id
    );
    recordAuditLog(req.user!.id, 'VERIFICATION_REJECTED', 'verification_case', ver.id);
  }

  const updated = mapVerificationRow(
    db.prepare('SELECT * FROM verification_cases WHERE id = ?').get(ver.id)!
  );
  res.json({ verificationCase: updated });
});

// --- RECOVERY TRACKER ---
apiRouter.get('/recovery', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const isAdmin = req.user!.role === 'admin';

  const rows = isAdmin
    ? db.prepare('SELECT * FROM recovery_cases ORDER BY updated_at DESC').all()
    : db
        .prepare(
          `SELECT rc.* FROM recovery_cases rc
           JOIN matches m ON m.id = rc.match_id
           JOIN items li ON li.id = m.lost_item_id
           JOIN items fi ON fi.id = m.found_item_id
           WHERE li.owner_id = ? OR fi.owner_id = ?
           ORDER BY rc.updated_at DESC`
        )
        .all(userId, userId);

  const cases = rows.map((r) => {
    const rec = mapRecoveryRow(r);
    const matchRow = db.prepare('SELECT * FROM matches WHERE id = ?').get(rec.matchId);
    const convRow = db.prepare('SELECT id FROM conversations WHERE recovery_case_id = ?').get(rec.id);
    const logRows = db
      .prepare('SELECT * FROM agent_logs WHERE recovery_case_id = ? ORDER BY created_at DESC LIMIT 10')
      .all(rec.id);
    return {
      ...rec,
      match: matchRow
        ? hydrateMatchForViewer(mapMatchRow(matchRow), userId, req.user!.role)
        : undefined,
      conversationId: convRow ? String(convRow.id) : null,
      agentLogs: logRows.map(mapAgentLogRow),
    };
  });

  res.json({ cases });
});

apiRouter.post('/recovery/:id/confirm', requireAuth, async (req: AuthedRequest, res) => {
  const recRow = db.prepare('SELECT * FROM recovery_cases WHERE id = ?').get(req.params.id);
  if (!recRow) {
    res.status(404).json({ error: 'Recovery case not found.' });
    return;
  }
  const rec = mapRecoveryRow(recRow);
  const match = mapMatchRow(db.prepare('SELECT * FROM matches WHERE id = ?').get(rec.matchId)!);
  const lostItem = mapItemRow(db.prepare('SELECT * FROM items WHERE id = ?').get(match.lostItemId)!);
  const foundItem = mapItemRow(db.prepare('SELECT * FROM items WHERE id = ?').get(match.foundItemId)!);

  const isOwner = req.user!.id === lostItem.ownerId;
  const isFinder = req.user!.id === foundItem.ownerId;
  const isAdmin = req.user!.role === 'admin';
  if (!isOwner && !isFinder && !isAdmin) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const now = new Date().toISOString();
  const nextOwner = rec.ownerConfirmed || isOwner || isAdmin ? 1 : 0;
  const nextFinder = rec.finderConfirmed || isFinder || isAdmin ? 1 : 0;

  db.prepare(
    'UPDATE recovery_cases SET owner_confirmed = ?, finder_confirmed = ?, updated_at = ? WHERE id = ?'
  ).run(nextOwner, nextFinder, now, rec.id);

  const verRow = db.prepare('SELECT id FROM verification_cases WHERE match_id = ?').get(match.id);
  if (verRow) {
    db.prepare(
      "UPDATE verification_cases SET owner_confirmed = ?, finder_confirmed = ?, verification_status = CASE WHEN ? = 1 AND ? = 1 THEN 'confirmed_by_human' ELSE verification_status END, updated_at = ? WHERE id = ?"
    ).run(nextOwner, nextFinder, nextOwner, nextFinder, now, String(verRow.id));
  }

  if (nextOwner && nextFinder && rec.status !== 'recovery_coordination_started' && rec.status !== 'recovery_completed') {
    try {
      await toolUpdateRecoveryStage({
        recoveryCaseId: rec.id,
        targetStage: 'recovery_coordination_started',
        actorId: req.user!.id,
        actorRole: req.user!.role,
        note: 'Dual confirmation completed. Handover coordination unlocked.',
      });
    } catch {
      // Ignore if already past coordination
    }
  }

  const updated = mapRecoveryRow(db.prepare('SELECT * FROM recovery_cases WHERE id = ?').get(rec.id)!);
  res.json({ recoveryCase: updated });
});

apiRouter.patch('/recovery/:id', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = recoveryUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid recovery stage update.' });
    return;
  }
  try {
    const updated = await toolUpdateRecoveryStage({
      recoveryCaseId: req.params.id,
      targetStage: parsed.data.stage,
      actorId: req.user!.id,
      actorRole: req.user!.role,
      note: parsed.data.note,
    });
    res.json({ recoveryCase: updated });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update stage.' });
  }
});

// --- NOTIFICATIONS ---
apiRouter.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40')
    .all(req.user!.id);
  const notifications = rows.map(mapNotificationRow);
  const unreadCount = notifications.filter((n) => !n.readAt).length;
  res.json({ notifications, unreadCount });
});

apiRouter.post('/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
  db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(
    new Date().toISOString(),
    req.user!.id
  );
  res.json({ ok: true });
});

apiRouter.patch('/notifications/:id', requireAuth, (req: AuthedRequest, res) => {
  const row = db.prepare('SELECT * FROM notifications WHERE id = ?').get(req.params.id);
  if (!row) {
    res.status(404).json({ error: 'Notification not found.' });
    return;
  }
  if (String(row.user_id) !== req.user!.id) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  db.prepare('UPDATE notifications SET read_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    req.params.id
  );
  res.json({ ok: true });
});

// --- PRIVATE MESSAGING ---
function assertConversationAccess(conversationId: string, userId: string, role: string) {
  const conv = db.prepare('SELECT * FROM conversations WHERE id = ?').get(conversationId);
  if (!conv) return null;
  const rec = db.prepare('SELECT * FROM recovery_cases WHERE id = ?').get(String(conv.recovery_case_id));
  if (!rec) return null;
  const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(String(rec.match_id));
  if (!match) return null;
  const lost = db.prepare('SELECT owner_id FROM items WHERE id = ?').get(String(match.lost_item_id));
  const found = db.prepare('SELECT owner_id FROM items WHERE id = ?').get(String(match.found_item_id));
  if (!lost || !found) return null;
  if (role !== 'admin' && String(lost.owner_id) !== userId && String(found.owner_id) !== userId) {
    return 'forbidden' as const;
  }
  return { conv, rec, lostOwnerId: String(lost.owner_id), foundOwnerId: String(found.owner_id) };
}

apiRouter.get('/conversations', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const isAdmin = req.user!.role === 'admin';

  const rows = isAdmin
    ? db
        .prepare(
          `SELECT c.id, c.recovery_case_id, rc.case_reference, rc.status, li.item_name, li.image_urls_json,
                  p1.full_name as owner_name, p2.full_name as finder_name
           FROM conversations c
           JOIN recovery_cases rc ON rc.id = c.recovery_case_id
           JOIN matches m ON m.id = rc.match_id
           JOIN items li ON li.id = m.lost_item_id
           JOIN items fi ON fi.id = m.found_item_id
           JOIN profiles p1 ON p1.id = li.owner_id
           JOIN profiles p2 ON p2.id = fi.owner_id
           ORDER BY rc.updated_at DESC`
        )
        .all()
    : db
        .prepare(
          `SELECT c.id, c.recovery_case_id, rc.case_reference, rc.status, li.item_name, li.image_urls_json,
                  p1.full_name as owner_name, p2.full_name as finder_name
           FROM conversations c
           JOIN recovery_cases rc ON rc.id = c.recovery_case_id
           JOIN matches m ON m.id = rc.match_id
           JOIN items li ON li.id = m.lost_item_id
           JOIN items fi ON fi.id = m.found_item_id
           JOIN profiles p1 ON p1.id = li.owner_id
           JOIN profiles p2 ON p2.id = fi.owner_id
           WHERE li.owner_id = ? OR fi.owner_id = ?
           ORDER BY rc.updated_at DESC`
        )
        .all(userId, userId);

  const conversations = rows.map((r) => {
    const convId = String(r.id);
    const lastMsg = db
      .prepare('SELECT content, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(convId);
    const msgs = db
      .prepare('SELECT sender_id, read_by_json FROM messages WHERE conversation_id = ?')
      .all(convId);
    const unreadCount = msgs.filter((m) => {
      if (String(m.sender_id) === userId) return false;
      const readBy = JSON.parse(String(m.read_by_json ?? '[]')) as string[];
      return !readBy.includes(userId);
    }).length;
    const imgs = JSON.parse(String(r.image_urls_json ?? '[]')) as string[];

    return {
      id: convId,
      recoveryCaseId: String(r.recovery_case_id),
      caseReference: String(r.case_reference),
      itemName: String(r.item_name),
      itemImage: imgs[0] ?? null,
      status: r.status,
      participantNames: [String(r.owner_name), String(r.finder_name)],
      lastMessage: lastMsg ? String(lastMsg.content) : null,
      lastMessageAt: lastMsg ? String(lastMsg.created_at) : null,
      unreadCount,
    };
  });

  res.json({ conversations });
});

apiRouter.get('/conversations/:id/messages', requireAuth, (req: AuthedRequest, res) => {
  const access = assertConversationAccess(req.params.id, req.user!.id, req.user!.role);
  if (!access) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied to this private conversation.' });
    return;
  }

  const rows = db
    .prepare(
      `SELECT m.*, p.full_name as sender_name
       FROM messages m
       JOIN profiles p ON p.id = m.sender_id
       WHERE m.conversation_id = ?
       ORDER BY m.created_at ASC`
    )
    .all(req.params.id);

  // Mark messages as read by current user
  for (const r of rows) {
    const readBy = JSON.parse(String(r.read_by_json ?? '[]')) as string[];
    if (!readBy.includes(req.user!.id)) {
      readBy.push(req.user!.id);
      db.prepare('UPDATE messages SET read_by_json = ? WHERE id = ?').run(
        JSON.stringify(readBy),
        String(r.id)
      );
    }
  }

  const messages = rows.map((r) => ({
    id: String(r.id),
    conversationId: String(r.conversation_id),
    senderId: String(r.sender_id),
    senderName: String(r.sender_name),
    content: String(r.content),
    createdAt: String(r.created_at),
  }));

  res.json({ messages });
});

apiRouter.post('/messages', requireAuth, rateLimit('messages', 30, 60_000), (req: AuthedRequest, res) => {
  const parsed = sendMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid message.' });
    return;
  }

  const access = assertConversationAccess(parsed.data.conversationId, req.user!.id, req.user!.role);
  if (!access) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'You are not a participant in this conversation.' });
    return;
  }

  const msgId = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO messages (id, conversation_id, sender_id, content, read_by_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    msgId,
    parsed.data.conversationId,
    req.user!.id,
    parsed.data.content,
    JSON.stringify([req.user!.id]),
    now
  );

  res.status(201).json({
    message: {
      id: msgId,
      conversationId: parsed.data.conversationId,
      senderId: req.user!.id,
      senderName: req.user!.fullName,
      content: parsed.data.content,
      createdAt: now,
    },
  });
});

// --- ADMIN CONSOLE (ROLE-GUARDED ON SERVER) ---
apiRouter.get('/admin/overview', requireAdmin, (_req: AuthedRequest, res) => {
  const users = db
    .prepare(
      'SELECT id, full_name, email, avatar_url, role, contact_preference, show_overview, is_suspended, created_at FROM profiles ORDER BY created_at DESC'
    )
    .all()
    .map(mapProfileRow);

  const reports = db
    .prepare('SELECT * FROM items ORDER BY created_at DESC LIMIT 50')
    .all()
    .map((r) => mapItemRow(r));

  const duplicates = reports.filter((r) => Boolean(r.duplicateOfId) && r.status !== 'duplicate_merged');

  const suspiciousClaims = db
    .prepare(
      "SELECT * FROM verification_cases WHERE attempt_count >= 3 OR verification_status IN ('review_required', 'rejected') ORDER BY updated_at DESC"
    )
    .all()
    .map(mapVerificationRow);

  const matches = db
    .prepare('SELECT * FROM matches ORDER BY created_at DESC LIMIT 40')
    .all()
    .map(mapMatchRow);

  const recoveryCases = db
    .prepare('SELECT * FROM recovery_cases ORDER BY updated_at DESC LIMIT 40')
    .all()
    .map(mapRecoveryRow);

  const agentLogs = db
    .prepare('SELECT * FROM agent_logs ORDER BY created_at DESC LIMIT 40')
    .all()
    .map(mapAgentLogRow);

  const auditLogs = db
    .prepare(
      `SELECT al.*, p.email as actor_email
       FROM audit_logs al
       LEFT JOIN profiles p ON p.id = al.actor_id
       ORDER BY al.created_at DESC LIMIT 60`
    )
    .all()
    .map(mapAuditLogRow);

  res.json({
    users,
    reports,
    duplicates,
    suspiciousClaims,
    matches,
    recoveryCases,
    agentLogs,
    auditLogs,
  });
});

apiRouter.patch('/admin/users/:id', requireAdmin, (req: AuthedRequest, res) => {
  const { isSuspended, role } = req.body as { isSuspended?: boolean; role?: 'user' | 'admin' };
  const row = db.prepare('SELECT id FROM profiles WHERE id = ?').get(req.params.id);
  if (!row) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (req.params.id === req.user!.id && isSuspended) {
    res.status(400).json({ error: 'Cannot suspend your own active admin account.' });
    return;
  }
  if (typeof isSuspended === 'boolean') {
    db.prepare('UPDATE profiles SET is_suspended = ? WHERE id = ?').run(isSuspended ? 1 : 0, req.params.id);
  }
  if (role === 'user' || role === 'admin') {
    db.prepare('UPDATE profiles SET role = ? WHERE id = ?').run(role, req.params.id);
  }
  recordAuditLog(req.user!.id, 'ADMIN_USER_UPDATED', 'profile', req.params.id);
  res.json({ ok: true });
});

apiRouter.patch('/admin/reports/:id', requireAdmin, (req: AuthedRequest, res) => {
  const { status } = req.body as { status?: string };
  if (!status || !['active', 'flagged', 'closed', 'duplicate_merged'].includes(status)) {
    res.status(400).json({ error: 'Invalid moderation status.' });
    return;
  }
  const publicVisible = status === 'active' ? 1 : 0;
  db.prepare('UPDATE items SET status = ?, public_visible = ?, updated_at = ? WHERE id = ?').run(
    status,
    publicVisible,
    new Date().toISOString(),
    req.params.id
  );
  invalidatePublicQueryCache();
  recordAuditLog(req.user!.id, `ADMIN_REPORT_${status.toUpperCase()}`, 'item', req.params.id);
  res.json({ ok: true });
});

apiRouter.post('/agent/chat', requireAuth, async (req: AuthedRequest, res) => {
  const { message, history = [], pageContext } = req.body as {
    message?: string;
    history?: Array<{ sender: 'user' | 'agent'; content: string }>;
    pageContext?: string;
  };
  if (!message || typeof message !== 'string' || !message.trim()) {
    res.status(400).json({ error: 'Message content is required.' });
    return;
  }

  const allowedContexts = new Set([
    'explore',
    'lost',
    'matches',
    'verification',
    'recovery',
    'messages',
    'settings',
    'notifications',
    'report_wizard',
    'admin',
    'general',
  ]);
  const safeContext =
    typeof pageContext === 'string' && allowedContexts.has(pageContext) ? pageContext : 'general';

  const userId = req.user!.id;
  const myItems = db
    .prepare('SELECT * FROM items WHERE owner_id = ? AND status != ?')
    .all(userId, 'duplicate_merged')
    .map((r) => mapItemRow(r));

  const myMatches = db
    .prepare(
      `SELECT m.* FROM matches m
       JOIN items li ON li.id = m.lost_item_id
       JOIN items fi ON fi.id = m.found_item_id
       WHERE li.owner_id = ? OR fi.owner_id = ?`
    )
    .all(userId, userId)
    .map((r) => mapMatchRow(r));

  const myRecoveryCases = db
    .prepare(
      `SELECT rc.* FROM recovery_cases rc
       JOIN matches m ON m.id = rc.match_id
       JOIN items li ON li.id = m.lost_item_id
       JOIN items fi ON fi.id = m.found_item_id
       WHERE li.owner_id = ? OR fi.owner_id = ?`
    )
    .all(userId, userId)
    .map((r) => mapRecoveryRow(r));

  const contextData = {
    currentPage: safeContext,
    user: { fullName: req.user!.fullName, role: req.user!.role },
    myItems: myItems.map((item) => ({
      referenceCode: item.referenceCode,
      reportType: item.reportType,
      itemName: item.itemName,
      category: item.category,
      brand: item.brand,
      primaryColor: item.primaryColor,
      status: item.status,
      generalLocation: item.generalLocation,
      reportedAt: item.reportedAt,
    })),
    myMatches: myMatches.map((m) => ({
      confidenceScore: m.confidenceScore,
      classification: m.classification,
      status: m.status,
      explanation: m.explanation,
    })),
    myRecoveryCases: myRecoveryCases.map((rc) => ({
      caseReference: rc.caseReference,
      status: rc.status,
    })),
  };

  const ai = getGeminiClient();
  const normalizedMsg = message.trim().toLowerCase();
  const contextHelpNotes: Record<string, string> = {
    explore: 'In Explore, you can browse and filter active reports, or start a new report via "Report Lost Item".',
    lost: 'In My Lost Items, you can review or update your reports and click "FOUND THIS ITEM" once recovered.',
    matches: 'In AI Matches, you can inspect 6-signal confidence breakdowns and initiate ownership verification.',
    verification: 'In Verification Center, owners answer detective questions to confirm identity before handover.',
    recovery: 'In Recovery Tracker, you can follow all 11 recovery stages from submission to handover.',
    messages:
      'In Messages (FINDIGO CONNECT), finders and owners communicate end-to-end encrypted, verify ownership privately, optionally share location with consent, and coordinate safe public handover.',
    settings: 'In Settings, you can manage your profile details, contact preferences, and map layer defaults.',
    report_wizard: 'In the Lost Item Wizard, upload photos for Gemini visual extraction and select an India location pin on the live map.',
  };

  let topicNote = contextHelpNotes[safeContext] ?? 'Use the left navigation to explore reports, inspect AI matches, verify ownership, or track recoveries.';
  if (normalizedMsg.includes('report') && normalizedMsg.includes('suspicious')) {
    topicNote =
      'If someone behaves suspiciously, asks for money/ransom, or pressures you into an unsafe private location, use "Block" and "Report" directly in the FINDIGO CONNECT chat header and never share personal financial details.';
  } else if (normalizedMsg.includes('report')) {
    topicNote = 'To report a lost item, click "Report Lost Item" in the sidebar, upload up to 2 photos for automatic AI item detail extraction, pin the India location on the interactive map, and add private verification clues.';
  } else if (normalizedMsg.includes('match')) {
    topicNote = `You currently have ${myMatches.length} AI match(es). Open "AI Matches" in the sidebar to inspect 6-signal confidence scores and start ownership verification.`;
  } else if (normalizedMsg.includes('verify') || normalizedMsg.includes('ownership')) {
    topicNote = 'To verify ownership, open "Verification Center" or ask private verification questions inside FINDIGO CONNECT. Human owner confirmation is always required before handover.';
  } else if (normalizedMsg.includes('handover') || normalizedMsg.includes('location') || normalizedMsg.includes('meet')) {
    topicNote =
      'For safe handover, meet only in busy daylight public spots (police help desks, campus security, metro stations, or bank/mall lobbies), verify ownership details first, and only share live location temporarily when actively meeting.';
  } else if (normalizedMsg.includes('recovery') || normalizedMsg.includes('process')) {
    topicNote = `FINDIGO tracks recoveries across 11 stages from Report Submitted to Recovery Completed. You currently have ${myRecoveryCases.length} active recovery case(s) in "Recovery Tracker".`;
  } else if (normalizedMsg.includes('navigate') || normalizedMsg.includes('help')) {
    topicNote = 'Use the left sidebar for Explore, My Lost Items, AI Matches, Verification Center, Recovery Tracker, Messages (FINDIGO CONNECT), and Settings.';
  }

  const fallbackReply = `Live AI generation is temporarily unavailable right now. Account summary: ${myItems.length} report(s), ${myMatches.length} AI match(es), and ${myRecoveryCases.length} recovery case(s). ${topicNote}`;

  if (!ai) {
    res.json({ reply: fallbackReply, aiAvailable: false });
    return;
  }

  try {
    const contents: Array<{ role: string; parts: Array<{ text: string }> }> = [];
    const safeHistory = Array.isArray(history) ? history.slice(-8) : [];
    for (const h of safeHistory) {
      if (h && typeof h.content === 'string' && h.content.trim()) {
        contents.push({
          role: h.sender === 'user' ? 'user' : 'model',
          parts: [{ text: h.content.slice(0, 1500) }],
        });
      }
    }
    contents.push({ role: 'user', parts: [{ text: message.trim().slice(0, 2000) }] });

    const systemInstruction = [
      'You are the FINDIGO AI Assistant, an expert lost-and-found recovery assistant helping authenticated users navigate FINDIGO and track their lost items.',
      'You have access ONLY to the authenticated user\'s authorized summary records provided below. Never expose confidential verification answers, passwords, session tokens, or other users\' private reports.',
      'End-to-end encrypted FINDIGO CONNECT chats are strictly private: you NEVER have automatic access to encrypted chat contents unless the user explicitly shares a specific message with you.',
      'Never declare ownership verified on behalf of an owner — only the human item owner can verify ownership and mark an item recovered.',
      'Never fabricate match results, items, or platform capabilities.',
      'Supported FINDIGO capabilities you can guide users on: (1) Reporting lost items with Gemini photo analysis and the India-restricted live map pin picker, (2) Discovering items in Explore and initiating FINDIGO CONNECT via "I Found This Item", (3) Managing reports in My Lost Items, (4) Inspecting 6-signal matches in AI Matches, (5) Completing Ownership Verification in Verification Center or inside FINDIGO CONNECT, (6) Safe public handover tips & consent-based location sharing, (7) Reporting or blocking suspicious behavior, and (8) Account/Privacy Settings.',
      'Keep replies concise, clear, structured, and directly helpful.',
      `USER AUTHORIZED DATA CONTEXT:\n${JSON.stringify(contextData)}`,
    ].join('\n\n');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents,
      config: {
        systemInstruction,
      },
    });

    const reply = response.text?.trim();
    if (!reply) {
      res.json({ reply: fallbackReply, aiAvailable: false });
      return;
    }
    res.json({ reply, aiAvailable: true });
  } catch (err) {
    console.warn('Agent chat AI call failed, returning friendly unavailable response:', err);
    res.json({ reply: fallbackReply, aiAvailable: false });
  }
});

// Safe confined upload file serving
export function serveUploadHandler(filename: string): string | null {
  const safePath = resolveSafeUploadPath(filename);
  if (!safePath || !fs.existsSync(safePath)) return null;
  return safePath;
}

// In-memory cache for geocoding & India place search to avoid redundant external lookups
interface GeoLocationPayload {
  latitude: number;
  longitude: number;
  formattedAddress: string;
  placeName: string;
  street: string;
  area: string;
  city: string;
  district: string;
  state: string;
  postalCode: string;
  country: string;
  countryCode: string;
}

const geocodeCache = new Map<string, GeoLocationPayload>();
const osmPlaceCache = new Map<string, GeoLocationPayload>();

const NOMINATIM_HEADERS = {
  'User-Agent': 'FINDIGO-LostAndFound/1.0 (+https://findigo.app)',
  Accept: 'application/json',
};

interface NominatimAddress {
  amenity?: string;
  building?: string;
  university?: string;
  college?: string;
  school?: string;
  railway?: string;
  station?: string;
  hospital?: string;
  tourism?: string;
  leisure?: string;
  shop?: string;
  house_number?: string;
  road?: string;
  pedestrian?: string;
  footway?: string;
  neighbourhood?: string;
  quarter?: string;
  residential?: string;
  suburb?: string;
  village?: string;
  town?: string;
  city?: string;
  municipality?: string;
  city_district?: string;
  state_district?: string;
  county?: string;
  state?: string;
  postcode?: string;
  country?: string;
  country_code?: string;
}

interface NominatimItem {
  osm_type?: string;
  osm_id?: number;
  lat: string;
  lon: string;
  name?: string;
  display_name?: string;
  address?: NominatimAddress;
  error?: string;
}

function parseGoogleAddressComponents(
  lat: number,
  lng: number,
  formattedAddress: string,
  explicitName: string | undefined,
  comps: Array<{ long_name: string; short_name: string; types: string[] }>
): GeoLocationPayload {
  const findComp = (type: string) => comps.find((c) => c.types.includes(type));
  const findType = (type: string) => findComp(type)?.long_name || '';

  const streetNumber = findType('street_number');
  const route = findType('route');
  const street = [streetNumber, route].filter(Boolean).join(' ');

  const area =
    findType('sublocality_level_2') ||
    findType('sublocality_level_1') ||
    findType('sublocality') ||
    findType('neighborhood') ||
    findType('colloquial_area') ||
    '';

  const city =
    findType('locality') ||
    findType('postal_town') ||
    findType('administrative_area_level_3') ||
    '';

  const district = findType('administrative_area_level_2') || '';
  const state = findType('administrative_area_level_1') || '';
  const postalCode = findType('postal_code') || '';
  const countryComp = findComp('country');
  const country = countryComp?.long_name || '';
  const countryCode = (countryComp?.short_name || '').toLowerCase();

  const placeName =
    explicitName ||
    findType('point_of_interest') ||
    findType('premise') ||
    findType('establishment') ||
    findType('subpremise') ||
    route ||
    area ||
    city ||
    district ||
    state ||
    'Selected Location';

  return {
    latitude: lat,
    longitude: lng,
    formattedAddress,
    placeName,
    street,
    area,
    city: city || district,
    district,
    state,
    postalCode,
    country,
    countryCode,
  };
}

function parseNominatimResult(lat: number, lng: number, data: NominatimItem): GeoLocationPayload {
  const addr = data.address || {};
  const streetName = addr.road || addr.pedestrian || addr.footway || '';
  const street = [addr.house_number, streetName].filter(Boolean).join(' ');
  const area =
    addr.suburb ||
    addr.neighbourhood ||
    addr.quarter ||
    addr.residential ||
    addr.village ||
    '';
  const city =
    addr.city ||
    addr.town ||
    addr.municipality ||
    addr.city_district ||
    addr.village ||
    addr.state_district ||
    addr.county ||
    '';
  const district = addr.state_district || addr.county || '';
  const state = addr.state || '';
  const postalCode = addr.postcode || '';
  const country = addr.country || '';
  const countryCode = (addr.country_code || '').toLowerCase();

  const placeName =
    data.name ||
    addr.amenity ||
    addr.university ||
    addr.college ||
    addr.school ||
    addr.railway ||
    addr.station ||
    addr.hospital ||
    addr.building ||
    addr.tourism ||
    addr.leisure ||
    addr.shop ||
    streetName ||
    area ||
    city ||
    district ||
    state ||
    'Selected Location';

  const dedupedParts: string[] = [];
  for (const part of [placeName, street, area, city, district, state, postalCode, country]) {
    const clean = (part || '').trim();
    if (clean && !dedupedParts.some((existing) => existing.toLowerCase() === clean.toLowerCase())) {
      dedupedParts.push(clean);
    }
  }
  const formattedAddress = data.display_name?.trim() || dedupedParts.join(', ');

  return {
    latitude: lat,
    longitude: lng,
    formattedAddress,
    placeName,
    street,
    area,
    city,
    district,
    state,
    postalCode,
    country,
    countryCode,
  };
}

async function fetchNominatimReverse(lat: number, lng: number): Promise<GeoLocationPayload | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1&accept-language=en`;
    const response = await fetch(url, {
      headers: NOMINATIM_HEADERS,
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = (await response.json()) as NominatimItem;
    if (data.error || !data.display_name) return null;
    return parseNominatimResult(lat, lng, data);
  } finally {
    clearTimeout(timeout);
  }
}

apiRouter.get('/maps/geocode', async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);

  if (isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    res.status(400).json({ error: 'Valid latitude and longitude are required' });
    return;
  }
  if (!isWithinIndia(lat, lng)) {
    res.status(400).json({ error: 'Please select a location within India.' });
    return;
  }

  // Cache key rounded to 4 decimals (~11m resolution)
  const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = geocodeCache.get(cacheKey);
  if (cached) {
    if (!isIndiaCountry(cached.country, cached.countryCode) || !isWithinIndia(cached.latitude, cached.longitude)) {
      res.status(400).json({ error: 'Please select a location within India.' });
      return;
    }
    res.json(cached);
    return;
  }

  const apiKey = process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY;

  if (apiKey && apiKey !== 'MY_GOOGLE_MAPS_API_KEY') {
    try {
      const gUrl = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&region=in&language=en&key=${apiKey}`;
      const gRes = await fetch(gUrl);
      const data = (await gRes.json()) as {
        status?: string;
        results?: Array<{
          formatted_address: string;
          address_components: Array<{ long_name: string; short_name: string; types: string[] }>;
        }>;
      };

      if (data.status === 'OK' && data.results && data.results.length > 0) {
        const first = data.results[0];
        const parsed = parseGoogleAddressComponents(
          lat,
          lng,
          first.formatted_address,
          undefined,
          first.address_components || []
        );

        if (!isIndiaCountry(parsed.country, parsed.countryCode)) {
          res.status(400).json({ error: 'Please select a location within India.' });
          return;
        }

        geocodeCache.set(cacheKey, parsed);
        res.json(parsed);
        return;
      }
    } catch (err) {
      console.warn('Google Maps reverse geocode fetch failed:', err);
    }
  }

  // Real OpenStreetMap Nominatim reverse geocoding (India-verified)
  try {
    const nominatimResult = await fetchNominatimReverse(lat, lng);
    if (nominatimResult) {
      if (!isIndiaCountry(nominatimResult.country, nominatimResult.countryCode)) {
        res.status(400).json({ error: 'Please select a location within India.' });
        return;
      }
      geocodeCache.set(cacheKey, nominatimResult);
      res.json(nominatimResult);
      return;
    }
  } catch (err) {
    console.warn('OpenStreetMap reverse geocode fetch failed:', err);
  }

  res.status(404).json({
    error: 'Address unavailable. Please move the pin or search for a location.',
  });
});

apiRouter.get('/maps/autocomplete', async (req, res) => {
  const input = String(req.query.input || '').trim();
  if (input.length < 2) {
    res.json({ predictions: [] });
    return;
  }

  const apiKey = process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY;
  if (apiKey && apiKey !== 'MY_GOOGLE_MAPS_API_KEY') {
    try {
      const lat = req.query.lat ? Number(req.query.lat) : undefined;
      const lng = req.query.lng ? Number(req.query.lng) : undefined;
      const locParam =
        lat && lng && !isNaN(lat) && !isNaN(lng) && isWithinIndia(lat, lng)
          ? `&location=${lat},${lng}&radius=50000`
          : '';
      const url = `https://maps.googleapis.com/maps/api/place/autocomplete/json?input=${encodeURIComponent(
        input
      )}${locParam}&components=country:in&region=in&language=en&key=${apiKey}`;

      const gRes = await fetch(url);
      const data = (await gRes.json()) as {
        status?: string;
        predictions?: Array<{
          place_id: string;
          description: string;
          structured_formatting?: { main_text: string; secondary_text?: string };
        }>;
      };

      if (data.status === 'OK' || data.status === 'ZERO_RESULTS') {
        const predictions = (data.predictions || []).map((p) => ({
          placeId: p.place_id,
          description: p.description,
          mainText: p.structured_formatting?.main_text || p.description,
          secondaryText: p.structured_formatting?.secondary_text || '',
        }));
        res.json({ predictions });
        return;
      }
    } catch (err) {
      console.warn('Google Place autocomplete fetch failed, falling back to OSM:', err);
    }
  }

  // Real OpenStreetMap Nominatim search strictly bounded to India
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
      input
    )}&countrycodes=in&viewbox=68.1623,35.6745,97.3955,6.7471&bounded=1&addressdetails=1&limit=8&accept-language=en`;

    const osmRes = await fetch(url, {
      headers: NOMINATIM_HEADERS,
      signal: controller.signal,
    });
    if (!osmRes.ok) {
      res.json({ predictions: [] });
      return;
    }
    const items = (await osmRes.json()) as NominatimItem[];
    const predictions: Array<{
      placeId: string;
      description: string;
      mainText: string;
      secondaryText: string;
    }> = [];

    for (const item of items) {
      const lat = Number(item.lat);
      const lng = Number(item.lon);
      if (!isWithinIndia(lat, lng)) continue;
      if (!isIndiaCountry(item.address?.country, item.address?.country_code)) continue;

      const parsed = parseNominatimResult(lat, lng, item);
      const placeId = `osm:${item.osm_type || 'node'}:${item.osm_id || `${lat.toFixed(5)}_${lng.toFixed(5)}`}:${lat.toFixed(6)}:${lng.toFixed(6)}`;
      osmPlaceCache.set(placeId, parsed);

      const mainText = parsed.placeName || parsed.city || parsed.state || input;
      const secondaryParts = [parsed.area, parsed.city, parsed.district, parsed.state, parsed.postalCode]
        .filter((v, idx, arr) => v && v.toLowerCase() !== mainText.toLowerCase() && arr.indexOf(v) === idx);
      const secondaryText = secondaryParts.join(', ') || parsed.formattedAddress;

      predictions.push({
        placeId,
        description: parsed.formattedAddress,
        mainText,
        secondaryText,
      });
    }

    res.json({ predictions });
  } catch (err) {
    console.warn('OpenStreetMap search autocomplete failed:', err);
    res.json({ predictions: [] });
  } finally {
    clearTimeout(timeout);
  }
});

apiRouter.get('/maps/place-details', async (req, res) => {
  const placeId = String(req.query.placeId || '').trim();
  if (!placeId) {
    res.status(400).json({ error: 'placeId is required' });
    return;
  }

  // Handle cached or coordinate-encoded OpenStreetMap India place IDs
  if (placeId.startsWith('osm:')) {
    const cached = osmPlaceCache.get(placeId);
    if (cached) {
      if (!isWithinIndia(cached.latitude, cached.longitude) || !isIndiaCountry(cached.country, cached.countryCode)) {
        res.status(400).json({ error: 'Please select a location within India.' });
        return;
      }
      res.json(cached);
      return;
    }

    const parts = placeId.split(':');
    const lat = Number(parts[3]);
    const lng = Number(parts[4]);
    if (!isNaN(lat) && !isNaN(lng)) {
      if (!isWithinIndia(lat, lng)) {
        res.status(400).json({ error: 'Please select a location within India.' });
        return;
      }
      const reversed = await fetchNominatimReverse(lat, lng);
      if (reversed && isIndiaCountry(reversed.country, reversed.countryCode)) {
        osmPlaceCache.set(placeId, reversed);
        res.json(reversed);
        return;
      }
    }
    res.status(404).json({ error: 'Place details not found' });
    return;
  }

  const apiKey = process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey || apiKey === 'MY_GOOGLE_MAPS_API_KEY') {
    res.status(400).json({ error: 'Invalid place reference for active map provider.' });
    return;
  }

  try {
    const url = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(
      placeId
    )}&fields=geometry,name,formatted_address,address_components&language=en&key=${apiKey}`;

    const gRes = await fetch(url);
    const data = (await gRes.json()) as {
      result?: {
        name?: string;
        formatted_address?: string;
        geometry?: { location: { lat: number; lng: number } };
        address_components?: Array<{ long_name: string; short_name: string; types: string[] }>;
      };
    };

    if (!data.result?.geometry?.location) {
      res.status(404).json({ error: 'Place details not found' });
      return;
    }

    const { lat, lng } = data.result.geometry.location;
    if (!isWithinIndia(lat, lng)) {
      res.status(400).json({ error: 'Please select a location within India.' });
      return;
    }

    const parsed = parseGoogleAddressComponents(
      lat,
      lng,
      data.result.formatted_address || '',
      data.result.name,
      data.result.address_components || []
    );

    if (!isIndiaCountry(parsed.country, parsed.countryCode)) {
      res.status(400).json({ error: 'Please select a location within India.' });
      return;
    }

    res.json(parsed);
  } catch (err) {
    console.warn('Place details fetch failed:', err);
    res.status(500).json({ error: 'Failed to retrieve place details' });
  }
});

apiRouter.use('/connect', connectRouter);

apiRouter.use((_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});
