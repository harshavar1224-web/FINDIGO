import assert from 'node:assert/strict';
import http from 'node:http';
import test, { after, before } from 'node:test';
import express from 'express';
import WebSocket from 'ws';
import { db } from './db.ts';
import { apiRouter } from './routes.ts';
import { attachConnectWebSocketServer } from './ws.ts';
import { expireStaleLocationSessions } from './connectRoutes.ts';
import {
  computeSafetyNumber,
  decryptAttachmentBytes,
  decryptEnvelopeWithDevice,
  encryptAttachmentBytes,
  encryptEnvelopeForDevices,
  generateLocalDeviceIdentity,
  rotateLocalDevicePrekeys,
  type LocalDeviceIdentity,
} from '../lib/crypto/e2ee.ts';
import type { DecryptedConnectPayload, UserDevicePublic } from '../types/reclaim.ts';
import { isWithinIndia } from '../types/reclaim.ts';

let server: http.Server;
let baseUrl = '';
let wsBaseUrl = '';
const createdUserIds: string[] = [];
const createdItemIds: string[] = [];
const createdConversationIds: string[] = [];

function extractSessionCookie(res: Response): string {
  const anyHeaders = res.headers as unknown as { getSetCookie?: () => string[] };
  const cookies =
    typeof anyHeaders.getSetCookie === 'function'
      ? anyHeaders.getSetCookie()
      : res.headers.get('set-cookie')
        ? [res.headers.get('set-cookie')!]
        : [];
  const match = cookies.find((c) => c.startsWith('reclaim_session='));
  assert.ok(match, 'Expected reclaim_session Set-Cookie header');
  return match.split(';')[0];
}

async function registerUser(fullName: string, email: string) {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName,
      email,
      password: 'Password123!',
    }),
  });
  assert.equal(res.status, 201);
  const body = (await res.json()) as { user: { id: string; email: string; fullName: string } };
  createdUserIds.push(body.user.id);
  const cookie = extractSessionCookie(res);
  return { user: body.user, cookie };
}

function toPublicRegistrationPayload(local: LocalDeviceIdentity) {
  return {
    deviceId: local.deviceId,
    deviceLabel: local.deviceLabel,
    identityDhPub: local.identityDhPub,
    identitySigPub: local.identitySigPub,
    signedPrekeyPub: local.signedPrekeyPub,
    signedPrekeySig: local.signedPrekeySig,
    signedPrekeyId: local.signedPrekeyId,
    oneTimePrekeys: local.oneTimePrekeys.map((o) => ({ id: o.id, pubKey: o.pubKey })),
    fingerprint: local.fingerprint,
  };
}

function toPublicDevice(userId: string, local: LocalDeviceIdentity): UserDevicePublic {
  return {
    id: local.deviceId,
    userId,
    deviceLabel: local.deviceLabel,
    identityDhPub: local.identityDhPub,
    identitySigPub: local.identitySigPub,
    signedPrekeyPub: local.signedPrekeyPub,
    signedPrekeySig: local.signedPrekeySig,
    signedPrekeyId: local.signedPrekeyId,
    oneTimePrekeyCount: local.oneTimePrekeys.length,
    fingerprint: local.fingerprint,
    revokedAt: null,
    createdAt: local.createdAt,
    lastSeenAt: local.createdAt,
  };
}

before(async () => {
  const app = express();
  app.use(express.json({ limit: '25mb' }));
  app.use('/api', apiRouter);

  server = http.createServer(app);
  attachConnectWebSocketServer(server);

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      baseUrl = `http://127.0.0.1:${addr.port}`;
      wsBaseUrl = `ws://127.0.0.1:${addr.port}/ws/connect`;
      resolve();
    });
  });
});

after(async () => {
  for (const convId of createdConversationIds) {
    db.prepare('DELETE FROM connect_conversations WHERE id = ?').run(convId);
  }
  for (const itemId of createdItemIds) {
    db.prepare('DELETE FROM items WHERE id = ?').run(itemId);
  }
  for (const uid of createdUserIds) {
    db.prepare('DELETE FROM connect_blocks WHERE blocker_id = ? OR blocked_id = ?').run(uid, uid);
    db.prepare('DELETE FROM notifications WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM profiles WHERE id = ?').run(uid);
  }
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
});

