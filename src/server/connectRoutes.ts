import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { db, mapItemRow } from './db.ts';
import { invalidatePublicQueryCache } from './jobs.ts';
import { toolSendUserNotification } from './agents/recoveryAgent.ts';
import { emitConnectEvent } from './ws.ts';
import {
  type AuthedRequest,
  UPLOADS_DIR,
  rateLimit,
  recordAuditLog,
  requireAuth,
} from './security.ts';
import { verifyDevicePrekeySignature } from '../lib/crypto/e2ee.ts';
import { isItemPubliclyDiscoverable } from '../lib/verification/evaluator.ts';
import {
  connectHandoverActionSchema,
  connectHandoverProposeSchema,
  connectReportSchema,
  connectVerificationAskSchema,
  connectVerificationDecisionSchema,
  connectVerificationEvidenceSchema,
  deleteConnectMessageSchema,
  editConnectMessageSchema,
  initiateConnectConversationSchema,
  reactConnectMessageSchema,
  registerDeviceSchema,
  rotateDeviceKeysSchema,
  sendConnectMessageSchema,
  startLocationShareSchema,
  updateLocationShareSchema,
  uploadEncryptedAttachmentSchema,
} from '../lib/validation/schemas.ts';
import type {
  ConnectConversationView,
  ConnectEditRevisionRecord,
  ConnectHandoverRecord,
  ConnectLocationSessionRecord,
  ConnectMessageReactionRecord,
  ConnectMessageRecord,
  ConnectVerificationRecord,
  E2eeEncryptedEnvelope,
  UserDevicePublic,
} from '../types/reclaim.ts';

export const connectRouter = express.Router();

const CONNECT_UPLOADS_DIR = path.resolve(UPLOADS_DIR, 'connect');
if (!fs.existsSync(CONNECT_UPLOADS_DIR)) {
  fs.mkdirSync(CONNECT_UPLOADS_DIR, { recursive: true });
}

const MAX_ENCRYPTED_ATTACHMENT_BYTES = 15 * 1024 * 1024;

function mapDeviceRow(row: Record<string, unknown>): UserDevicePublic {
  const otps = JSON.parse(String(row.one_time_prekeys_json ?? '[]')) as Array<{
    id: number;
    pubKey: string;
  }>;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    deviceLabel: String(row.device_label),
    identityDhPub: String(row.identity_dh_pub),
    identitySigPub: String(row.identity_sig_pub),
    signedPrekeyPub: String(row.signed_prekey_pub),
    signedPrekeySig: String(row.signed_prekey_sig),
    signedPrekeyId: Number(row.signed_prekey_id ?? 1),
    oneTimePrekeyCount: otps.length,
    fingerprint: String(row.fingerprint),
    revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    createdAt: String(row.created_at),
    lastSeenAt: String(row.last_seen_at),
  };
}

function getConversationRow(conversationId: string) {
  return db
    .prepare('SELECT * FROM connect_conversations WHERE id = ?')
    .get(conversationId) as Record<string, unknown> | undefined;
}

function assertConnectParticipant(
  conversationId: string,
  userId: string
): { conv: Record<string, unknown>; role: 'finder' | 'owner'; otherUserId: string } | 'not_found' | 'forbidden' {
  const conv = getConversationRow(conversationId);
  if (!conv) return 'not_found';
  const finderId = String(conv.finder_id);
  const ownerId = String(conv.owner_id);
  if (userId !== finderId && userId !== ownerId) {
    return 'forbidden';
  }
  return {
    conv,
    role: userId === finderId ? 'finder' : 'owner',
    otherUserId: userId === finderId ? ownerId : finderId,
  };
}

function assertActiveDeviceOwnedByUser(deviceId: string, userId: string): boolean {
  const row = db
    .prepare('SELECT id, revoked_at FROM user_devices WHERE id = ? AND user_id = ?')
    .get(deviceId, userId) as { id?: string; revoked_at?: string | null } | undefined;
  return Boolean(row && !row.revoked_at);
}

function areUsersBlocked(userA: string, userB: string): boolean {
  const row = db
    .prepare(
      'SELECT 1 FROM connect_blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?) LIMIT 1'
    )
    .get(userA, userB, userB, userA);
  return Boolean(row);
}

export function expireStaleLocationSessions(conversationId?: string): void {
  const now = new Date().toISOString();
  if (conversationId) {
    db.prepare(
      `UPDATE connect_location_sessions
       SET status = 'expired', updated_at = ?
       WHERE conversation_id = ? AND mode = 'live' AND status = 'active' AND expires_at IS NOT NULL AND expires_at <= ?`
    ).run(now, conversationId, now);
  } else {
    db.prepare(
      `UPDATE connect_location_sessions
       SET status = 'expired', updated_at = ?
       WHERE mode = 'live' AND status = 'active' AND expires_at IS NOT NULL AND expires_at <= ?`
    ).run(now, now);
  }
}

function mapConnectMessageRow(
  row: Record<string, unknown>,
  senderName: string,
  viewerId: string
): ConnectMessageRecord {
  const receipts = db
    .prepare('SELECT user_id, delivered_at, read_at FROM connect_receipts WHERE message_id = ?')
    .all(String(row.id)) as Array<{
    user_id: string;
    delivered_at: string | null;
    read_at: string | null;
  }>;

  const deletedScope = row.deleted_scope ? (String(row.deleted_scope) as 'sender' | 'everyone') : null;
  const wiped = deletedScope === 'everyone';

  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    senderId: String(row.sender_id),
    senderName,
    senderDeviceId: String(row.sender_device_id),
    messageKind: row.message_kind as ConnectMessageRecord['messageKind'],
    systemEvent: row.system_event ? String(row.system_event) : null,
    ciphertextB64: wiped ? '' : String(row.ciphertext_b64 ?? ''),
    ivB64: wiped ? '' : String(row.iv_b64 ?? ''),
    wrappedKeys: wiped ? {} : (JSON.parse(String(row.wrapped_keys_json ?? '{}')) as ConnectMessageRecord['wrappedKeys']),
    senderSigB64: wiped ? '' : String(row.sender_sig_b64 ?? ''),
    seqNum: Number(row.seq_num ?? 0),
    replyToId: row.reply_to_id ? String(row.reply_to_id) : null,
    attachmentId: wiped || !row.attachment_id ? null : String(row.attachment_id),
    locationSessionId: row.location_session_id ? String(row.location_session_id) : null,
    editedAt: row.edited_at ? String(row.edited_at) : null,
    editHistory: wiped
      ? []
      : (JSON.parse(String(row.edit_history_json ?? '[]')) as ConnectEditRevisionRecord[]),
    deletedScope,
    deletedBy: row.deleted_by ? String(row.deleted_by) : null,
    deletedAt: row.deleted_at ? String(row.deleted_at) : null,
    reactions: wiped
      ? []
      : (JSON.parse(String(row.reactions_json ?? '[]')) as ConnectMessageReactionRecord[]),
    deliveredTo: receipts.filter((r) => Boolean(r.delivered_at) && r.user_id !== viewerId).map((r) => r.user_id),
    readBy: receipts.filter((r) => Boolean(r.read_at)).map((r) => r.user_id),
    createdAt: String(row.created_at),
  };
}

function buildConversationView(convRow: Record<string, unknown>, viewerId: string): ConnectConversationView | null {
  const convId = String(convRow.id);
  const finderId = String(convRow.finder_id);
  const ownerId = String(convRow.owner_id);
  if (viewerId !== finderId && viewerId !== ownerId) return null;

  const itemRow = db.prepare('SELECT * FROM items WHERE id = ?').get(String(convRow.item_id));
  if (!itemRow) return null;
  const item = mapItemRow(itemRow);

  const myRole: 'finder' | 'owner' = viewerId === finderId ? 'finder' : 'owner';
  const counterpartyId = myRole === 'finder' ? ownerId : finderId;
  const counterpartyRow = db
    .prepare('SELECT id, full_name FROM profiles WHERE id = ?')
    .get(counterpartyId) as { id: string; full_name: string } | undefined;

  const lastRow = db
    .prepare(
      `SELECT m.*, p.full_name as sender_name
       FROM connect_messages m
       JOIN profiles p ON p.id = m.sender_id
       WHERE m.conversation_id = ?
       ORDER BY m.created_at DESC
       LIMIT 1`
    )
    .get(convId) as Record<string, unknown> | undefined;

  const unreadCountRow = db
    .prepare(
      `SELECT COUNT(*) as c
       FROM connect_messages m
       LEFT JOIN connect_receipts cr ON cr.message_id = m.id AND cr.user_id = ?
       WHERE m.conversation_id = ?
         AND m.sender_id != ?
         AND m.message_kind != 'system'
         AND cr.read_at IS NULL`
    )
    .get(viewerId, convId, viewerId) as { c: number } | undefined;

  return {
    id: convId,
    itemId: item.id,
    finderId,
    ownerId,
    myRole,
    status: convRow.status as ConnectConversationView['status'],
    verificationStatus: convRow.verification_status as ConnectConversationView['verificationStatus'],
    recoveryStatus: convRow.recovery_status as ConnectConversationView['recoveryStatus'],
    ownerAcceptedAt: convRow.owner_accepted_at ? String(convRow.owner_accepted_at) : null,
    declinedAt: convRow.declined_at ? String(convRow.declined_at) : null,
    closedAt: convRow.closed_at ? String(convRow.closed_at) : null,
    blockedBy: convRow.blocked_by ? String(convRow.blocked_by) : null,
    createdAt: String(convRow.created_at),
    updatedAt: String(convRow.updated_at),
    unreadCount: Number(unreadCountRow?.c ?? 0),
    item: {
      id: item.id,
      referenceCode: item.referenceCode,
      itemName: item.itemName,
      category: item.category,
      primaryColor: item.primaryColor,
      generalLocation: item.generalLocation,
      status: item.status,
      imageUrl: item.imageUrls[0] ?? null,
      reportedAt: item.reportedAt,
    },
    counterparty: {
      id: counterpartyId,
      fullName: counterpartyRow?.full_name ?? 'FINDIGO Participant',
      roleInChat: myRole === 'finder' ? 'owner' : 'finder',
    },
    lastMessage: lastRow
      ? mapConnectMessageRow(lastRow, String(lastRow.sender_name), viewerId)
      : null,
  };
}

