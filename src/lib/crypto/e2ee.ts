import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import type {
  E2eeEncryptedEnvelope,
  E2eeWrappedDeviceKey,
  UserDevicePublic,
} from '../../types/reclaim.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface LocalPrekeyPrivate {
  id: number;
  pubKey: string;
  privKey: string;
}

export interface LocalDeviceIdentity {
  deviceId: string;
  userId: string;
  deviceLabel: string;
  identityDhPub: string;
  identityDhPriv: string;
  identitySigPub: string;
  identitySigPriv: string;
  signedPrekeyId: number;
  signedPrekeyPub: string;
  signedPrekeyPriv: string;
  signedPrekeySig: string;
  previousSignedPrekeys?: LocalPrekeyPrivate[];
  oneTimePrekeys: LocalPrekeyPrivate[];
  nextOtpId: number;
  nextSeqNum: number;
  fingerprint: string;
  createdAt: string;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    const out = new Uint8Array(new ArrayBuffer(buf.length));
    out.set(buf);
    return out;
  }
  const binary = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function getRandomBytes(length: number): Uint8Array<ArrayBuffer> {
  const buf = new Uint8Array(new ArrayBuffer(length));
  globalThis.crypto.getRandomValues(buf);
  return buf;
}

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (SubtleCrypto) is required for end-to-end encryption.');
  }
  return subtle;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function toArrayBufferView(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy;
}

export function computeDeviceFingerprint(identitySigPubB64: string, identityDhPubB64: string): string {
  const digest = sha256(encoder.encode(`FINDIGO_FP_V1|${identitySigPubB64}|${identityDhPubB64}`));
  return Array.from(digest.slice(0, 16))
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
}

export function computeSafetyNumber(
  userAId: string,
  userADevices: Array<Pick<UserDevicePublic, 'identitySigPub' | 'identityDhPub' | 'revokedAt'>>,
  userBId: string,
  userBDevices: Array<Pick<UserDevicePublic, 'identitySigPub' | 'identityDhPub' | 'revokedAt'>>
): string {
  const summarizeUser = (
    uid: string,
    devs: Array<Pick<UserDevicePublic, 'identitySigPub' | 'identityDhPub' | 'revokedAt'>>
  ) => {
    const safeDevs = Array.isArray(devs) ? devs : [];
    const active = safeDevs
      .filter((d) => Boolean(d) && !d.revokedAt)
      .map((d) => `${d.identitySigPub}:${d.identityDhPub}`)
      .sort();
    return `${uid}|${active.join(',')}`;
  };

  const parts = [summarizeUser(userAId, userADevices), summarizeUser(userBId, userBDevices)].sort();
  let hash = sha256(encoder.encode(`FINDIGO_SAFETY_V1|${parts[0]}|${parts[1]}`));
  for (let i = 0; i < 16; i++) {
    hash = sha256(concatBytes(hash, encoder.encode(parts.join('|'))));
  }
  // 12 groups of 5 digits (60-digit Signal-style safety number)
  const digits: string[] = [];
  for (let i = 0; i < 30; i += 5) {
    const chunk =
      ((hash[i % hash.length] << 24) |
        (hash[(i + 1) % hash.length] << 16) |
        (hash[(i + 2) % hash.length] << 8) |
        hash[(i + 3) % hash.length]) >>>
      0;
    digits.push(String(chunk % 100000).padStart(5, '0'));
    const chunk2 =
      ((hash[(i + 4) % hash.length] << 16) |
        (hash[(i + 5) % hash.length] << 8) |
        hash[(i + 6) % hash.length]) >>>
      0;
    digits.push(String(chunk2 % 100000).padStart(5, '0'));
  }
  return digits.slice(0, 12).join(' ');
}

export function signPrekey(
  deviceId: string,
  signedPrekeyId: number,
  signedPrekeyPubB64: string,
  identitySigPrivB64: string
): string {
  const message = encoder.encode(`FINDIGO_PREKEY_V1|${deviceId}|${signedPrekeyId}|${signedPrekeyPubB64}`);
  const sig = ed25519.sign(message, base64ToBytes(identitySigPrivB64));
  return bytesToBase64(sig);
}

export function verifyDevicePrekeySignature(
  device: Pick<UserDevicePublic, 'id' | 'signedPrekeyId' | 'signedPrekeyPub' | 'signedPrekeySig' | 'identitySigPub'>
): boolean {
  try {
    const message = encoder.encode(
      `FINDIGO_PREKEY_V1|${device.id}|${device.signedPrekeyId}|${device.signedPrekeyPub}`
    );
    return ed25519.verify(
      base64ToBytes(device.signedPrekeySig),
      message,
      base64ToBytes(device.identitySigPub)
    );
  } catch {
    return false;
  }
}