test('E2EE crypto primitives: X25519/Ed25519/AES-GCM round-trip, tamper rejection, safety numbers, prekey rotation, and attachments', async () => {
  const ownerId = 'owner-unit-1';
  const finderId = 'finder-unit-1';
  const ownerLocal = generateLocalDeviceIdentity(ownerId, 'Owner Laptop');
  const finderLocal = generateLocalDeviceIdentity(finderId, 'Finder Phone');

  const ownerPub = toPublicDevice(ownerId, ownerLocal);
  const finderPub = toPublicDevice(finderId, finderLocal);

  // Safety number is symmetric and 60 digits
  const snOwner = computeSafetyNumber(ownerId, [ownerPub], finderId, [finderPub]);
  const snFinder = computeSafetyNumber(finderId, [finderPub], ownerId, [ownerPub]);
  assert.equal(snOwner, snFinder);
  assert.match(snOwner.replace(/\s+/g, ''), /^\d{60}$/);

  const convId = 'conv-unit-test';
  const secretText = 'Meet near Indiranagar Metro Gate 2 at 5 PM';
  const payload: DecryptedConnectPayload = {
    v: 1,
    type: 'text',
    text: secretText,
  };

  const envelope = await encryptEnvelopeForDevices({
    conversationId: convId,
    contextId: 'message',
    senderDevice: ownerLocal,
    seqNum: 1,
    recipientDevices: [ownerPub, finderPub],
    payload,
  });

  // Server payload must not expose plaintext anywhere
  const serializedEnvelope = JSON.stringify(envelope);
  assert.equal(serializedEnvelope.includes('Indiranagar'), false);
  assert.equal(serializedEnvelope.includes(secretText), false);

  // Both participants decrypt cleanly and verify Ed25519 sender signature
  const decFinder = await decryptEnvelopeWithDevice<DecryptedConnectPayload>({
    conversationId: convId,
    contextId: 'message',
    envelope,
    localDevice: finderLocal,
    senderDevice: ownerPub,
  });
  assert.equal(decFinder.payload.text, secretText);
  assert.equal(decFinder.signatureVerified, true);

  const decOwner = await decryptEnvelopeWithDevice<DecryptedConnectPayload>({
    conversationId: convId,
    contextId: 'message',
    envelope,
    localDevice: ownerLocal,
    senderDevice: ownerPub,
  });
  assert.equal(decOwner.payload.text, secretText);
  assert.equal(decOwner.signatureVerified, true);

  // Tampered ciphertext rejected
  const tamperedEnvelope = {
    ...envelope,
    ciphertextB64:
      envelope.ciphertextB64.slice(0, -4) + (envelope.ciphertextB64.endsWith('AAAA') ? 'BBBB' : 'AAAA'),
  };
  await assert.rejects(() =>
    decryptEnvelopeWithDevice({
      conversationId: convId,
      contextId: 'message',
      envelope: tamperedEnvelope,
      localDevice: finderLocal,
      senderDevice: ownerPub,
    })
  );

  // Forged signature rejected
  const forgedSigEnvelope = {
    ...envelope,
    senderSigB64: Buffer.from(new Uint8Array(64).fill(9)).toString('base64'),
  };
  await assert.rejects(() =>
    decryptEnvelopeWithDevice({
      conversationId: convId,
      contextId: 'message',
      envelope: forgedSigEnvelope,
      localDevice: finderLocal,
      senderDevice: ownerPub,
    })
  );

  // Prekey rotation retains previousSignedPrekeys so historical messages still decrypt
  const rotatedFinder = rotateLocalDevicePrekeys(finderLocal);
  assert.ok(rotatedFinder.signedPrekeyId > finderLocal.signedPrekeyId);
  const historicalDecrypt = await decryptEnvelopeWithDevice<DecryptedConnectPayload>({
    conversationId: convId,
    contextId: 'message',
    envelope,
    localDevice: rotatedFinder,
    senderDevice: ownerPub,
  });
  assert.equal(historicalDecrypt.payload.text, secretText);

  // Binary attachment encryption/decryption
  const rawPhotoBytes = new TextEncoder().encode('FINDIGO_RAW_IMAGE_BYTES_12345');
  const encryptedAttachment = await encryptAttachmentBytes(rawPhotoBytes);
  assert.equal(encryptedAttachment.ciphertextB64.includes('FINDIGO_RAW_IMAGE'), false);
  const decryptedBytes = await decryptAttachmentBytes(
    Uint8Array.from(Buffer.from(encryptedAttachment.ciphertextB64, 'base64')),
    encryptedAttachment.fileKeyB64,
    encryptedAttachment.fileIvB64
  );
  assert.equal(new TextDecoder().decode(decryptedBytes), 'FINDIGO_RAW_IMAGE_BYTES_12345');
});

