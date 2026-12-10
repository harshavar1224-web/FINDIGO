import { apiRequest } from '../api.ts';
import type { UserDevicePublic } from '../../types/reclaim.ts';
import {
  generateLocalDeviceIdentity,
  rotateLocalDevicePrekeys,
  type LocalDeviceIdentity,
} from './e2ee.ts';

const DB_NAME = 'findigo_e2ee_keystore';
const STORE_NAME = 'device_identities';
const DB_VERSION = 1;

const memoryFallback = new Map<string, LocalDeviceIdentity>();

function openKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'userId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open E2EE keystore'));
  });
}

export async function loadLocalDeviceIdentity(userId: string): Promise<LocalDeviceIdentity | null> {
  if (typeof indexedDB === 'undefined') {
    return memoryFallback.get(userId) ?? null;
  }
  try {
    const db = await openKeyDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(userId);
      getReq.onsuccess = () => resolve((getReq.result as LocalDeviceIdentity | undefined) ?? null);
      getReq.onerror = () => reject(getReq.error);
    });
  } catch {
    return memoryFallback.get(userId) ?? null;
  }
}

export async function saveLocalDeviceIdentity(identity: LocalDeviceIdentity): Promise<void> {
  memoryFallback.set(identity.userId, identity);
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openKeyDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const putReq = store.put(identity);
      putReq.onsuccess = () => resolve();
      putReq.onerror = () => reject(putReq.error);
    });
  } catch {
    // Fallback to memoryFallback already written
  }
}

export async function clearLocalDeviceIdentity(userId: string): Promise<void> {
  memoryFallback.delete(userId);
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openKeyDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(userId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

function getBrowserDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'FINDIGO Client';
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android Browser';
  if (/iPhone|iPad/i.test(ua)) return 'iOS Safari';
  if (/Mac/i.test(ua)) return 'Mac Browser';
  if (/Windows/i.test(ua)) return 'Windows Browser';
  if (/Linux/i.test(ua)) return 'Linux Browser';
  return 'Web Browser';
}

export async function ensureRegisteredLocalDevice(userId: string): Promise<{
  localDevice: LocalDeviceIdentity;
  devices: UserDevicePublic[];
}> {
  if (!userId || typeof userId !== 'string') {
    throw new Error('Secure conversation setup is incomplete.');
  }

  let local = await loadLocalDeviceIdentity(userId);

  const serverRes = await apiRequest<{ devices?: UserDevicePublic[] }>('/api/connect/devices');
  if (!serverRes || !Array.isArray(serverRes.devices)) {
    throw new Error('Unable to load recipient security information. Please try again.');
  }

  const serverDevices = serverRes.devices.filter((d): d is UserDevicePublic => Boolean(d && d.id));
  const activeServerIds = new Set(
    serverDevices.filter((d) => !d.revokedAt).map((d) => d.id)
  );

  // If local keypair does not exist yet or was revoked on server, generate fresh keys and register
  if (!local || !activeServerIds.has(local.deviceId)) {
    local = generateLocalDeviceIdentity(userId, getBrowserDeviceLabel());
    await saveLocalDeviceIdentity(local);

    const regRes = await apiRequest<{ device?: UserDevicePublic; devices?: UserDevicePublic[] }>(
      '/api/connect/devices',
      {
        method: 'POST',
        body: JSON.stringify({
          deviceId: local.deviceId,
          deviceLabel: local.deviceLabel,
          identityDhPub: local.identityDhPub,
          identitySigPub: local.identitySigPub,
          signedPrekeyPub: local.signedPrekeyPub,
          signedPrekeySig: local.signedPrekeySig,
          signedPrekeyId: local.signedPrekeyId,
          oneTimePrekeys: local.oneTimePrekeys.map((o) => ({ id: o.id, pubKey: o.pubKey })),
          fingerprint: local.fingerprint,
        }),
      }
    );

    const registeredDevices = Array.isArray(regRes?.devices)
      ? regRes.devices.filter((d): d is UserDevicePublic => Boolean(d && d.id))
      : regRes?.device
        ? [regRes.device]
        : [];

    if (registeredDevices.filter((d) => !d.revokedAt).length === 0) {
      throw new Error('Secure conversation setup is incomplete.');
    }

    return { localDevice: local, devices: registeredDevices };
  }

  return { localDevice: local, devices: serverDevices };
}

export async function rotateAndSyncDeviceKeys(userId: string): Promise<{
  localDevice: LocalDeviceIdentity;
  devices: UserDevicePublic[];
}> {
  const existing = await loadLocalDeviceIdentity(userId);
  if (!existing) {
    return ensureRegisteredLocalDevice(userId);
  }
  const rotated = rotateLocalDevicePrekeys(existing);
  await saveLocalDeviceIdentity(rotated);
  const res = await apiRequest<{ devices?: UserDevicePublic[] }>('/api/connect/devices/rotate', {
    method: 'POST',
    body: JSON.stringify({
      deviceId: rotated.deviceId,
      signedPrekeyPub: rotated.signedPrekeyPub,
      signedPrekeySig: rotated.signedPrekeySig,
      signedPrekeyId: rotated.signedPrekeyId,
      oneTimePrekeys: rotated.oneTimePrekeys.slice(-10).map((o) => ({ id: o.id, pubKey: o.pubKey })),
    }),
  });
  const updatedDevices = Array.isArray(res?.devices)
    ? res.devices.filter((d): d is UserDevicePublic => Boolean(d && d.id))
    : [];
  return { localDevice: rotated, devices: updatedDevices };
}

export async function incrementDeviceSeq(userId: string): Promise<number> {
  const local = await loadLocalDeviceIdentity(userId);
  if (!local) return 1;
  const seq = local.nextSeqNum;
  await saveLocalDeviceIdentity({ ...local, nextSeqNum: seq + 1 });
  return seq;
}