async function sendRealtimeNotification(input: {
  userId: string;
  title: string;
  message: string;
  type: Parameters<typeof toolSendUserNotification>[0]['type'];
  relatedCaseId?: string | null;
  deepLink: string;
}) {
  await toolSendUserNotification(input);
  emitConnectEvent([input.userId], {
    type: 'notification:new',
    notification: {
      title: input.title,
      type: input.type,
      relatedCaseId: input.relatedCaseId ?? null,
      deepLink: input.deepLink,
    },
  });
}

// --- 1. DEVICE KEY MANAGEMENT ---

connectRouter.get('/devices', requireAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM user_devices WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.user!.id);
  res.json({ devices: rows.map(mapDeviceRow) });
});

connectRouter.post('/devices', requireAuth, rateLimit('connect_devices', 20, 60_000), (req: AuthedRequest, res) => {
  const parsed = registerDeviceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid device key bundle.' });
    return;
  }

  const d = parsed.data;
  const sigValid = verifyDevicePrekeySignature({
    id: d.deviceId,
    signedPrekeyId: d.signedPrekeyId,
    signedPrekeyPub: d.signedPrekeyPub,
    signedPrekeySig: d.signedPrekeySig,
    identitySigPub: d.identitySigPub,
  });

  if (!sigValid) {
    res.status(400).json({ error: 'Signed prekey signature verification failed.' });
    return;
  }

  const now = new Date().toISOString();
  const existing = db
    .prepare('SELECT id, user_id, revoked_at FROM user_devices WHERE id = ?')
    .get(d.deviceId) as { id: string; user_id: string; revoked_at: string | null } | undefined;

  if (existing && existing.user_id !== req.user!.id) {
    res.status(409).json({ error: 'Device ID conflict.' });
    return;
  }
  if (existing?.revoked_at) {
    res.status(403).json({ error: 'Revoked device IDs cannot be reactivated. Register a new keypair.' });
    return;
  }

  if (existing) {
    db.prepare(
      `UPDATE user_devices
       SET device_label = ?, signed_prekey_pub = ?, signed_prekey_sig = ?, signed_prekey_id = ?,
           one_time_prekeys_json = ?, last_seen_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      d.deviceLabel,
      d.signedPrekeyPub,
      d.signedPrekeySig,
      d.signedPrekeyId,
      JSON.stringify(d.oneTimePrekeys),
      now,
      d.deviceId,
      req.user!.id
    );
  } else {
    db.prepare(
      `INSERT INTO user_devices (
        id, user_id, device_label, identity_dh_pub, identity_sig_pub,
        signed_prekey_pub, signed_prekey_sig, signed_prekey_id,
        one_time_prekeys_json, fingerprint, revoked_at, created_at, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
    ).run(
      d.deviceId,
      req.user!.id,
      d.deviceLabel,
      d.identityDhPub,
      d.identitySigPub,
      d.signedPrekeyPub,
      d.signedPrekeySig,
      d.signedPrekeyId,
      JSON.stringify(d.oneTimePrekeys),
      d.fingerprint,
      now,
      now
    );
  }

  recordAuditLog(req.user!.id, 'CONNECT_DEVICE_REGISTERED', 'user_device', d.deviceId, d.deviceLabel);
  const device = mapDeviceRow(db.prepare('SELECT * FROM user_devices WHERE id = ?').get(d.deviceId)!);
  const devices = db
    .prepare('SELECT * FROM user_devices WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.user!.id)
    .map(mapDeviceRow);
  res.status(201).json({ device, devices });
});

connectRouter.post('/devices/rotate', requireAuth, rateLimit('connect_rotate', 20, 60_000), (req: AuthedRequest, res) => {
  const parsed = rotateDeviceKeysSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid key rotation payload.' });
    return;
  }
  const d = parsed.data;
  const existing = db
    .prepare('SELECT * FROM user_devices WHERE id = ? AND user_id = ?')
    .get(d.deviceId, req.user!.id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Device not found.' });
    return;
  }
  if (existing.revoked_at) {
    res.status(403).json({ error: 'Cannot rotate keys on a revoked device.' });
    return;
  }

  const sigValid = verifyDevicePrekeySignature({
    id: d.deviceId,
    signedPrekeyId: d.signedPrekeyId,
    signedPrekeyPub: d.signedPrekeyPub,
    signedPrekeySig: d.signedPrekeySig,
    identitySigPub: String(existing.identity_sig_pub),
  });
  if (!sigValid) {
    res.status(400).json({ error: 'Prekey rotation signature failed verification.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE user_devices
     SET signed_prekey_pub = ?, signed_prekey_sig = ?, signed_prekey_id = ?,
         one_time_prekeys_json = ?, last_seen_at = ?
     WHERE id = ? AND user_id = ?`
  ).run(
    d.signedPrekeyPub,
    d.signedPrekeySig,
    d.signedPrekeyId,
    JSON.stringify(d.oneTimePrekeys),
    now,
    d.deviceId,
    req.user!.id
  );

  recordAuditLog(req.user!.id, 'CONNECT_KEYS_ROTATED', 'user_device', d.deviceId);
  const devices = db
    .prepare('SELECT * FROM user_devices WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.user!.id)
    .map(mapDeviceRow);
  res.json({ devices });
});

connectRouter.post('/devices/:deviceId/revoke', requireAuth, (req: AuthedRequest, res) => {
  const existing = db
    .prepare('SELECT * FROM user_devices WHERE id = ? AND user_id = ?')
    .get(req.params.deviceId, req.user!.id);
  if (!existing) {
    res.status(404).json({ error: 'Device not found.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE user_devices SET revoked_at = ?, last_seen_at = ? WHERE id = ? AND user_id = ?').run(
    now,
    now,
    req.params.deviceId,
    req.user!.id
  );

  recordAuditLog(req.user!.id, 'CONNECT_DEVICE_REVOKED', 'user_device', req.params.deviceId);
  emitConnectEvent([req.user!.id], {
    type: 'device:revoked',
    userId: req.user!.id,
    deviceId: req.params.deviceId,
    revokedAt: now,
  });

  const devices = db
    .prepare('SELECT * FROM user_devices WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.user!.id)
    .map(mapDeviceRow);
  res.json({ devices });
});

connectRouter.get('/conversations/:id/keys', requireAuth, (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied to conversation encryption keys.' });
    return;
  }

  const finderDevices = db
    .prepare('SELECT * FROM user_devices WHERE user_id = ? ORDER BY created_at ASC')
    .all(String(access.conv.finder_id))
    .map(mapDeviceRow);
  const ownerDevices = db
    .prepare('SELECT * FROM user_devices WHERE user_id = ? ORDER BY created_at ASC')
    .all(String(access.conv.owner_id))
    .map(mapDeviceRow);

  res.json({
    finderId: String(access.conv.finder_id),
    ownerId: String(access.conv.owner_id),
    finderDevices,
    ownerDevices,
  });
});

function getActiveVerifiedUserDevices(userId: string): UserDevicePublic[] {
  return db
    .prepare('SELECT * FROM user_devices WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at ASC')
    .all(userId)
    .map(mapDeviceRow)
    .filter((d) =>
      verifyDevicePrekeySignature({
        id: d.id,
        signedPrekeyId: d.signedPrekeyId,
        signedPrekeyPub: d.signedPrekeyPub,
        signedPrekeySig: d.signedPrekeySig,
        identitySigPub: d.identitySigPub,
      })
    );
}

connectRouter.get('/items/:itemId/recipient-keys', requireAuth, (req: AuthedRequest, res) => {
  try {
    const itemRow = db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.itemId);
    if (!itemRow) {
      res.status(404).json({ error: 'This item is no longer available for recovery contact.' });
      return;
    }
    const item = mapItemRow(itemRow);
    if (item.reportType !== 'lost' || !isItemPubliclyDiscoverable(item)) {
      res.status(400).json({ error: 'This item is no longer available for recovery contact.' });
      return;
    }

    const finderId = req.user!.id;
    const ownerId = item.ownerId;
    if (!ownerId || finderId === ownerId) {
      res.status(400).json({ error: 'You cannot start a conversation with your own account.' });
      return;
    }

    const ownerProfile = db
      .prepare('SELECT id, full_name, is_suspended FROM profiles WHERE id = ?')
      .get(ownerId) as { id: string; full_name: string; is_suspended: number } | undefined;
    if (!ownerProfile || Boolean(ownerProfile.is_suspended)) {
      res.status(404).json({ error: 'Unable to load recipient security information. Please try again.' });
      return;
    }

    if (areUsersBlocked(finderId, ownerId)) {
      res.status(403).json({ error: 'Communication with this user has been blocked.' });
      return;
    }

    const ownerDevices = getActiveVerifiedUserDevices(ownerId);
    const myDevices = getActiveVerifiedUserDevices(finderId);

    const existingConv = db
      .prepare('SELECT id, status FROM connect_conversations WHERE item_id = ? AND finder_id = ? AND owner_id = ?')
      .get(item.id, finderId, ownerId) as { id: string; status: string } | undefined;

    let hasExistingChatMessages = false;
    if (existingConv) {
      const chatCountRow = db
        .prepare("SELECT COUNT(*) as c FROM connect_messages WHERE conversation_id = ? AND message_kind = 'chat'")
        .get(existingConv.id) as { c?: number } | undefined;
      hasExistingChatMessages = Number(chatCountRow?.c ?? 0) > 0;
    }

    res.json({
      ownerId: item.ownerId,
      ownerName: String(ownerProfile.full_name),
      ownerDevices,
      myDevices,
      existingConversationId: existingConv?.id ?? null,
      hasExistingChatMessages,
    });
  } catch (err) {
    console.error('[CONNECT] Failed to load recipient keys for item:', req.params.itemId, err instanceof Error ? err.message : 'Unknown error');
    res.status(500).json({ error: 'Unable to load recipient security information. Please try again.' });
  }
});

// --- 2. FINDER-TO-OWNER INITIATION & CONVERSATION LIFECYCLE ---

connectRouter.post(
  '/conversations/initiate',
  requireAuth,
  rateLimit('connect_initiate', 15, 60_000),
  async (req: AuthedRequest, res) => {
    try {
      const parsed = initiateConnectConversationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid initiation payload.' });
        return;
      }

      // 1. Validate the selected lost-item report
      const itemRow = db.prepare('SELECT * FROM items WHERE id = ?').get(parsed.data.itemId);
      if (!itemRow) {
        res.status(404).json({ error: 'This item is no longer available for recovery contact.' });
        return;
      }
      const item = mapItemRow(itemRow);
      if (item.reportType !== 'lost' || !isItemPubliclyDiscoverable(item)) {
        res.status(400).json({ error: 'This item is no longer available for recovery contact.' });
        return;
      }

      // 2. Validate the authenticated finder & 3. Retrieve the actual item owner
      const finderId = req.user!.id;
      const ownerId = item.ownerId;
      if (!finderId || !ownerId || finderId === ownerId) {
        res.status(400).json({ error: 'You cannot start a conversation with your own account.' });
        return;
      }

      // 4. Validate both participants exist and are active
      const finderProfile = db
        .prepare('SELECT id, full_name, is_suspended FROM profiles WHERE id = ?')
        .get(finderId) as { id: string; full_name: string; is_suspended: number } | undefined;
      const ownerProfile = db
        .prepare('SELECT id, full_name, is_suspended FROM profiles WHERE id = ?')
        .get(ownerId) as { id: string; full_name: string; is_suspended: number } | undefined;

      if (!finderProfile || !ownerProfile || Boolean(finderProfile.is_suspended) || Boolean(ownerProfile.is_suspended)) {
        res.status(404).json({ error: 'Unable to load recipient security information. Please try again.' });
        return;
      }

      if (areUsersBlocked(finderId, ownerId)) {
        res.status(403).json({ error: 'Communication with this user has been blocked.' });
        return;
      }

      // 6 & 7. Retrieve encryption keys and verify both participants can securely participate
      const finderDevices = getActiveVerifiedUserDevices(finderId);
      if (finderDevices.length === 0) {
        res.status(409).json({
          error: 'Secure conversation setup is incomplete. Your device encryption keys are not registered yet.',
        });
        return;
      }

      const ownerDevices = getActiveVerifiedUserDevices(ownerId);
      if (ownerDevices.length === 0) {
        res.status(409).json({
          error: 'Secure conversation setup is incomplete. The item owner has not initialized their end-to-end encryption keys yet.',
        });
        return;
      }

      if (parsed.data.initialEnvelope) {
        if (!assertActiveDeviceOwnedByUser(parsed.data.initialEnvelope.senderDeviceId, finderId)) {
          res.status(403).json({ error: 'Sender device is not active or does not belong to your account.' });
          return;
        }
      }

      // 5 & 8. Check whether a conversation already exists for this finder, owner, and item
      const existing = db
        .prepare('SELECT * FROM connect_conversations WHERE item_id = ? AND finder_id = ? AND owner_id = ?')
        .get(item.id, finderId, ownerId) as Record<string, unknown> | undefined;

      const now = new Date().toISOString();

      if (existing) {
        const existingConvId = String(existing.id);
        const existingStatus = String(existing.status ?? 'pending_owner');

        if (existingStatus === 'blocked') {
          res.status(403).json({ error: 'Communication with this user has been blocked.' });
          return;
        }

        // If a previously closed or declined thread is re-contacted while the lost item is still active, reopen it
        if (existingStatus === 'closed' || existingStatus === 'declined') {
          const restoredStatus = existing.owner_accepted_at ? 'active' : 'pending_owner';
          db.prepare(
            `UPDATE connect_conversations
             SET status = ?, closed_at = NULL, declined_at = NULL, recovery_status = 'coordinating', updated_at = ?
             WHERE id = ?`
          ).run(restoredStatus, now, existingConvId);
        }

        const existingChatCountRow = db
          .prepare("SELECT COUNT(*) as c FROM connect_messages WHERE conversation_id = ? AND message_kind = 'chat'")
          .get(existingConvId) as { c?: number } | undefined;
        const hasExistingChatMessages = Number(existingChatCountRow?.c ?? 0) > 0;

        if (parsed.data.initialEnvelope && !hasExistingChatMessages) {
          const env = parsed.data.initialEnvelope;
          const firstMsgId = parsed.data.initialMessageId ?? crypto.randomUUID();
          const msgTs = new Date().toISOString();
          db.prepare(
            `INSERT INTO connect_messages (
              id, conversation_id, sender_id, sender_device_id, message_kind, system_event,
              ciphertext_b64, iv_b64, wrapped_keys_json, sender_sig_b64, seq_num, created_at
            ) VALUES (?, ?, ?, ?, 'chat', NULL, ?, ?, ?, ?, ?, ?)`
          ).run(
            firstMsgId,
            existingConvId,
            finderId,
            env.senderDeviceId,
            env.ciphertextB64,
            env.ivB64,
            JSON.stringify(env.wrappedKeys),
            env.senderSigB64,
            env.seqNum,
            msgTs
          );
          db.prepare(
            'INSERT INTO connect_receipts (message_id, user_id, delivered_at, read_at) VALUES (?, ?, ?, ?)'
          ).run(firstMsgId, finderId, msgTs, msgTs);
          db.prepare('UPDATE connect_conversations SET updated_at = ? WHERE id = ?').run(msgTs, existingConvId);
        }

        const refreshedExisting = getConversationRow(existingConvId)!;
        const view = buildConversationView(refreshedExisting, finderId);
        res.json({
          conversation: view,
          created: false,
          hasExistingChatMessages,
        });
        return;
      }

      const convId = crypto.randomUUID();

      db.prepare(
        `INSERT INTO connect_conversations (
          id, item_id, finder_id, owner_id, status, verification_status, recovery_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'pending_owner', 'not_started', 'coordinating', ?, ?)`
      ).run(convId, item.id, finderId, ownerId, now, now);

      // Structural system initiation event (never contains private plaintext or contact PII)
      const sysMsgId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO connect_messages (
          id, conversation_id, sender_id, sender_device_id, message_kind, system_event,
          ciphertext_b64, iv_b64, wrapped_keys_json, sender_sig_b64, seq_num, created_at
        ) VALUES (?, ?, ?, 'system', 'system', 'conversation_initiated', '', '', '{}', '', 0, ?)`
      ).run(sysMsgId, convId, finderId, now);

      let insertedInitialMessage = false;
      if (parsed.data.initialEnvelope) {
        const env = parsed.data.initialEnvelope;
        const firstMsgId = parsed.data.initialMessageId ?? crypto.randomUUID();
        const msgTs = new Date(Date.now() + 5).toISOString();
        db.prepare(
          `INSERT INTO connect_messages (
            id, conversation_id, sender_id, sender_device_id, message_kind, system_event,
            ciphertext_b64, iv_b64, wrapped_keys_json, sender_sig_b64, seq_num, created_at
          ) VALUES (?, ?, ?, ?, 'chat', NULL, ?, ?, ?, ?, ?, ?)`
        ).run(
          firstMsgId,
          convId,
          finderId,
          env.senderDeviceId,
          env.ciphertextB64,
          env.ivB64,
          JSON.stringify(env.wrappedKeys),
          env.senderSigB64,
          env.seqNum,
          msgTs
        );
        db.prepare(
          'INSERT INTO connect_receipts (message_id, user_id, delivered_at, read_at) VALUES (?, ?, ?, ?)'
        ).run(firstMsgId, finderId, msgTs, msgTs);
        insertedInitialMessage = true;
      }

      await sendRealtimeNotification({
        userId: ownerId,
        title: `Potential finder contacted you: ${item.itemName}`,
        message: `A FINDIGO user opened an end-to-end encrypted recovery chat regarding "${item.itemName}" (${item.referenceCode}). Review and verify before handover.`,
        type: 'new_recovery_chat',
        relatedCaseId: convId,
        deepLink: `/dashboard?tab=messages&connect=${convId}`,
      });

      recordAuditLog(finderId, 'CONNECT_CONVERSATION_INITIATED', 'connect_conversation', convId, item.referenceCode);

      const createdRow = getConversationRow(convId)!;
      const ownerView = buildConversationView(createdRow, ownerId);
      const finderView = buildConversationView(createdRow, finderId);

      emitConnectEvent([ownerId], { type: 'conversation:update', conversation: ownerView });
      emitConnectEvent([finderId], { type: 'conversation:update', conversation: finderView });

      res.status(201).json({
        conversation: finderView,
        created: true,
        hasExistingChatMessages: insertedInitialMessage,
      });
    } catch (err) {
      console.error('[CONNECT] Failed to initiate conversation:', err instanceof Error ? err.message : 'Unknown error');
      res.status(500).json({ error: 'Unable to create the conversation. Please try again.' });
    }
  }
);

connectRouter.get('/conversations', requireAuth, (req: AuthedRequest, res) => {
  expireStaleLocationSessions();
  const rows = db
    .prepare(
      `SELECT * FROM connect_conversations
       WHERE finder_id = ? OR owner_id = ?
       ORDER BY updated_at DESC`
    )
    .all(req.user!.id, req.user!.id);

  const conversations = rows
    .map((r) => buildConversationView(r, req.user!.id))
    .filter((v): v is ConnectConversationView => Boolean(v));

  res.json({ conversations });
});

connectRouter.get('/conversations/:id', requireAuth, (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied to this private recovery conversation.' });
    return;
  }
  expireStaleLocationSessions(req.params.id);
  res.json({ conversation: buildConversationView(access.conv, req.user!.id) });
});