export function generateLocalDeviceIdentity(
  userId: string,
  deviceLabel: string,
  deviceId: string = globalThis.crypto.randomUUID()
): LocalDeviceIdentity {
  const idDh = x25519.keygen();
  const idSig = ed25519.keygen();
  const spk = x25519.keygen();

  const identityDhPub = bytesToBase64(idDh.publicKey);
  const identityDhPriv = bytesToBase64(idDh.secretKey);
  const identitySigPub = bytesToBase64(idSig.publicKey);
  const identitySigPriv = bytesToBase64(idSig.secretKey);
  const signedPrekeyPub = bytesToBase64(spk.publicKey);
  const signedPrekeyPriv = bytesToBase64(spk.secretKey);
  const signedPrekeyId = 1;
  const signedPrekeySig = signPrekey(deviceId, signedPrekeyId, signedPrekeyPub, identitySigPriv);

  const oneTimePrekeys: LocalPrekeyPrivate[] = [];
  for (let i = 1; i <= 10; i++) {
    const otp = x25519.keygen();
    oneTimePrekeys.push({
      id: i,
      pubKey: bytesToBase64(otp.publicKey),
      privKey: bytesToBase64(otp.secretKey),
    });
  }

  return {
    deviceId,
    userId,
    deviceLabel,
    identityDhPub,
    identityDhPriv,
    identitySigPub,
    identitySigPriv,
    signedPrekeyId,
    signedPrekeyPub,
    signedPrekeyPriv,
    signedPrekeySig,
    previousSignedPrekeys: [],
    oneTimePrekeys,
    nextOtpId: 11,
    nextSeqNum: 1,
    fingerprint: computeDeviceFingerprint(identitySigPub, identityDhPub),
    createdAt: new Date().toISOString(),
  };
}

export function rotateLocalDevicePrekeys(identity: LocalDeviceIdentity): LocalDeviceIdentity {
  const spk = x25519.keygen();
  const nextSpkId = identity.signedPrekeyId + 1;
  const signedPrekeyPub = bytesToBase64(spk.publicKey);
  const signedPrekeyPriv = bytesToBase64(spk.secretKey);
  const signedPrekeySig = signPrekey(
    identity.deviceId,
    nextSpkId,
    signedPrekeyPub,
    identity.identitySigPriv
  );

  const newOtps: LocalPrekeyPrivate[] = [];
  let cursor = identity.nextOtpId;
  for (let i = 0; i < 10; i++) {
    const otp = x25519.keygen();
    newOtps.push({
      id: cursor++,
      pubKey: bytesToBase64(otp.publicKey),
      privKey: bytesToBase64(otp.secretKey),
    });
  }

  const previousSignedPrekeys = [
    ...(identity.previousSignedPrekeys ?? []).slice(-10),
    {
      id: identity.signedPrekeyId,
      pubKey: identity.signedPrekeyPub,
      privKey: identity.signedPrekeyPriv,
    },
  ];

  return {
    ...identity,
    signedPrekeyId: nextSpkId,
    signedPrekeyPub,
    signedPrekeyPriv,
    signedPrekeySig,
    previousSignedPrekeys,
    oneTimePrekeys: [...identity.oneTimePrekeys.slice(-20), ...newOtps],
    nextOtpId: cursor,
  };
}

function buildEnvelopeAad(
  conversationId: string,
  contextId: string,
  senderDeviceId: string,
  seqNum: number
): Uint8Array<ArrayBuffer> {
  return toArrayBufferView(
    encoder.encode(`FINDIGO_E2EE_V1|${conversationId}|${contextId}|${senderDeviceId}|${seqNum}`)
  );
}

function buildSignaturePayload(
  conversationId: string,
  contextId: string,
  senderDeviceId: string,
  seqNum: number,
  ivB64: string,
  ciphertextB64: string
): Uint8Array {
  const ctHash = bytesToBase64(sha256(encoder.encode(ciphertextB64)));
  return encoder.encode(
    `FINDIGO_MSG_SIG_V1|${conversationId}|${contextId}|${senderDeviceId}|${seqNum}|${ivB64}|${ctHash}`
  );
}

export interface EncryptEnvelopeParams {
  conversationId: string;
  contextId: string; // messageId or fixed entity context ID ('location' / 'verification' / 'handover')
  senderDevice: LocalDeviceIdentity;
  recipientDevices: UserDevicePublic[];
  payload: unknown;
  seqNum: number;
}