test('FINDIGO CONNECT full end-to-end flow: initiate, duplicate protection, IDOR 403, WS E2EE chat, edits/deletes, attachments, India location, verification, owner-only handover FOUND, block & device revoke', async () => {
  const ts = Date.now();
  const owner = await registerUser('Owner Maya', `maya-connect-${ts}@example.com`);
  const finder = await registerUser('Finder Liam', `liam-connect-${ts}@example.com`);
  const outsider = await registerUser('Outsider Eve', `eve-connect-${ts}@example.com`);

  // Register E2EE device keys for Owner and Finder
  const ownerDevice = generateLocalDeviceIdentity(owner.user.id, 'Maya Browser');
  const finderDevice = generateLocalDeviceIdentity(finder.user.id, 'Liam Browser');
  const finderSecondDevice = generateLocalDeviceIdentity(finder.user.id, 'Liam Tablet');

  const regOwnerRes = await fetch(`${baseUrl}/api/connect/devices`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: owner.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(toPublicRegistrationPayload(ownerDevice)),
  });
  assert.equal(regOwnerRes.status, 201);

  const regFinderRes = await fetch(`${baseUrl}/api/connect/devices`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: finder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(toPublicRegistrationPayload(finderDevice)),
  });
  assert.equal(regFinderRes.status, 201);

  const regFinderSecondRes = await fetch(`${baseUrl}/api/connect/devices`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: finder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(toPublicRegistrationPayload(finderSecondDevice)),
  });
  assert.equal(regFinderSecondRes.status, 201);

  // Owner files an active India lost report
  const reportRes = await fetch(`${baseUrl}/api/reports/lost`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: owner.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({
      itemName: `Sony Headphones ${ts}`,
      category: 'Electronics',
      brand: 'Sony',
      modelInfo: 'WH-1000XM5',
      primaryColor: 'Midnight Black',
      secondaryColor: 'Silver',
      description: 'Black Sony WH-1000XM5 wireless noise cancelling headphones lost near metro.',
      distinctiveFeatures: 'Small scuff near right earcup hinge',
      confidentialAttributes: 'Initials M.R. engraved inside headband and stickers in pouch',
      generalLocation: 'Indiranagar, Bengaluru, Karnataka',
      latitude: 12.9716,
      longitude: 77.5946,
      city: 'Bengaluru',
      state: 'Karnataka',
      country: 'India',
      reportedAt: '2026-12-09',
      approximateTime: '17:30',
      imageUrls: ['https://example.com/item.jpg'],
    }),
  });
  assert.equal(reportRes.status, 201);
  const reportBody = (await reportRes.json()) as { item: { id: string; ownerEmail?: string } };
  createdItemIds.push(reportBody.item.id);
  const itemId = reportBody.item.id;

  // Owner cannot initiate chat with their own lost report
  const selfInitRes = await fetch(`${baseUrl}/api/connect/conversations/initiate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: owner.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ itemId }),
  });
  assert.equal(selfInitRes.status, 400);

  // Finder initiates recovery conversation via "I Found This Item"
  const initRes = await fetch(`${baseUrl}/api/connect/conversations/initiate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: finder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ itemId }),
  });
  assert.equal(initRes.status, 201);
  const initBody = (await initRes.json()) as {
    created: boolean;
    conversation: {
      id: string;
      counterparty: { id: string; fullName: string; email?: string; phone?: string };
    };
  };
  assert.equal(initBody.created, true);
  assert.equal(initBody.conversation.counterparty.email, undefined);
  assert.equal(initBody.conversation.counterparty.phone, undefined);
  const convId = initBody.conversation.id;
  createdConversationIds.push(convId);

  // Duplicate initiation by same Finder returns existing conversation without creating duplicate row
  const dupInitRes = await fetch(`${baseUrl}/api/connect/conversations/initiate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: finder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ itemId }),
  });
  assert.equal(dupInitRes.status, 200);
  const dupInitBody = (await dupInitRes.json()) as {
    created: boolean;
    conversation: { id: string };
  };
  assert.equal(dupInitBody.created, false);
  assert.equal(dupInitBody.conversation.id, convId);

  // Owner received a new_recovery_chat notification
  const ownerNotifsRes = await fetch(`${baseUrl}/api/notifications`, {
    headers: { Cookie: owner.cookie },
  });
  assert.equal(ownerNotifsRes.status, 200);
  const ownerNotifsBody = (await ownerNotifsRes.json()) as {
    notifications: Array<{ type: string; deepLink: string }>;
  };
  assert.ok(
    ownerNotifsBody.notifications.some(
      (n) => n.type === 'new_recovery_chat' && n.deepLink.includes(convId)
    )
  );

  // Outsider (IDOR check) blocked from keys, messages, and conversation endpoints
  const outsiderKeysRes = await fetch(`${baseUrl}/api/connect/conversations/${convId}/keys`, {
    headers: { Cookie: outsider.cookie },
  });
  assert.equal(outsiderKeysRes.status, 403);

  const outsiderMsgsRes = await fetch(`${baseUrl}/api/connect/conversations/${convId}/messages`, {
    headers: { Cookie: outsider.cookie },
  });
  assert.equal(outsiderMsgsRes.status, 403);

  // Fetch participant public device keys
  const keysRes = await fetch(`${baseUrl}/api/connect/conversations/${convId}/keys`, {
    headers: { Cookie: finder.cookie },
  });
  assert.equal(keysRes.status, 200);
  const keysBody = (await keysRes.json()) as {
    finderId: string;
    ownerId: string;
    finderDevices: UserDevicePublic[];
    ownerDevices: UserDevicePublic[];
  };
  const activeRecipients = [...keysBody.finderDevices, ...keysBody.ownerDevices].filter(
    (d) => !d.revokedAt
  );
  const ownerPub = keysBody.ownerDevices[0];
  const finderPub = keysBody.finderDevices.find((d) => d.id === finderDevice.deviceId)!;

  // Connect Owner and Finder WebSocket clients to /ws/connect
  const ownerWsEvents: Array<Record<string, unknown>> = [];
  const ownerWs = new WebSocket(wsBaseUrl, { headers: { Cookie: owner.cookie } });
  await new Promise<void>((resolve, reject) => {
    ownerWs.once('open', () => resolve());
    ownerWs.once('error', reject);
  });
  ownerWs.on('message', (data) => {
    try {
      ownerWsEvents.push(JSON.parse(data.toString()) as Record<string, unknown>);
    } catch {
      // ignore
    }
  });

  try {

  // Finder encrypts & sends real message over API -> pushed over WebSocket to Owner
  const msg1Text = 'Hi! I found your Sony headphones near Indiranagar Metro.';
  const msg1Env = await encryptEnvelopeForDevices({
    conversationId: convId,
    contextId: 'message',
    senderDevice: finderDevice,
    seqNum: 1,
    recipientDevices: activeRecipients,
    payload: {
      v: 1,
      type: 'text',
      text: msg1Text,
    } satisfies DecryptedConnectPayload,
  });

  const sendRes = await fetch(`${baseUrl}/api/connect/conversations/${convId}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: finder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ messageKind: 'chat', envelope: msg1Env }),
  });
  assert.equal(sendRes.status, 201);
  const sendBody = (await sendRes.json()) as { message: { id: string } };
  const msg1Id = sendBody.message.id;

  // Verify database row does NOT contain plaintext
  const dbMsgRow = db.prepare('SELECT * FROM connect_messages WHERE id = ?').get(msg1Id) as {
    ciphertext_b64: string;
    wrapped_keys_json: string;
  };
  assert.equal(dbMsgRow.ciphertext_b64.includes('Sony headphones'), false);
  assert.equal(JSON.stringify(dbMsgRow).includes('Indiranagar Metro'), false);

  // Wait briefly for WebSocket delivery of message:new to Owner
  await new Promise((r) => setTimeout(r, 100));
  const wsNewEvent = ownerWsEvents.find(
    (e) => e.type === 'message:new' && e.conversationId === convId
  );
  assert.ok(wsNewEvent, 'Expected Owner WebSocket to receive real-time message:new event');

  // Owner decrypts incoming message locally
  const decOnOwner = await decryptEnvelopeWithDevice<DecryptedConnectPayload>({
    conversationId: convId,
    contextId: 'message',
    envelope: msg1Env,
    localDevice: ownerDevice,
    senderDevice: finderPub,
  });
  assert.equal(decOnOwner.payload.text, msg1Text);
  assert.equal(decOnOwner.signatureVerified, true);

  // Edit message (retains encrypted edit history)
  const editedText = 'Hi! I found your Sony headphones near Indiranagar Metro Gate 1.';
  const editEnv = await encryptEnvelopeForDevices({
    conversationId: convId,
    contextId: 'message',
    senderDevice: finderDevice,
    seqNum: 2,
    recipientDevices: activeRecipients,
    payload: {
      v: 1,
      type: 'text',
      text: editedText,
    } satisfies DecryptedConnectPayload,
  });
  const editRes = await fetch(
    `${baseUrl}/api/connect/conversations/${convId}/messages/${msg1Id}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Cookie: finder.cookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ envelope: editEnv }),
    }
  );
  assert.equal(editRes.status, 200);
  const editBody = (await editRes.json()) as {
    message: { editedAt: string | null; editHistory: unknown[] };
  };
  assert.ok(editBody.message.editedAt);
  assert.equal(editBody.message.editHistory.length, 1);

  // Encrypted reaction from Owner
  const reactEnv = await encryptEnvelopeForDevices({
    conversationId: convId,
    contextId: 'reaction',
    senderDevice: ownerDevice,
    seqNum: 1,
    recipientDevices: activeRecipients,
    payload: { emoji: '🙏' },
  });
  const reactRes = await fetch(
    `${baseUrl}/api/connect/conversations/${convId}/messages/${msg1Id}/reactions`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: owner.cookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ reactionId: 'react-1', envelope: reactEnv }),
    }
  );
  assert.equal(reactRes.status, 200);

  // Delete for everyone wipes ciphertext on server
  const msg2Env = await encryptEnvelopeForDevices({
    conversationId: convId,
    contextId: 'message',
    senderDevice: finderDevice,
    seqNum: 3,
    recipientDevices: activeRecipients,
    payload: { v: 1, type: 'text', text: 'Temporary draft to delete' } satisfies DecryptedConnectPayload,
  });
  const msg2Res = await fetch(`${baseUrl}/api/connect/conversations/${convId}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: finder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ messageKind: 'chat', envelope: msg2Env }),
  });
  const msg2Id = ((await msg2Res.json()) as { message: { id: string } }).message.id;

  const delEveryoneRes = await fetch(
    `${baseUrl}/api/connect/conversations/${convId}/messages/${msg2Id}`,
    {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Cookie: finder.cookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ scope: 'everyone' }),
    }
  );
  assert.equal(delEveryoneRes.status, 200);
  const wipedRow = db.prepare('SELECT ciphertext_b64, deleted_scope FROM connect_messages WHERE id = ?').get(msg2Id) as {
    ciphertext_b64: string;
    deleted_scope: string;
  };
  assert.equal(wipedRow.deleted_scope, 'everyone');
  assert.equal(wipedRow.ciphertext_b64, '');

  // Encrypted attachment upload & participant-only download
  const attachmentPlain = new TextEncoder().encode('ENCRYPTED_EVIDENCE_PHOTO_DATA');
  const encAtt = await encryptAttachmentBytes(attachmentPlain);
  const uploadRes = await fetch(`${baseUrl}/api/connect/attachments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: finder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({
      conversationId: convId,
      mediaClass: 'image',
      ciphertextB64: encAtt.ciphertextB64,
    }),
  });
  assert.equal(uploadRes.status, 201);
  const uploadBody = (await uploadRes.json()) as { attachmentId: string };

  // Outsider denied download
  const outsiderDownload = await fetch(`${baseUrl}/api/connect/attachments/${uploadBody.attachmentId}`, {
    headers: { Cookie: outsider.cookie },
  });
  assert.equal(outsiderDownload.status, 403);

  // Owner downloads encrypted blob and decrypts with wrapped key
  const ownerDownload = await fetch(`${baseUrl}/api/connect/attachments/${uploadBody.attachmentId}`, {
    headers: { Cookie: owner.cookie },
  });
  assert.equal(ownerDownload.status, 200);
  const downloadedBuf = new Uint8Array(await ownerDownload.arrayBuffer());
  const decryptedAtt = await decryptAttachmentBytes(downloadedBuf, encAtt.fileKeyB64, encAtt.fileIvB64);
  assert.equal(new TextDecoder().decode(decryptedAtt), 'ENCRYPTED_EVIDENCE_PHOTO_DATA');

  // India boundary check + Consent Live Location Sharing + Immediate Stop + Auto Expiry
  assert.equal(isWithinIndia(12.9716, 77.5946), true);
  assert.equal(isWithinIndia(51.5074, -0.1278), false);

  const locEnv = await encryptEnvelopeForDevices({
    conversationId: convId,
    contextId: 'location',
    senderDevice: finderDevice,
    seqNum: 4,
    recipientDevices: activeRecipients,
    payload: {
      v: 1,
      type: 'location',
      location: {
        mode: 'live',
        latitude: 12.9784,
        longitude: 77.6408,
        label: 'Indiranagar Metro Exit, Bengaluru',
        durationMinutes: 15,
        updatedAt: new Date().toISOString(),
      },
    } satisfies DecryptedConnectPayload,
  });

  // Reject unsupported live duration
  const badDurRes = await fetch(`${baseUrl}/api/connect/conversations/${convId}/location`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: finder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ mode: 'live', durationMinutes: 999, envelope: locEnv }),
  });
  assert.equal(badDurRes.status, 400);

  const locRes = await fetch(`${baseUrl}/api/connect/conversations/${convId}/location`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: finder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ mode: 'live', durationMinutes: 15, envelope: locEnv }),
  });
  assert.equal(locRes.status, 201);
  const locBody = (await locRes.json()) as { session: { id: string; status: string } };
  assert.equal(locBody.session.status, 'active');

  // Stop live location immediately
  const stopLocRes = await fetch(
    `${baseUrl}/api/connect/conversations/${convId}/location/${locBody.session.id}/stop`,
    {
      method: 'POST',
      headers: {
        Cookie: finder.cookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
    }
  );
  assert.equal(stopLocRes.status, 200);
  const stopLocBody = (await stopLocRes.json()) as { session: { status: string; stoppedAt: string | null } };
  assert.equal(stopLocBody.session.status, 'stopped');
  assert.ok(stopLocBody.session.stoppedAt);

  // Test automatic expiry job on a second active session
  const locRes2 = await fetch(`${baseUrl}/api/connect/conversations/${convId}/location`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: finder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ mode: 'live', durationMinutes: 15, envelope: locEnv }),
  });
  const loc2Id = ((await locRes2.json()) as { session: { id: string } }).session.id;
  db.prepare('UPDATE connect_location_sessions SET expires_at = ? WHERE id = ?').run(
    new Date(Date.now() - 10_000).toISOString(),
    loc2Id
  );
  expireStaleLocationSessions();
  const expiredRow = db
    .prepare('SELECT status FROM connect_location_sessions WHERE id = ?')
    .get(loc2Id) as { status: string };
  assert.equal(expiredRow.status, 'expired');

  // Ownership Verification Q&A (strictly human Owner decides)
  const askEnv = await encryptEnvelopeForDevices({
    conversationId: convId,
    contextId: 'verification',
    senderDevice: ownerDevice,
    seqNum: 2,
    recipientDevices: activeRecipients,
    payload: {
      v: 1,
      type: 'verification_question',
      verification: {
        verificationId: 'ver-1',
        prompt: 'What initials are engraved under the headband?',
      },
    } satisfies DecryptedConnectPayload,
  });
  const askRes = await fetch(`${baseUrl}/api/connect/conversations/${convId}/verifications/ask`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: owner.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ envelope: askEnv }),
  });
  assert.equal(askRes.status, 201);
  const verificationId = ((await askRes.json()) as { verification: { id: string } }).verification.id;

  const evEnv = await encryptEnvelopeForDevices({
    conversationId: convId,
    contextId: 'verification',
    senderDevice: finderDevice,
    seqNum: 5,
    recipientDevices: activeRecipients,
    payload: {
      v: 1,
      type: 'verification_evidence',
      verification: {
        verificationId,
        answerText: 'The initials M.R. are engraved inside the headband.',
      },
    } satisfies DecryptedConnectPayload,
  });
  const evRes = await fetch(
    `${baseUrl}/api/connect/conversations/${convId}/verifications/evidence`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: finder.cookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ verificationId, envelope: evEnv }),
    }
  );
  assert.equal(evRes.status, 200);

  // Finder cannot self-confirm ownership
  const finderConfirmAttempt = await fetch(
    `${baseUrl}/api/connect/conversations/${convId}/verifications/decide`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: finder.cookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ verificationId, decision: 'confirmed', envelope: evEnv }),
    }
  );
  assert.equal(finderConfirmAttempt.status, 403);

  const ownerVerifyRes = await fetch(
    `${baseUrl}/api/connect/conversations/${convId}/verifications/decide`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: owner.cookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ verificationId, decision: 'confirmed', envelope: askEnv }),
    }
  );
  assert.equal(ownerVerifyRes.status, 200);
  const ownerVerifyBody = (await ownerVerifyRes.json()) as { verification: { status: string } };
  assert.equal(ownerVerifyBody.verification.status, 'confirmed');

  // Safe Handover Proposal -> Accept -> Handed Over -> Strict Owner-Only Confirm Receipt (marks item FOUND & removes from Explore)
  const handoverEnv = await encryptEnvelopeForDevices({
    conversationId: convId,
    contextId: 'handover',
    senderDevice: finderDevice,
    seqNum: 6,
    recipientDevices: activeRecipients,
    payload: {
      v: 1,
      type: 'handover_proposal',
      handover: {
        handoverId: 'ho-1',
        locationLabel: 'Indiranagar Metro Station Security Desk, Bengaluru',
        proposedTime: '2026-12-11T17:00',
        note: 'Public station security booth near Gate 1',
      },
    } satisfies DecryptedConnectPayload,
  });
  const propRes = await fetch(`${baseUrl}/api/connect/conversations/${convId}/handovers/propose`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: finder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ envelope: handoverEnv }),
  });
  assert.equal(propRes.status, 201);
  const handoverId = ((await propRes.json()) as { handover: { id: string } }).handover.id;

  const acceptHoRes = await fetch(
    `${baseUrl}/api/connect/conversations/${convId}/handovers/${handoverId}/action`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: owner.cookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ action: 'accept' }),
    }
  );
  assert.equal(acceptHoRes.status, 200);

  const handedOverRes = await fetch(
    `${baseUrl}/api/connect/conversations/${convId}/handovers/${handoverId}/action`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: finder.cookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ action: 'mark_handed_over' }),
    }
  );
  assert.equal(handedOverRes.status, 200);

  // Finder attempting owner_confirm_receipt MUST return 403
  const finderReceiptAttempt = await fetch(
    `${baseUrl}/api/connect/conversations/${convId}/handovers/${handoverId}/action`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: finder.cookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ action: 'owner_confirm_receipt' }),
    }
  );
  assert.equal(finderReceiptAttempt.status, 403);

  // Owner confirms receipt -> item becomes FOUND & disappears from public Explore
  const ownerConfirmRes = await fetch(
    `${baseUrl}/api/connect/conversations/${convId}/handovers/${handoverId}/action`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: owner.cookie,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ action: 'owner_confirm_receipt' }),
    }
  );
  assert.equal(ownerConfirmRes.status, 200);

  const updatedItemRow = db
    .prepare('SELECT status, public_visible FROM items WHERE id = ?')
    .get(itemId) as { status: string; public_visible: number };
  assert.equal(updatedItemRow.status, 'FOUND');
  assert.equal(updatedItemRow.public_visible, 0);

  const exploreRes = await fetch(`${baseUrl}/api/reports?q=${encodeURIComponent(`Sony Headphones ${ts}`)}`);
  assert.equal(exploreRes.status, 200);
  const exploreBody = (await exploreRes.json()) as { items: Array<{ id: string }> };
  assert.equal(exploreBody.items.some((i) => i.id === itemId), false);

  // Device revocation prevents revoked device from sending any encrypted envelope
  const revokeRes = await fetch(`${baseUrl}/api/connect/devices/${finderSecondDevice.deviceId}/revoke`, {
    method: 'POST',
    headers: {
      Cookie: finder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
  });
  assert.equal(revokeRes.status, 200);

  const revokedEnv = await encryptEnvelopeForDevices({
    conversationId: convId,
    contextId: 'message',
    senderDevice: finderSecondDevice,
    seqNum: 1,
    recipientDevices: [ownerPub, finderPub],
    payload: { v: 1, type: 'text', text: 'From revoked device' } satisfies DecryptedConnectPayload,
  });
  const revokedSend = await fetch(`${baseUrl}/api/connect/conversations/${convId}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: finder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ messageKind: 'chat', envelope: revokedEnv }),
  });
  assert.equal(revokedSend.status, 403);

  // Block & Report
  const reportChatRes = await fetch(`${baseUrl}/api/connect/conversations/${convId}/report`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: owner.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({
      reason: 'suspicious_link_or_scam',
      details: 'Test safety moderation report',
    }),
  });
  assert.equal(reportChatRes.status, 201);

  const blockRes = await fetch(`${baseUrl}/api/connect/conversations/${convId}/block`, {
    method: 'POST',
    headers: {
      Cookie: owner.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
  });
  assert.equal(blockRes.status, 200);

  const blockedSend = await fetch(`${baseUrl}/api/connect/conversations/${convId}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: finder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ messageKind: 'chat', envelope: msg1Env }),
  });
  assert.ok(blockedSend.status === 400 || blockedSend.status === 403);
  } finally {
    ownerWs.terminate();
  }
});

test('Start Encrypted Chat validation & security: missing recipient keys rejection (409), invalid item (404), self-contact (400), initial encrypted message & duplicate prevention', async () => {
  const ts = Date.now() + 99;
  const unkeyedOwner = await registerUser('Unkeyed Owner', `unkeyed-owner-${ts}@example.com`);
  const activeFinder = await registerUser('Active Finder', `active-finder-${ts}@example.com`);

  // Register device key ONLY for activeFinder (unkeyedOwner has no registered device keys yet)
  const finderLocal = generateLocalDeviceIdentity(activeFinder.user.id, 'Finder Device');
  const regFinder = await fetch(`${baseUrl}/api/connect/devices`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: activeFinder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(toPublicRegistrationPayload(finderLocal)),
  });
  assert.equal(regFinder.status, 201);

  // Unkeyed owner creates a lost item report
  const lostRes = await fetch(`${baseUrl}/api/reports/lost`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: unkeyedOwner.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({
      itemName: `Black Leather Backpack ${ts}`,
      category: 'Bags & Wallets',
      brand: 'Samsonite',
      primaryColor: 'Black',
      description: 'Black leather commuter backpack lost near MG Road metro station.',
      distinctiveFeatures: 'Silver luggage tag on top handle',
      confidentialAttributes: 'Blue diary inside front pocket',
      generalLocation: 'MG Road, Bengaluru, Karnataka',
      latitude: 12.9756,
      longitude: 77.6066,
      city: 'Bengaluru',
      state: 'Karnataka',
      country: 'India',
      reportedAt: '2026-12-10',
      approximateTime: '10:15',
      imageUrls: [],
    }),
  });
  assert.equal(lostRes.status, 201);
  const lostItemId = ((await lostRes.json()) as { item: { id: string } }).item.id;
  createdItemIds.push(lostItemId);

  // 1. Missing/invalid item data -> 404 with user-friendly message
  const missingItemKeysRes = await fetch(`${baseUrl}/api/connect/items/non-existent-item-id/recipient-keys`, {
    headers: { Cookie: activeFinder.cookie },
  });
  assert.equal(missingItemKeysRes.status, 404);
  const missingItemBody = (await missingItemKeysRes.json()) as { error: string };
  assert.equal(missingItemBody.error, 'This item is no longer available for recovery contact.');

  // 2. Self-contact on recipient-keys & initiate -> 400 with user-friendly message
  const selfKeysRes = await fetch(`${baseUrl}/api/connect/items/${lostItemId}/recipient-keys`, {
    headers: { Cookie: unkeyedOwner.cookie },
  });
  assert.equal(selfKeysRes.status, 400);
  const selfKeysBody = (await selfKeysRes.json()) as { error: string };
  assert.equal(selfKeysBody.error, 'You cannot start a conversation with your own account.');

  // 3. Recipient with missing encryption keys -> initiate MUST fail with 409 and NOT create an unencrypted conversation
  const unkeyedKeysRes = await fetch(`${baseUrl}/api/connect/items/${lostItemId}/recipient-keys`, {
    headers: { Cookie: activeFinder.cookie },
  });
  assert.equal(unkeyedKeysRes.status, 200);
  const unkeyedKeysBody = (await unkeyedKeysRes.json()) as {
    ownerId: string;
    ownerDevices: UserDevicePublic[];
    myDevices: UserDevicePublic[];
  };
  assert.equal(Array.isArray(unkeyedKeysBody.ownerDevices), true);
  assert.equal(unkeyedKeysBody.ownerDevices.length, 0);

  // Client-side encryptEnvelopeForDevices also rejects empty recipientDevices or undefined
  await assert.rejects(
    () =>
      encryptEnvelopeForDevices({
        conversationId: 'conv-missing-keys',
        contextId: 'msg-1',
        senderDevice: finderLocal,
        seqNum: 1,
        recipientDevices: [],
        payload: { v: 1, type: 'text', text: 'Should not encrypt with 0 recipient devices' },
      }),
    /Secure conversation setup is incomplete/
  );

  const initiateWithoutOwnerKeys = await fetch(`${baseUrl}/api/connect/conversations/initiate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: activeFinder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ itemId: lostItemId }),
  });
  assert.equal(initiateWithoutOwnerKeys.status, 409);
  const initiateWithoutOwnerKeysBody = (await initiateWithoutOwnerKeys.json()) as { error: string };
  assert.match(initiateWithoutOwnerKeysBody.error, /Secure conversation setup is incomplete/);

  // Confirm NO conversation was created in the database while recipient lacked keys
  const orphanConv = db
    .prepare('SELECT id FROM connect_conversations WHERE item_id = ? AND finder_id = ?')
    .get(lostItemId, activeFinder.user.id);
  assert.equal(orphanConv, undefined);

  // 4. Now Owner registers their genuine E2EE device key bundle
  const ownerLocal = generateLocalDeviceIdentity(unkeyedOwner.user.id, 'Owner Device');
  const regOwner = await fetch(`${baseUrl}/api/connect/devices`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: unkeyedOwner.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(toPublicRegistrationPayload(ownerLocal)),
  });
  assert.equal(regOwner.status, 201);

  // 5. Finder retrieves recipient keys, initiates conversation, encrypts initial message, and stores it
  const keyedRes = await fetch(`${baseUrl}/api/connect/items/${lostItemId}/recipient-keys`, {
    headers: { Cookie: activeFinder.cookie },
  });
  assert.equal(keyedRes.status, 200);
  const keyedBody = (await keyedRes.json()) as {
    ownerId: string;
    ownerDevices: UserDevicePublic[];
    myDevices: UserDevicePublic[];
  };
  assert.equal(keyedBody.ownerDevices.length, 1);
  assert.equal(keyedBody.myDevices.length, 1);

  const initSuccessRes = await fetch(`${baseUrl}/api/connect/conversations/initiate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: activeFinder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ itemId: lostItemId }),
  });
  assert.equal(initSuccessRes.status, 201);
  const initSuccessBody = (await initSuccessRes.json()) as {
    created: boolean;
    hasExistingChatMessages: boolean;
    conversation: { id: string };
  };
  assert.equal(initSuccessBody.created, true);
  assert.equal(initSuccessBody.hasExistingChatMessages, false);
  const newConvId = initSuccessBody.conversation.id;
  createdConversationIds.push(newConvId);

  const initialMsgId = 'init-msg-' + ts;
  const initialText = "Hi! I believe I found your lost item. I'd like to help you recover it.";
  const initialEnv = await encryptEnvelopeForDevices({
    conversationId: newConvId,
    contextId: initialMsgId,
    senderDevice: finderLocal,
    seqNum: 1,
    recipientDevices: [...keyedBody.ownerDevices, ...keyedBody.myDevices],
    payload: { v: 1, type: 'text', text: initialText } satisfies DecryptedConnectPayload,
  });

  const postInitialMsgRes = await fetch(`${baseUrl}/api/connect/conversations/${newConvId}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: activeFinder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({
      messageId: initialMsgId,
      messageKind: 'chat',
      envelope: initialEnv,
    }),
  });
  assert.equal(postInitialMsgRes.status, 201);

  // 6. Calling initiate again returns existing conversation with hasExistingChatMessages = true (preventing duplicate conversation & duplicate initial message)
  const secondInitiateRes = await fetch(`${baseUrl}/api/connect/conversations/initiate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: activeFinder.cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ itemId: lostItemId }),
  });
  assert.equal(secondInitiateRes.status, 200);
  const secondInitiateBody = (await secondInitiateRes.json()) as {
    created: boolean;
    hasExistingChatMessages: boolean;
    conversation: { id: string };
  };
  assert.equal(secondInitiateBody.created, false);
  assert.equal(secondInitiateBody.hasExistingChatMessages, true);
  assert.equal(secondInitiateBody.conversation.id, newConvId);
});