connectRouter.post('/conversations/:id/accept', requireAuth, async (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden' || access.role !== 'owner') {
    res.status(403).json({ error: 'Only the lost item owner can accept this recovery chat.' });
    return;
  }
  if (String(access.conv.status) === 'blocked') {
    res.status(400).json({ error: 'Blocked conversation cannot be accepted.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    "UPDATE connect_conversations SET status = 'active', owner_accepted_at = COALESCE(owner_accepted_at, ?), updated_at = ? WHERE id = ?"
  ).run(now, now, req.params.id);

  const sysMsgId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO connect_messages (
      id, conversation_id, sender_id, sender_device_id, message_kind, system_event,
      ciphertext_b64, iv_b64, wrapped_keys_json, sender_sig_b64, seq_num, created_at
    ) VALUES (?, ?, ?, 'system', 'system', 'owner_accepted', '', '', '{}', '', 0, ?)`
  ).run(sysMsgId, req.params.id, req.user!.id, now);

  const updated = getConversationRow(req.params.id)!;
  const ownerView = buildConversationView(updated, String(updated.owner_id));
  const finderView = buildConversationView(updated, String(updated.finder_id));

  await sendRealtimeNotification({
    userId: String(updated.finder_id),
    title: 'Recovery chat accepted by owner',
    message: 'The item owner accepted your FINDIGO CONNECT recovery thread.',
    type: 'case_update',
    relatedCaseId: req.params.id,
    deepLink: `/dashboard?tab=messages&connect=${req.params.id}`,
  });

  emitConnectEvent([String(updated.owner_id)], { type: 'conversation:update', conversation: ownerView });
  emitConnectEvent([String(updated.finder_id)], { type: 'conversation:update', conversation: finderView });

  res.json({ conversation: ownerView });
});

connectRouter.post('/conversations/:id/decline', requireAuth, async (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden' || access.role !== 'owner') {
    res.status(403).json({ error: 'Only the lost item owner can decline this conversation.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(
    "UPDATE connect_conversations SET status = 'declined', declined_at = ?, updated_at = ? WHERE id = ?"
  ).run(now, now, req.params.id);
  db.prepare(
    "UPDATE connect_location_sessions SET status = 'stopped', stopped_at = ?, updated_at = ? WHERE conversation_id = ? AND status = 'active'"
  ).run(now, now, req.params.id);

  db.prepare(
    `INSERT INTO connect_messages (
      id, conversation_id, sender_id, sender_device_id, message_kind, system_event,
      ciphertext_b64, iv_b64, wrapped_keys_json, sender_sig_b64, seq_num, created_at
    ) VALUES (?, ?, ?, 'system', 'system', 'owner_declined', '', '', '{}', '', 0, ?)`
  ).run(crypto.randomUUID(), req.params.id, req.user!.id, now);

  const updated = getConversationRow(req.params.id)!;
  const ownerView = buildConversationView(updated, String(updated.owner_id));
  const finderView = buildConversationView(updated, String(updated.finder_id));
  emitConnectEvent([String(updated.owner_id)], { type: 'conversation:update', conversation: ownerView });
  emitConnectEvent([String(updated.finder_id)], { type: 'conversation:update', conversation: finderView });
  res.json({ conversation: ownerView });
});

connectRouter.post('/conversations/:id/close', requireAuth, (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(
    "UPDATE connect_conversations SET status = 'closed', closed_at = ?, recovery_status = 'closed', updated_at = ? WHERE id = ?"
  ).run(now, now, req.params.id);
  db.prepare(
    "UPDATE connect_location_sessions SET status = 'stopped', stopped_at = ?, updated_at = ? WHERE conversation_id = ? AND status = 'active'"
  ).run(now, now, req.params.id);

  db.prepare(
    `INSERT INTO connect_messages (
      id, conversation_id, sender_id, sender_device_id, message_kind, system_event,
      ciphertext_b64, iv_b64, wrapped_keys_json, sender_sig_b64, seq_num, created_at
    ) VALUES (?, ?, ?, 'system', 'system', 'conversation_closed', '', '', '{}', '', 0, ?)`
  ).run(crypto.randomUUID(), req.params.id, req.user!.id, now);

  const updated = getConversationRow(req.params.id)!;
  const finderView = buildConversationView(updated, String(updated.finder_id));
  const ownerView = buildConversationView(updated, String(updated.owner_id));
  emitConnectEvent([String(updated.finder_id)], { type: 'conversation:update', conversation: finderView });
  emitConnectEvent([String(updated.owner_id)], { type: 'conversation:update', conversation: ownerView });
  res.json({ conversation: buildConversationView(updated, req.user!.id) });
});

connectRouter.post('/conversations/:id/block', requireAuth, (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO connect_blocks (blocker_id, blocked_id, conversation_id, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(blocker_id, blocked_id) DO NOTHING`
  ).run(req.user!.id, access.otherUserId, req.params.id, now);

  db.prepare(
    "UPDATE connect_conversations SET status = 'blocked', blocked_by = ?, updated_at = ? WHERE id = ?"
  ).run(req.user!.id, now, req.params.id);
  db.prepare(
    "UPDATE connect_location_sessions SET status = 'stopped', stopped_at = ?, updated_at = ? WHERE conversation_id = ? AND status = 'active'"
  ).run(now, now, req.params.id);

  db.prepare(
    `INSERT INTO connect_messages (
      id, conversation_id, sender_id, sender_device_id, message_kind, system_event,
      ciphertext_b64, iv_b64, wrapped_keys_json, sender_sig_b64, seq_num, created_at
    ) VALUES (?, ?, ?, 'system', 'system', 'user_blocked', '', '', '{}', '', 0, ?)`
  ).run(crypto.randomUUID(), req.params.id, req.user!.id, now);

  recordAuditLog(req.user!.id, 'CONNECT_USER_BLOCKED', 'connect_conversation', req.params.id);

  const updated = getConversationRow(req.params.id)!;
  emitConnectEvent([String(updated.finder_id)], {
    type: 'conversation:update',
    conversation: buildConversationView(updated, String(updated.finder_id)),
  });
  emitConnectEvent([String(updated.owner_id)], {
    type: 'conversation:update',
    conversation: buildConversationView(updated, String(updated.owner_id)),
  });
  res.json({ conversation: buildConversationView(updated, req.user!.id) });
});