export async function encryptEnvelopeForDevices(
  params: EncryptEnvelopeParams
): Promise<E2eeEncryptedEnvelope> {
  const { conversationId, contextId, senderDevice, recipientDevices, payload, seqNum } = params;
  if (!conversationId || !contextId || !senderDevice?.deviceId) {
    throw new Error('Secure conversation setup is incomplete.');
  }
  if (!Array.isArray(recipientDevices)) {
    throw new Error('Unable to load recipient security information. Please try again.');
  }
  const activeDevices = recipientDevices.filter((d) => Boolean(d) && !d.revokedAt);
  if (activeDevices.length === 0) {
    throw new Error('Secure conversation setup is incomplete. No active verified recipient encryption keys are registered.');
  }

  const subtle = getSubtle();
  const cekBytes = getRandomBytes(32);
  const iv = getRandomBytes(12);
  const aad = buildEnvelopeAad(conversationId, contextId, senderDevice.deviceId, seqNum);

  const cekKey = await subtle.importKey('raw', cekBytes, { name: 'AES-GCM' }, false, ['encrypt']);
  const plaintextBytes = toArrayBufferView(encoder.encode(JSON.stringify(payload)));
  const encryptedBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aad },
    cekKey,
    plaintextBytes
  );
  const ciphertextB64 = bytesToBase64(new Uint8Array(encryptedBuf));
  const ivB64 = bytesToBase64(iv);

  const convSalt = sha256(encoder.encode(conversationId));
  const senderDhPriv = base64ToBytes(senderDevice.identityDhPriv);
  const wrappedKeys: Record<string, E2eeWrappedDeviceKey> = {};

  for (const target of activeDevices) {
    if (!verifyDevicePrekeySignature(target)) {
      throw new Error(
        `Security check failed: device ${target.deviceLabel} (${target.id}) failed Ed25519 prekey signature verification.`
      );
    }

    const eph = x25519.keygen();
    const targetIdDh = base64ToBytes(target.identityDhPub);
    const targetSpk = base64ToBytes(target.signedPrekeyPub);

    // X3DH-style triple ECDH agreement binding ephemeral + sender identity + recipient identity + signed prekey
    const ss1 = x25519.getSharedSecret(eph.secretKey, targetIdDh);
    const ss2 = x25519.getSharedSecret(eph.secretKey, targetSpk);
    const ss3 = x25519.getSharedSecret(senderDhPriv, targetSpk);
    const ikm = concatBytes(ss1, ss2, ss3);

    const kwkBytes = hkdf(
      sha256,
      ikm,
      convSalt,
      encoder.encode(`FINDIGO_WRAP_V1|${target.id}|${senderDevice.deviceId}`),
      32
    );
    const kwk = await subtle.importKey('raw', toArrayBufferView(kwkBytes), { name: 'AES-GCM' }, false, ['encrypt']);
    const keyIv = getRandomBytes(12);
    const wrappedBuf = await subtle.encrypt(
      { name: 'AES-GCM', iv: keyIv, additionalData: aad },
      kwk,
      cekBytes
    );

    wrappedKeys[target.id] = {
      ephemeralPubB64: bytesToBase64(eph.publicKey),
      keyIvB64: bytesToBase64(keyIv),
      wrappedKeyB64: bytesToBase64(new Uint8Array(wrappedBuf)),
      spkId: target.signedPrekeyId,
      otpId: null,
    };
  }

  const sigMsg = buildSignaturePayload(
    conversationId,
    contextId,
    senderDevice.deviceId,
    seqNum,
    ivB64,
    ciphertextB64
  );
  const senderSig = ed25519.sign(sigMsg, base64ToBytes(senderDevice.identitySigPriv));

  return {
    senderDeviceId: senderDevice.deviceId,
    ciphertextB64,
    ivB64,
    wrappedKeys,
    senderSigB64: bytesToBase64(senderSig),
    seqNum,
  };
}

export interface DecryptEnvelopeResult<T> {
  payload: T;
  signatureVerified: boolean;
}