connectRouter.post('/conversations/:id/unblock', requireAuth, (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  if (String(access.conv.blocked_by ?? '') !== req.user!.id) {
    res.status(403).json({ error: 'Only the participant who blocked this thread can unblock it.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare('DELETE FROM connect_blocks WHERE blocker_id = ? AND blocked_id = ?').run(
    req.user!.id,
    access.otherUserId
  );
  const restoredStatus = access.conv.owner_accepted_at ? 'active' : 'pending_owner';
  db.prepare(
    'UPDATE connect_conversations SET status = ?, blocked_by = NULL, updated_at = ? WHERE id = ?'
  ).run(restoredStatus, now, req.params.id);

  const updated = getConversationRow(req.params.id)!;
  emitConnectEvent([String(updated.finder_id)], {
    type: 'conversation:update',
    conversation: buildConversationView(updated, String(updated.finder_id)),
  });
  emitConnectEvent([String(updated.owner_id)], {
    type: 'conversation:update',
    conversation: buildConversationView(updated, String(updated.owner_id)),
  });
  res.json({ conversation: buildConversationView(updated, req.user!.id) });
});

connectRouter.post('/conversations/:id/report', requireAuth, rateLimit('connect_report', 10, 60_000), (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const parsed = connectReportSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid report payload.' });
    return;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO connect_reports (id, conversation_id, reporter_id, reported_user_id, message_id, reason, details, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)`
  ).run(
    id,
    req.params.id,
    req.user!.id,
    access.otherUserId,
    parsed.data.messageId ?? null,
    parsed.data.reason,
    parsed.data.details,
    now
  );

  recordAuditLog(req.user!.id, 'CONNECT_CONVERSATION_REPORTED', 'connect_report', id, parsed.data.reason);
  res.status(201).json({ reportId: id, ok: true });
});

// --- 3. ENCRYPTED MESSAGES, EDITS, DELETES, REACTIONS & RECEIPTS ---

connectRouter.get('/conversations/:id/messages', requireAuth, (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied to encrypted conversation messages.' });
    return;
  }

  const rows = db
    .prepare(
      `SELECT m.*, p.full_name as sender_name
       FROM connect_messages m
       JOIN profiles p ON p.id = m.sender_id
       WHERE m.conversation_id = ?
       ORDER BY m.created_at ASC`
    )
    .all(req.params.id) as Array<Record<string, unknown>>;

  const now = new Date().toISOString();
  const receiptUpdates: Array<{ messageId: string }> = [];
  for (const r of rows) {
    if (String(r.sender_id) !== req.user!.id && String(r.message_kind) !== 'system') {
      const msgId = String(r.id);
      const existing = db
        .prepare('SELECT read_at FROM connect_receipts WHERE message_id = ? AND user_id = ?')
        .get(msgId, req.user!.id) as { read_at: string | null } | undefined;
      if (!existing?.read_at) {
        db.prepare(
          `INSERT INTO connect_receipts (message_id, user_id, delivered_at, read_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(message_id, user_id) DO UPDATE SET
             delivered_at = COALESCE(connect_receipts.delivered_at, excluded.delivered_at),
             read_at = COALESCE(connect_receipts.read_at, excluded.read_at)`
        ).run(msgId, req.user!.id, now, now);
        receiptUpdates.push({ messageId: msgId });
      }
    }
  }

  if (receiptUpdates.length > 0) {
    for (const upd of receiptUpdates) {
      emitConnectEvent([access.otherUserId], {
        type: 'receipt:update',
        conversationId: req.params.id,
        messageId: upd.messageId,
        userId: req.user!.id,
        deliveredAt: now,
        readAt: now,
      });
    }
  }

  const messages = rows
    .filter((r) => {
      if (String(r.deleted_scope ?? '') === 'sender' && String(r.deleted_by ?? '') === req.user!.id) {
        return false;
      }
      const hiddenFor = JSON.parse(String(r.hidden_for_json ?? '[]')) as string[];
      return !hiddenFor.includes(req.user!.id);
    })
    .map((r) => mapConnectMessageRow(r, String(r.sender_name), req.user!.id));

  res.json({ messages });
});

connectRouter.post(
  '/conversations/:id/messages',
  requireAuth,
  rateLimit('connect_messages', 60, 60_000),
  async (req: AuthedRequest, res) => {
    const access = assertConnectParticipant(req.params.id, req.user!.id);
    if (access === 'not_found') {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    if (access === 'forbidden') {
      res.status(403).json({ error: 'You are not a participant in this conversation.' });
      return;
    }

    const status = String(access.conv.status);
    if (['declined', 'closed', 'blocked'].includes(status)) {
      res.status(400).json({ error: `Cannot send messages while conversation is ${status}.` });
      return;
    }
    if (areUsersBlocked(req.user!.id, access.otherUserId)) {
      res.status(403).json({ error: 'Messaging is disabled because a participant blocked this thread.' });
      return;
    }

    const parsed = sendConnectMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid encrypted message envelope.' });
      return;
    }

    const { messageId, messageKind, envelope, replyToId, attachmentId, locationSessionId } = parsed.data;
    if (!assertActiveDeviceOwnedByUser(envelope.senderDeviceId, req.user!.id)) {
      res.status(403).json({ error: 'Sender device key is revoked or unauthorized.' });
      return;
    }

    if (attachmentId) {
      const att = db
        .prepare('SELECT id FROM connect_attachments WHERE id = ? AND conversation_id = ? AND uploader_id = ?')
        .get(attachmentId, req.params.id, req.user!.id);
      if (!att) {
        res.status(400).json({ error: 'Invalid or unauthorized encrypted attachment reference.' });
        return;
      }
    }

    const msgId = messageId ?? crypto.randomUUID();
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO connect_messages (
        id, conversation_id, sender_id, sender_device_id, message_kind, system_event,
        ciphertext_b64, iv_b64, wrapped_keys_json, sender_sig_b64, seq_num,
        reply_to_id, attachment_id, location_session_id, created_at
      ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      msgId,
      req.params.id,
      req.user!.id,
      envelope.senderDeviceId,
      messageKind,
      envelope.ciphertextB64,
      envelope.ivB64,
      JSON.stringify(envelope.wrappedKeys),
      envelope.senderSigB64,
      envelope.seqNum,
      replyToId ?? null,
      attachmentId ?? null,
      locationSessionId ?? null,
      now
    );

    db.prepare(
      'INSERT INTO connect_receipts (message_id, user_id, delivered_at, read_at) VALUES (?, ?, ?, ?)'
    ).run(msgId, req.user!.id, now, now);

    // If owner replies while pending_owner, automatically transition conversation to active!
    if (access.role === 'owner' && status === 'pending_owner') {
      db.prepare(
        "UPDATE connect_conversations SET status = 'active', owner_accepted_at = COALESCE(owner_accepted_at, ?), updated_at = ? WHERE id = ?"
      ).run(now, now, req.params.id);
    } else {
      db.prepare('UPDATE connect_conversations SET updated_at = ? WHERE id = ?').run(now, req.params.id);
    }

    const row = db
      .prepare(
        `SELECT m.*, p.full_name as sender_name
         FROM connect_messages m
         JOIN profiles p ON p.id = m.sender_id
         WHERE m.id = ?`
      )
      .get(msgId)!;

    const senderMsg = mapConnectMessageRow(row, req.user!.fullName, req.user!.id);
    const recipientMsg = mapConnectMessageRow(row, req.user!.fullName, access.otherUserId);

    const itemRow = db.prepare('SELECT item_name, reference_code FROM items WHERE id = ?').get(String(access.conv.item_id)) as
      | { item_name: string; reference_code: string }
      | undefined;

    await sendRealtimeNotification({
      userId: access.otherUserId,
      title: `New encrypted message · ${itemRow?.item_name ?? 'Recovery Thread'}`,
      message: `You received a new end-to-end encrypted message regarding ${itemRow?.reference_code ?? 'your recovery thread'}.`,
      type: 'new_encrypted_message',
      relatedCaseId: req.params.id,
      deepLink: `/dashboard?tab=messages&connect=${req.params.id}`,
    });

    emitConnectEvent([req.user!.id], { type: 'message:new', conversationId: req.params.id, message: senderMsg });
    emitConnectEvent([access.otherUserId], { type: 'message:new', conversationId: req.params.id, message: recipientMsg });

    res.status(201).json({ message: senderMsg });
  }
);

connectRouter.patch('/conversations/:id/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const msgRow = db
    .prepare('SELECT * FROM connect_messages WHERE id = ? AND conversation_id = ?')
    .get(req.params.messageId, req.params.id) as Record<string, unknown> | undefined;
  if (!msgRow) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  if (String(msgRow.sender_id) !== req.user!.id) {
    res.status(403).json({ error: 'Only the message sender can edit this message.' });
    return;
  }
  if (msgRow.deleted_scope === 'everyone' || String(msgRow.message_kind) === 'system') {
    res.status(400).json({ error: 'This message cannot be edited.' });
    return;
  }

  const parsed = editConnectMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid edit envelope.' });
    return;
  }
  const env = parsed.data.envelope;
  if (!assertActiveDeviceOwnedByUser(env.senderDeviceId, req.user!.id)) {
    res.status(403).json({ error: 'Device key is revoked or unauthorized.' });
    return;
  }

  const now = new Date().toISOString();
  const prevHistory = JSON.parse(String(msgRow.edit_history_json ?? '[]')) as ConnectEditRevisionRecord[];
  const archivedPrevious: ConnectEditRevisionRecord = {
    ciphertextB64: String(msgRow.ciphertext_b64),
    ivB64: String(msgRow.iv_b64),
    wrappedKeys: JSON.parse(String(msgRow.wrapped_keys_json ?? '{}')),
    senderSigB64: String(msgRow.sender_sig_b64),
    senderDeviceId: String(msgRow.sender_device_id),
    seqNum: Number(msgRow.seq_num ?? 0),
    editedAt: String(msgRow.edited_at ?? msgRow.created_at),
  };
  const nextHistory = [...prevHistory, archivedPrevious];

  db.prepare(
    `UPDATE connect_messages
     SET ciphertext_b64 = ?, iv_b64 = ?, wrapped_keys_json = ?, sender_sig_b64 = ?,
         sender_device_id = ?, seq_num = ?, edited_at = ?, edit_history_json = ?
     WHERE id = ?`
  ).run(
    env.ciphertextB64,
    env.ivB64,
    JSON.stringify(env.wrappedKeys),
    env.senderSigB64,
    env.senderDeviceId,
    env.seqNum,
    now,
    JSON.stringify(nextHistory),
    req.params.messageId
  );

  const updatedRow = db
    .prepare(
      `SELECT m.*, p.full_name as sender_name FROM connect_messages m JOIN profiles p ON p.id = m.sender_id WHERE m.id = ?`
    )
    .get(req.params.messageId)!;

  const senderMsg = mapConnectMessageRow(updatedRow, req.user!.fullName, req.user!.id);
  const recipientMsg = mapConnectMessageRow(updatedRow, req.user!.fullName, access.otherUserId);

  emitConnectEvent([req.user!.id], { type: 'message:edit', conversationId: req.params.id, message: senderMsg });
  emitConnectEvent([access.otherUserId], { type: 'message:edit', conversationId: req.params.id, message: recipientMsg });

  res.json({ message: senderMsg });
});

connectRouter.delete('/conversations/:id/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const msgRow = db
    .prepare('SELECT * FROM connect_messages WHERE id = ? AND conversation_id = ?')
    .get(req.params.messageId, req.params.id) as Record<string, unknown> | undefined;
  if (!msgRow) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }

  const parsed = deleteConnectMessageSchema.safeParse(req.body ?? { scope: 'everyone' });
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid deletion scope.' });
    return;
  }

  const now = new Date().toISOString();
  if (parsed.data.scope === 'everyone') {
    if (String(msgRow.sender_id) !== req.user!.id) {
      res.status(403).json({ error: 'Only the original sender can delete a message for everyone.' });
      return;
    }
    db.prepare(
      `UPDATE connect_messages
       SET deleted_scope = 'everyone', deleted_by = ?, deleted_at = ?,
           ciphertext_b64 = '', iv_b64 = '', wrapped_keys_json = '{}', sender_sig_b64 = '',
           edit_history_json = '[]', reactions_json = '[]', attachment_id = NULL
       WHERE id = ?`
    ).run(req.user!.id, now, req.params.messageId);

    const updatedRow = db
      .prepare(
        `SELECT m.*, p.full_name as sender_name FROM connect_messages m JOIN profiles p ON p.id = m.sender_id WHERE m.id = ?`
      )
      .get(req.params.messageId)!;
    const msg = mapConnectMessageRow(updatedRow, req.user!.fullName, req.user!.id);

    emitConnectEvent([req.user!.id, access.otherUserId], {
      type: 'message:delete',
      conversationId: req.params.id,
      messageId: req.params.messageId,
      scope: 'everyone',
      message: msg,
    });
    res.json({ ok: true, scope: 'everyone', message: msg });
    return;
  }

  // Delete for me (current user only)
  const hiddenFor = JSON.parse(String(msgRow.hidden_for_json ?? '[]')) as string[];
  if (!hiddenFor.includes(req.user!.id)) {
    hiddenFor.push(req.user!.id);
  }
  db.prepare('UPDATE connect_messages SET hidden_for_json = ? WHERE id = ?').run(
    JSON.stringify(hiddenFor),
    req.params.messageId
  );

  emitConnectEvent([req.user!.id], {
    type: 'message:delete',
    conversationId: req.params.id,
    messageId: req.params.messageId,
    scope: 'sender',
  });
  res.json({ ok: true, scope: 'sender' });
});

connectRouter.post('/conversations/:id/messages/:messageId/reactions', requireAuth, (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const msgRow = db
    .prepare('SELECT * FROM connect_messages WHERE id = ? AND conversation_id = ?')
    .get(req.params.messageId, req.params.id) as Record<string, unknown> | undefined;
  if (!msgRow || msgRow.deleted_scope === 'everyone') {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }

  const parsed = reactConnectMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid reaction envelope.' });
    return;
  }
  const env = parsed.data.envelope;
  if (!assertActiveDeviceOwnedByUser(env.senderDeviceId, req.user!.id)) {
    res.status(403).json({ error: 'Device key is revoked or unauthorized.' });
    return;
  }

  const existingReactions = JSON.parse(String(msgRow.reactions_json ?? '[]')) as ConnectMessageReactionRecord[];
  const nextReaction: ConnectMessageReactionRecord = {
    id: parsed.data.reactionId,
    userId: req.user!.id,
    deviceId: env.senderDeviceId,
    ciphertextB64: env.ciphertextB64,
    ivB64: env.ivB64,
    wrappedKeys: env.wrappedKeys,
    senderSigB64: env.senderSigB64,
    createdAt: new Date().toISOString(),
  };

  // Keep latest encrypted reaction per user (toggle/replace cleanly without server reading emoji!)
  const filtered = existingReactions.filter((r) => r.userId !== req.user!.id || r.id !== parsed.data.reactionId);
  const updatedReactions = [...filtered.filter((r) => r.userId !== req.user!.id), nextReaction];

  db.prepare('UPDATE connect_messages SET reactions_json = ? WHERE id = ?').run(
    JSON.stringify(updatedReactions),
    req.params.messageId
  );

  emitConnectEvent([req.user!.id, access.otherUserId], {
    type: 'message:reaction',
    conversationId: req.params.id,
    messageId: req.params.messageId,
    reactions: updatedReactions,
  });

  res.json({ reactions: updatedReactions });
});

// --- 4. ENCRYPTED ATTACHMENTS (CIPHERTEXT BLOB STORAGE ONLY) ---

connectRouter.post('/attachments', requireAuth, rateLimit('connect_upload', 20, 60_000), (req: AuthedRequest, res) => {
  const parsed = uploadEncryptedAttachmentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid encrypted attachment payload.' });
    return;
  }

  const access = assertConnectParticipant(parsed.data.conversationId, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const cleanB64 = parsed.data.ciphertextB64.replace(/\s+/g, '');
  const buffer = Buffer.from(cleanB64, 'base64');
  if (buffer.length < 16 || buffer.length > MAX_ENCRYPTED_ATTACHMENT_BYTES) {
    res.status(400).json({ error: 'Encrypted attachment must be between 16 bytes and 15 MB.' });
    return;
  }

  const attachmentId = crypto.randomUUID();
  const storageName = `${attachmentId}.enc`;
  const targetPath = path.resolve(CONNECT_UPLOADS_DIR, storageName);
  if (!targetPath.startsWith(CONNECT_UPLOADS_DIR + path.sep)) {
    res.status(400).json({ error: 'Invalid upload destination.' });
    return;
  }

  fs.writeFileSync(targetPath, buffer);
  const sha = crypto.createHash('sha256').update(buffer).digest('hex');
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO connect_attachments (id, conversation_id, uploader_id, storage_name, ciphertext_bytes, ciphertext_sha256, media_class, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    attachmentId,
    parsed.data.conversationId,
    req.user!.id,
    storageName,
    buffer.length,
    sha,
    parsed.data.mediaClass,
    now
  );

  res.status(201).json({
    attachmentId,
    ciphertextBytes: buffer.length,
    ciphertextSha256: sha,
    mediaClass: parsed.data.mediaClass,
  });
});

connectRouter.get('/attachments/:attachmentId', requireAuth, (req: AuthedRequest, res) => {
  const row = db
    .prepare('SELECT * FROM connect_attachments WHERE id = ?')
    .get(req.params.attachmentId) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Encrypted attachment not found.' });
    return;
  }

  const access = assertConnectParticipant(String(row.conversation_id), req.user!.id);
  if (access === 'forbidden' || access === 'not_found') {
    res.status(403).json({ error: 'Access denied to this encrypted attachment.' });
    return;
  }

  const clean = path.basename(String(row.storage_name));
  const resolved = path.resolve(CONNECT_UPLOADS_DIR, clean);
  if (!resolved.startsWith(CONNECT_UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Encrypted blob not found on disk.' });
    return;
  }

  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Cache-Control', 'private, no-store');
  res.sendFile(resolved);
});

// --- 5. E2EE LOCATION SHARING (SNAPSHOT & TIMED LIVE SESSIONS) ---

function mapLocationRow(row: Record<string, unknown>): ConnectLocationSessionRecord {
  const senderRow = db
    .prepare('SELECT full_name FROM profiles WHERE id = ?')
    .get(String(row.sender_id)) as { full_name?: string } | undefined;
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    senderId: String(row.sender_id),
    senderName: senderRow?.full_name ?? 'Participant',
    mode: row.mode as 'snapshot' | 'live',
    durationMinutes: Number(row.duration_minutes ?? 0),
    status: row.status as 'active' | 'stopped' | 'expired',
    latestEnvelope: JSON.parse(String(row.latest_envelope_json)) as E2eeEncryptedEnvelope,
    startedAt: String(row.started_at),
    expiresAt: row.expires_at ? String(row.expires_at) : null,
    stoppedAt: row.stopped_at ? String(row.stopped_at) : null,
    updatedAt: String(row.updated_at),
  };
}

connectRouter.get('/conversations/:id/location', requireAuth, (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  expireStaleLocationSessions(req.params.id);
  const rows = db
    .prepare('SELECT * FROM connect_location_sessions WHERE conversation_id = ? ORDER BY updated_at DESC LIMIT 20')
    .all(req.params.id);
  res.json({ sessions: rows.map(mapLocationRow) });
});

connectRouter.post('/conversations/:id/location', requireAuth, async (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const parsed = startLocationShareSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid encrypted location payload.' });
    return;
  }
  if (!assertActiveDeviceOwnedByUser(parsed.data.envelope.senderDeviceId, req.user!.id)) {
    res.status(403).json({ error: 'Device key is revoked or unauthorized.' });
    return;
  }

  const { mode, durationMinutes, envelope } = parsed.data;
  if (mode === 'live' && ![15, 60, 480].includes(durationMinutes)) {
    res.status(400).json({ error: 'Live location duration must be 15 minutes, 1 hour, or 8 hours.' });
    return;
  }

  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const expiresAt = mode === 'live' ? new Date(nowMs + durationMinutes * 60_000).toISOString() : null;
  const sessionId = crypto.randomUUID();

  // Stop any prior active live session by this sender in this conversation
  if (mode === 'live') {
    db.prepare(
      "UPDATE connect_location_sessions SET status = 'stopped', stopped_at = ?, updated_at = ? WHERE conversation_id = ? AND sender_id = ? AND mode = 'live' AND status = 'active'"
    ).run(now, now, req.params.id, req.user!.id);
  }

  db.prepare(
    `INSERT INTO connect_location_sessions (
      id, conversation_id, sender_id, mode, duration_minutes, status, latest_envelope_json, started_at, expires_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    sessionId,
    req.params.id,
    req.user!.id,
    mode,
    mode === 'live' ? durationMinutes : 0,
    mode === 'live' ? 'active' : 'stopped',
    JSON.stringify(envelope),
    now,
    expiresAt,
    now
  );

  // Also insert an encrypted location message card in the timeline
  const msgId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO connect_messages (
      id, conversation_id, sender_id, sender_device_id, message_kind, system_event,
      ciphertext_b64, iv_b64, wrapped_keys_json, sender_sig_b64, seq_num, location_session_id, created_at
    ) VALUES (?, ?, ?, ?, 'location', NULL, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    msgId,
    req.params.id,
    req.user!.id,
    envelope.senderDeviceId,
    envelope.ciphertextB64,
    envelope.ivB64,
    JSON.stringify(envelope.wrappedKeys),
    envelope.senderSigB64,
    envelope.seqNum,
    sessionId,
    now
  );

  db.prepare('INSERT INTO connect_receipts (message_id, user_id, delivered_at, read_at) VALUES (?, ?, ?, ?)').run(
    msgId,
    req.user!.id,
    now,
    now
  );

  db.prepare('UPDATE connect_conversations SET updated_at = ? WHERE id = ?').run(now, req.params.id);

  const session = mapLocationRow(db.prepare('SELECT * FROM connect_location_sessions WHERE id = ?').get(sessionId)!);
  const msgRow = db
    .prepare(
      `SELECT m.*, p.full_name as sender_name FROM connect_messages m JOIN profiles p ON p.id = m.sender_id WHERE m.id = ?`
    )
    .get(msgId)!;

  await sendRealtimeNotification({
    userId: access.otherUserId,
    title: mode === 'live' ? 'Live location shared in recovery chat' : 'Location shared in recovery chat',
    message: `${req.user!.fullName} shared an encrypted ${mode === 'live' ? `${durationMinutes}-minute live` : 'current'} location inside FINDIGO CONNECT.`,
    type: 'location_share_invite',
    relatedCaseId: req.params.id,
    deepLink: `/dashboard?tab=messages&connect=${req.params.id}`,
  });

  emitConnectEvent([req.user!.id], {
    type: 'message:new',
    conversationId: req.params.id,
    message: mapConnectMessageRow(msgRow, req.user!.fullName, req.user!.id),
  });
  emitConnectEvent([access.otherUserId], {
    type: 'message:new',
    conversationId: req.params.id,
    message: mapConnectMessageRow(msgRow, req.user!.fullName, access.otherUserId),
  });
  emitConnectEvent([req.user!.id, access.otherUserId], {
    type: 'location:update',
    conversationId: req.params.id,
    session,
  });

  res.status(201).json({ session });
});

connectRouter.patch('/conversations/:id/location/:sessionId', requireAuth, (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  expireStaleLocationSessions(req.params.id);
  const row = db
    .prepare('SELECT * FROM connect_location_sessions WHERE id = ? AND conversation_id = ?')
    .get(req.params.sessionId, req.params.id) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Location session not found.' });
    return;
  }
  if (String(row.sender_id) !== req.user!.id) {
    res.status(403).json({ error: 'Only the sender can update live location coordinates.' });
    return;
  }
  if (String(row.status) !== 'active') {
    res.status(400).json({ error: 'This live location session has already ended or expired.' });
    return;
  }

  const parsed = updateLocationShareSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid encrypted update.' });
    return;
  }
  if (!assertActiveDeviceOwnedByUser(parsed.data.envelope.senderDeviceId, req.user!.id)) {
    res.status(403).json({ error: 'Device key is revoked or unauthorized.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE connect_location_sessions SET latest_envelope_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(parsed.data.envelope),
    now,
    req.params.sessionId
  );

  const session = mapLocationRow(db.prepare('SELECT * FROM connect_location_sessions WHERE id = ?').get(req.params.sessionId)!);
  emitConnectEvent([req.user!.id, access.otherUserId], {
    type: 'location:update',
    conversationId: req.params.id,
    session,
  });
  res.json({ session });
});

connectRouter.post('/conversations/:id/location/:sessionId/stop', requireAuth, (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const row = db
    .prepare('SELECT * FROM connect_location_sessions WHERE id = ? AND conversation_id = ?')
    .get(req.params.sessionId, req.params.id) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'Location session not found.' });
    return;
  }
  if (String(row.sender_id) !== req.user!.id) {
    res.status(403).json({ error: 'Only the sender can stop live location sharing.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    "UPDATE connect_location_sessions SET status = 'stopped', stopped_at = ?, updated_at = ? WHERE id = ?"
  ).run(now, now, req.params.sessionId);

  const session = mapLocationRow(db.prepare('SELECT * FROM connect_location_sessions WHERE id = ?').get(req.params.sessionId)!);
  emitConnectEvent([req.user!.id, access.otherUserId], {
    type: 'location:stopped',
    conversationId: req.params.id,
    session,
  });
  res.json({ session });
});

// --- 6. IN-CHAT OWNERSHIP VERIFICATION ---

function mapVerificationRow(row: Record<string, unknown>): ConnectVerificationRecord {
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    createdBy: String(row.created_by),
    status: row.status as ConnectVerificationRecord['status'],
    questionEnvelope: JSON.parse(String(row.question_envelope_json)) as E2eeEncryptedEnvelope,
    evidenceEnvelope: row.evidence_envelope_json
      ? (JSON.parse(String(row.evidence_envelope_json)) as E2eeEncryptedEnvelope)
      : null,
    decisionEnvelope: row.decision_envelope_json
      ? (JSON.parse(String(row.decision_envelope_json)) as E2eeEncryptedEnvelope)
      : null,
    decidedBy: row.decided_by ? String(row.decided_by) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

connectRouter.get('/conversations/:id/verifications', requireAuth, (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const rows = db
    .prepare('SELECT * FROM connect_verifications WHERE conversation_id = ? ORDER BY created_at DESC')
    .all(req.params.id);
  res.json({ verifications: rows.map(mapVerificationRow) });
});

connectRouter.post('/conversations/:id/verifications/ask', requireAuth, async (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden' || access.role !== 'owner') {
    res.status(403).json({ error: 'Only the lost item owner can issue private verification questions.' });
    return;
  }
  const parsed = connectVerificationAskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid verification question envelope.' });
    return;
  }
  if (!assertActiveDeviceOwnedByUser(parsed.data.envelope.senderDeviceId, req.user!.id)) {
    res.status(403).json({ error: 'Device key is revoked or unauthorized.' });
    return;
  }

  const verId = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO connect_verifications (id, conversation_id, created_by, status, question_envelope_json, created_at, updated_at)
     VALUES (?, ?, ?, 'question_asked', ?, ?, ?)`
  ).run(verId, req.params.id, req.user!.id, JSON.stringify(parsed.data.envelope), now, now);

  db.prepare(
    "UPDATE connect_conversations SET verification_status = 'question_asked', status = CASE WHEN status = 'pending_owner' THEN 'active' ELSE status END, owner_accepted_at = COALESCE(owner_accepted_at, ?), updated_at = ? WHERE id = ?"
  ).run(now, now, req.params.id);

  // Add encrypted message marker to timeline
  const msgId = crypto.randomUUID();
  const env = parsed.data.envelope;
  db.prepare(
    `INSERT INTO connect_messages (
      id, conversation_id, sender_id, sender_device_id, message_kind, system_event,
      ciphertext_b64, iv_b64, wrapped_keys_json, sender_sig_b64, seq_num, created_at
    ) VALUES (?, ?, ?, ?, 'verification', NULL, ?, ?, ?, ?, ?, ?)`
  ).run(
    msgId,
    req.params.id,
    req.user!.id,
    env.senderDeviceId,
    env.ciphertextB64,
    env.ivB64,
    JSON.stringify(env.wrappedKeys),
    env.senderSigB64,
    env.seqNum,
    now
  );

  const verification = mapVerificationRow(db.prepare('SELECT * FROM connect_verifications WHERE id = ?').get(verId)!);
  const msgRow = db
    .prepare(
      `SELECT m.*, p.full_name as sender_name FROM connect_messages m JOIN profiles p ON p.id = m.sender_id WHERE m.id = ?`
    )
    .get(msgId)!;

  await sendRealtimeNotification({
    userId: access.otherUserId,
    title: 'Ownership verification question received',
    message: 'The item owner sent a private verification question in FINDIGO CONNECT.',
    type: 'verification_requested',
    relatedCaseId: req.params.id,
    deepLink: `/dashboard?tab=messages&connect=${req.params.id}`,
  });

  emitConnectEvent([req.user!.id], {
    type: 'message:new',
    conversationId: req.params.id,
    message: mapConnectMessageRow(msgRow, req.user!.fullName, req.user!.id),
  });
  emitConnectEvent([access.otherUserId], {
    type: 'message:new',
    conversationId: req.params.id,
    message: mapConnectMessageRow(msgRow, req.user!.fullName, access.otherUserId),
  });
  emitConnectEvent([req.user!.id, access.otherUserId], {
    type: 'verification:update',
    conversationId: req.params.id,
    verification,
    conversationStatus: 'question_asked',
  });

  res.status(201).json({ verification });
});

connectRouter.post('/conversations/:id/verifications/evidence', requireAuth, async (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden' || access.role !== 'finder') {
    res.status(403).json({ error: 'Only the finder can submit verification evidence.' });
    return;
  }
  const parsed = connectVerificationEvidenceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid evidence envelope.' });
    return;
  }
  if (!assertActiveDeviceOwnedByUser(parsed.data.envelope.senderDeviceId, req.user!.id)) {
    res.status(403).json({ error: 'Device key is revoked or unauthorized.' });
    return;
  }

  const verRow = db
    .prepare('SELECT * FROM connect_verifications WHERE id = ? AND conversation_id = ?')
    .get(parsed.data.verificationId, req.params.id);
  if (!verRow) {
    res.status(404).json({ error: 'Verification request not found.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    "UPDATE connect_verifications SET status = 'evidence_submitted', evidence_envelope_json = ?, updated_at = ? WHERE id = ?"
  ).run(JSON.stringify(parsed.data.envelope), now, parsed.data.verificationId);

  db.prepare(
    "UPDATE connect_conversations SET verification_status = 'evidence_submitted', updated_at = ? WHERE id = ?"
  ).run(now, req.params.id);

  const env = parsed.data.envelope;
  const msgId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO connect_messages (
      id, conversation_id, sender_id, sender_device_id, message_kind, system_event,
      ciphertext_b64, iv_b64, wrapped_keys_json, sender_sig_b64, seq_num, created_at
    ) VALUES (?, ?, ?, ?, 'verification', NULL, ?, ?, ?, ?, ?, ?)`
  ).run(
    msgId,
    req.params.id,
    req.user!.id,
    env.senderDeviceId,
    env.ciphertextB64,
    env.ivB64,
    JSON.stringify(env.wrappedKeys),
    env.senderSigB64,
    env.seqNum,
    now
  );

  const verification = mapVerificationRow(
    db.prepare('SELECT * FROM connect_verifications WHERE id = ?').get(parsed.data.verificationId)!
  );
  const msgRow = db
    .prepare(
      `SELECT m.*, p.full_name as sender_name FROM connect_messages m JOIN profiles p ON p.id = m.sender_id WHERE m.id = ?`
    )
    .get(msgId)!;

  await sendRealtimeNotification({
    userId: access.otherUserId,
    title: 'Verification evidence submitted',
    message: 'The finder submitted private encrypted verification evidence. Review inside FINDIGO CONNECT.',
    type: 'verification_response_received',
    relatedCaseId: req.params.id,
    deepLink: `/dashboard?tab=messages&connect=${req.params.id}`,
  });

  emitConnectEvent([req.user!.id], {
    type: 'message:new',
    conversationId: req.params.id,
    message: mapConnectMessageRow(msgRow, req.user!.fullName, req.user!.id),
  });
  emitConnectEvent([access.otherUserId], {
    type: 'message:new',
    conversationId: req.params.id,
    message: mapConnectMessageRow(msgRow, req.user!.fullName, access.otherUserId),
  });
  emitConnectEvent([req.user!.id, access.otherUserId], {
    type: 'verification:update',
    conversationId: req.params.id,
    verification,
    conversationStatus: 'evidence_submitted',
  });

  res.json({ verification });
});

connectRouter.post('/conversations/:id/verifications/decide', requireAuth, async (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden' || access.role !== 'owner') {
    res.status(403).json({ error: 'Only the human owner can confirm or reject ownership verification.' });
    return;
  }
  const parsed = connectVerificationDecisionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid verification decision.' });
    return;
  }
  if (!assertActiveDeviceOwnedByUser(parsed.data.envelope.senderDeviceId, req.user!.id)) {
    res.status(403).json({ error: 'Device key is revoked or unauthorized.' });
    return;
  }

  const verRow = db
    .prepare('SELECT * FROM connect_verifications WHERE id = ? AND conversation_id = ?')
    .get(parsed.data.verificationId, req.params.id);
  if (!verRow) {
    res.status(404).json({ error: 'Verification item not found.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE connect_verifications
     SET status = ?, decision_envelope_json = ?, decided_by = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    parsed.data.decision,
    JSON.stringify(parsed.data.envelope),
    req.user!.id,
    now,
    parsed.data.verificationId
  );

  db.prepare(
    'UPDATE connect_conversations SET verification_status = ?, updated_at = ? WHERE id = ?'
  ).run(parsed.data.decision, now, req.params.id);

  const env = parsed.data.envelope;
  const msgId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO connect_messages (
      id, conversation_id, sender_id, sender_device_id, message_kind, system_event,
      ciphertext_b64, iv_b64, wrapped_keys_json, sender_sig_b64, seq_num, created_at
    ) VALUES (?, ?, ?, ?, 'verification', NULL, ?, ?, ?, ?, ?, ?)`
  ).run(
    msgId,
    req.params.id,
    req.user!.id,
    env.senderDeviceId,
    env.ciphertextB64,
    env.ivB64,
    JSON.stringify(env.wrappedKeys),
    env.senderSigB64,
    env.seqNum,
    now
  );

  const verification = mapVerificationRow(
    db.prepare('SELECT * FROM connect_verifications WHERE id = ?').get(parsed.data.verificationId)!
  );
  const msgRow = db
    .prepare(
      `SELECT m.*, p.full_name as sender_name FROM connect_messages m JOIN profiles p ON p.id = m.sender_id WHERE m.id = ?`
    )
    .get(msgId)!;

  await sendRealtimeNotification({
    userId: access.otherUserId,
    title:
      parsed.data.decision === 'confirmed'
        ? 'Ownership match confirmed by owner'
        : 'Ownership verification rejected',
    message:
      parsed.data.decision === 'confirmed'
        ? 'The owner confirmed your match in FINDIGO CONNECT. You may now coordinate a safe public handover.'
        : 'The owner indicated the verification details did not match.',
    type: 'verification_decision',
    relatedCaseId: req.params.id,
    deepLink: `/dashboard?tab=messages&connect=${req.params.id}`,
  });

  emitConnectEvent([req.user!.id], {
    type: 'message:new',
    conversationId: req.params.id,
    message: mapConnectMessageRow(msgRow, req.user!.fullName, req.user!.id),
  });
  emitConnectEvent([access.otherUserId], {
    type: 'message:new',
    conversationId: req.params.id,
    message: mapConnectMessageRow(msgRow, req.user!.fullName, access.otherUserId),
  });
  emitConnectEvent([req.user!.id, access.otherUserId], {
    type: 'verification:update',
    conversationId: req.params.id,
    verification,
    conversationStatus: parsed.data.decision,
  });

  res.json({ verification });
});

// --- 7. SAFE HANDOVER & OWNER-ONLY RECOVERY COMPLETION ---

function mapHandoverRow(row: Record<string, unknown>): ConnectHandoverRecord {
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    proposedBy: String(row.proposed_by),
    status: row.status as ConnectHandoverRecord['status'],
    proposalEnvelope: JSON.parse(String(row.proposal_envelope_json)) as E2eeEncryptedEnvelope,
    handedOverAt: row.handed_over_at ? String(row.handed_over_at) : null,
    ownerConfirmedAt: row.owner_confirmed_at ? String(row.owner_confirmed_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

connectRouter.get('/conversations/:id/handovers', requireAuth, (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const rows = db
    .prepare('SELECT * FROM connect_handovers WHERE conversation_id = ? ORDER BY created_at DESC')
    .all(req.params.id);
  res.json({ handovers: rows.map(mapHandoverRow) });
});

connectRouter.post('/conversations/:id/handovers/propose', requireAuth, async (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const parsed = connectHandoverProposeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid handover proposal envelope.' });
    return;
  }
  if (!assertActiveDeviceOwnedByUser(parsed.data.envelope.senderDeviceId, req.user!.id)) {
    res.status(403).json({ error: 'Device key is revoked or unauthorized.' });
    return;
  }

  const handoverId = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO connect_handovers (id, conversation_id, proposed_by, status, proposal_envelope_json, created_at, updated_at)
     VALUES (?, ?, ?, 'proposed', ?, ?, ?)`
  ).run(handoverId, req.params.id, req.user!.id, JSON.stringify(parsed.data.envelope), now, now);

  db.prepare(
    "UPDATE connect_conversations SET recovery_status = 'handover_proposed', updated_at = ? WHERE id = ?"
  ).run(now, req.params.id);

  const env = parsed.data.envelope;
  const msgId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO connect_messages (
      id, conversation_id, sender_id, sender_device_id, message_kind, system_event,
      ciphertext_b64, iv_b64, wrapped_keys_json, sender_sig_b64, seq_num, created_at
    ) VALUES (?, ?, ?, ?, 'handover', NULL, ?, ?, ?, ?, ?, ?)`
  ).run(
    msgId,
    req.params.id,
    req.user!.id,
    env.senderDeviceId,
    env.ciphertextB64,
    env.ivB64,
    JSON.stringify(env.wrappedKeys),
    env.senderSigB64,
    env.seqNum,
    now
  );

  const handover = mapHandoverRow(db.prepare('SELECT * FROM connect_handovers WHERE id = ?').get(handoverId)!);
  const msgRow = db
    .prepare(
      `SELECT m.*, p.full_name as sender_name FROM connect_messages m JOIN profiles p ON p.id = m.sender_id WHERE m.id = ?`
    )
    .get(msgId)!;

  await sendRealtimeNotification({
    userId: access.otherUserId,
    title: 'Safe handover meetup proposed',
    message: 'A public handover location and time proposal was sent in FINDIGO CONNECT.',
    type: 'handover_proposal',
    relatedCaseId: req.params.id,
    deepLink: `/dashboard?tab=messages&connect=${req.params.id}`,
  });

  emitConnectEvent([req.user!.id], {
    type: 'message:new',
    conversationId: req.params.id,
    message: mapConnectMessageRow(msgRow, req.user!.fullName, req.user!.id),
  });
  emitConnectEvent([access.otherUserId], {
    type: 'message:new',
    conversationId: req.params.id,
    message: mapConnectMessageRow(msgRow, req.user!.fullName, access.otherUserId),
  });
  emitConnectEvent([req.user!.id, access.otherUserId], {
    type: 'handover:update',
    conversationId: req.params.id,
    handover,
    recoveryStatus: 'handover_proposed',
  });

  res.status(201).json({ handover });
});

connectRouter.post('/conversations/:id/handovers/:handoverId/action', requireAuth, async (req: AuthedRequest, res) => {
  const access = assertConnectParticipant(req.params.id, req.user!.id);
  if (access === 'not_found') {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (access === 'forbidden') {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const handoverRow = db
    .prepare('SELECT * FROM connect_handovers WHERE id = ? AND conversation_id = ?')
    .get(req.params.handoverId, req.params.id) as Record<string, unknown> | undefined;
  if (!handoverRow) {
    res.status(404).json({ error: 'Handover proposal not found.' });
    return;
  }

  const parsed = connectHandoverActionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid handover action.' });
    return;
  }

  const action = parsed.data.action;
  const now = new Date().toISOString();

  if (action === 'accept' || action === 'decline') {
    if (String(handoverRow.proposed_by) === req.user!.id) {
      res.status(400).json({ error: 'Wait for the other participant to accept or decline this proposal.' });
      return;
    }
    const nextHandoverStatus = action === 'accept' ? 'accepted' : 'declined';
    const nextRecoveryStatus = action === 'accept' ? 'handover_accepted' : 'coordinating';
    db.prepare('UPDATE connect_handovers SET status = ?, updated_at = ? WHERE id = ?').run(
      nextHandoverStatus,
      now,
      req.params.handoverId
    );
    db.prepare('UPDATE connect_conversations SET recovery_status = ?, updated_at = ? WHERE id = ?').run(
      nextRecoveryStatus,
      now,
      req.params.id
    );
  } else if (action === 'mark_handed_over') {
    db.prepare(
      "UPDATE connect_handovers SET status = 'handed_over', handed_over_at = COALESCE(handed_over_at, ?), updated_at = ? WHERE id = ?"
    ).run(now, now, req.params.handoverId);
    db.prepare(
      "UPDATE connect_conversations SET recovery_status = 'handed_over', updated_at = ? WHERE id = ?"
    ).run(now, req.params.id);
  } else if (action === 'owner_confirm_receipt') {
    // STRICT OWNER-ONLY RULE: Only the original lost item owner can mark recovery completed
    if (access.role !== 'owner') {
      recordAuditLog(
        req.user!.id,
        'UNAUTHORIZED_CONNECT_RECOVERY_CONFIRM',
        'connect_conversation',
        req.params.id
      );
      res.status(403).json({
        error: 'Only the original lost item owner can confirm item receipt and mark the lost report recovered.',
      });
      return;
    }

    db.prepare(
      "UPDATE connect_handovers SET status = 'completed', owner_confirmed_at = ?, updated_at = ? WHERE id = ?"
    ).run(now, now, req.params.handoverId);

    db.prepare(
      "UPDATE connect_conversations SET status = 'recovered', recovery_status = 'owner_confirmed', closed_at = COALESCE(closed_at, ?), updated_at = ? WHERE id = ?"
    ).run(now, now, req.params.id);

    db.prepare(
      "UPDATE connect_location_sessions SET status = 'stopped', stopped_at = COALESCE(stopped_at, ?), updated_at = ? WHERE conversation_id = ? AND status = 'active'"
    ).run(now, now, req.params.id);

    // Update the lost item report strictly for owner
    const itemId = String(access.conv.item_id);
    const ownerId = String(access.conv.owner_id);
    const itemRow = db.prepare('SELECT * FROM items WHERE id = ? AND owner_id = ?').get(itemId, ownerId);
    if (itemRow) {
      const item = mapItemRow(itemRow);
      if (!['FOUND', 'recovered', 'OWNER_ARCHIVE'].includes(item.status)) {
        db.prepare(
          `UPDATE items
           SET status = 'FOUND', public_visible = 0, search_index_text = '', found_at = ?, updated_at = ?
           WHERE id = ? AND owner_id = ?`
        ).run(now, now, itemId, ownerId);
        db.prepare(
          "UPDATE matches SET status = 'recovered', updated_at = ? WHERE (lost_item_id = ? OR found_item_id = ?) AND status IN ('pending', 'verifying', 'verified')"
        ).run(now, itemId, itemId);
        db.prepare(
          'INSERT INTO recovery_activities (id, item_id, user_id, action, note, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(
          crypto.randomUUID(),
          itemId,
          ownerId,
          'MARKED_FOUND',
          `Owner confirmed safe handover via FINDIGO CONNECT (${item.referenceCode}).`,
          now
        );
        invalidatePublicQueryCache();
      }
    }

    db.prepare(
      `INSERT INTO connect_messages (
        id, conversation_id, sender_id, sender_device_id, message_kind, system_event,
        ciphertext_b64, iv_b64, wrapped_keys_json, sender_sig_b64, seq_num, created_at
      ) VALUES (?, ?, ?, 'system', 'system', 'recovery_confirmed', '', '', '{}', '', 0, ?)`
    ).run(crypto.randomUUID(), req.params.id, ownerId, now);

    recordAuditLog(ownerId, 'CONNECT_RECOVERY_COMPLETED', 'connect_conversation', req.params.id);

    await sendRealtimeNotification({
      userId: String(access.conv.finder_id),
      title: 'Recovery completed — Thank you!',
      message: 'The item owner confirmed receipt and closed this recovery thread. Thank you for returning their lost item!',
      type: 'recovery_completed',
      relatedCaseId: req.params.id,
      deepLink: `/dashboard?tab=messages&connect=${req.params.id}`,
    });
  }

  const handover = mapHandoverRow(
    db.prepare('SELECT * FROM connect_handovers WHERE id = ?').get(req.params.handoverId)!
  );
  const updatedConv = getConversationRow(req.params.id)!;

  emitConnectEvent([req.user!.id, access.otherUserId], {
    type: 'handover:update',
    conversationId: req.params.id,
    handover,
    recoveryStatus: String(updatedConv.recovery_status),
  });
  emitConnectEvent([String(updatedConv.finder_id)], {
    type: 'conversation:update',
    conversation: buildConversationView(updatedConv, String(updatedConv.finder_id)),
  });
  emitConnectEvent([String(updatedConv.owner_id)], {
    type: 'conversation:update',
    conversation: buildConversationView(updatedConv, String(updatedConv.owner_id)),
  });

  res.json({
    handover,
    conversation: buildConversationView(updatedConv, req.user!.id),
  });
});