export async function decryptEnvelopeWithDevice<T = unknown>(params: {
  conversationId: string;
  contextId: string;
  envelope: E2eeEncryptedEnvelope;
  localDevice: LocalDeviceIdentity;
  senderDevice: UserDevicePublic | undefined;
}): Promise<DecryptEnvelopeResult<T>> {
  const { conversationId, contextId, envelope, localDevice, senderDevice } = params;

  if (!senderDevice) {
    throw new Error('Sender device key bundle is unavailable or was removed.');
  }

  const sigMsg = buildSignaturePayload(
    conversationId,
    contextId,
    envelope.senderDeviceId,
    envelope.seqNum,
    envelope.ivB64,
    envelope.ciphertextB64
  );
  const sigValid = ed25519.verify(
    base64ToBytes(envelope.senderSigB64),
    sigMsg,
    base64ToBytes(senderDevice.identitySigPub)
  );
  if (!sigValid) {
    throw new Error('Encrypted message authentication signature failed verification.');
  }

  const wrapped = envelope.wrappedKeys[localDevice.deviceId];
  if (!wrapped) {
    throw new Error(
      'This message was encrypted before this device key was registered or after it was revoked.'
    );
  }

  const subtle = getSubtle();
  const aad = buildEnvelopeAad(
    conversationId,
    contextId,
    envelope.senderDeviceId,
    envelope.seqNum
  );
  const convSalt = sha256(encoder.encode(conversationId));

  const ephPub = base64ToBytes(wrapped.ephemeralPubB64);
  const localIdPriv = base64ToBytes(localDevice.identityDhPriv);
  let matchedSpkPriv = localDevice.signedPrekeyPriv;
  if (wrapped.spkId && wrapped.spkId !== localDevice.signedPrekeyId) {
    const prev = (localDevice.previousSignedPrekeys ?? []).find((p) => p.id === wrapped.spkId);
    if (prev) {
      matchedSpkPriv = prev.privKey;
    }
  }
  const localSpkPriv = base64ToBytes(matchedSpkPriv);
  const senderIdPub = base64ToBytes(senderDevice.identityDhPub);

  const ss1 = x25519.getSharedSecret(localIdPriv, ephPub);
  const ss2 = x25519.getSharedSecret(localSpkPriv, ephPub);
  const ss3 = x25519.getSharedSecret(localSpkPriv, senderIdPub);
  const ikm = concatBytes(ss1, ss2, ss3);

  const kwkBytes = hkdf(
    sha256,
    ikm,
    convSalt,
    encoder.encode(`FINDIGO_WRAP_V1|${localDevice.deviceId}|${envelope.senderDeviceId}`),
    32
  );
  const kwk = await subtle.importKey('raw', toArrayBufferView(kwkBytes), { name: 'AES-GCM' }, false, ['decrypt']);

  const cekBuf = await subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: base64ToBytes(wrapped.keyIvB64),
      additionalData: aad,
    },
    kwk,
    base64ToBytes(wrapped.wrappedKeyB64)
  );

  const cekKey = await subtle.importKey(
    'raw',
    toArrayBufferView(new Uint8Array(cekBuf)),
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  );

  const plaintextBuf = await subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: base64ToBytes(envelope.ivB64),
      additionalData: aad,
    },
    cekKey,
    base64ToBytes(envelope.ciphertextB64)
  );

  const parsed = JSON.parse(decoder.decode(new Uint8Array(plaintextBuf))) as T;
  return {
    payload: parsed,
    signatureVerified: true,
  };
}

export async function encryptAttachmentBytes(rawBytes: Uint8Array): Promise<{
  ciphertextB64: string;
  fileKeyB64: string;
  fileIvB64: string;
}> {
  const subtle = getSubtle();
  const fileKey = getRandomBytes(32);
  const fileIv = getRandomBytes(12);
  const key = await subtle.importKey('raw', fileKey, { name: 'AES-GCM' }, false, ['encrypt']);
  const encryptedBuf = await subtle.encrypt(
    { name: 'AES-GCM', iv: fileIv },
    key,
    toArrayBufferView(rawBytes)
  );
  return {
    ciphertextB64: bytesToBase64(new Uint8Array(encryptedBuf)),
    fileKeyB64: bytesToBase64(fileKey),
    fileIvB64: bytesToBase64(fileIv),
  };
}

export async function decryptAttachmentBytes(
  ciphertextBytes: Uint8Array,
  fileKeyB64: string,
  fileIvB64: string
): Promise<Uint8Array<ArrayBuffer>> {
  const subtle = getSubtle();
  const key = await subtle.importKey('raw', base64ToBytes(fileKeyB64), { name: 'AES-GCM' }, false, ['decrypt']);
  const decryptedBuf = await subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(fileIvB64) },
    key,
    toArrayBufferView(ciphertextBytes)
  );
  return toArrayBufferView(new Uint8Array(decryptedBuf));
}
