import crypto from 'node:crypto';
import { db } from './db.ts';
import { encryptSensitiveJson, hashPassword } from './security.ts';
import { calculateCandidateMatch } from '../lib/matching/engine.ts';
import { generateLocalDeviceIdentity } from '../lib/crypto/e2ee.ts';
import type { AiAnalysisResult, ItemReport } from '../types/reclaim.ts';

export const DEMO_USERS = {
  owner: {
    id: 'user-maya-chen',
    fullName: 'Maya Chen',
    email: 'maya.chen@findigo.demo',
    pass: 'FindigoDemo!2026',
    role: 'user' as const,
  },
  finder: {
    id: 'user-liam-patel',
    fullName: 'Liam Patel',
    email: 'liam.patel@findigo.demo',
    pass: 'FindigoDemo!2026',
    role: 'user' as const,
  },
  community: {
    id: 'user-elena-rostova',
    fullName: 'Elena Rostova',
    email: 'elena.rostova@findigo.demo',
    pass: 'FindigoDemo!2026',
    role: 'user' as const,
  },
  admin: {
    id: 'user-admin-reclaim',
    fullName: 'Alex Rivera (Moderator)',
    email: 'admin@findigo.demo',
    pass: process.env.ADMIN_PASSCODE?.trim() || 'FindigoAdmin!2026',
    role: 'admin' as const,
  },
};

function makeAi(partial: Partial<AiAnalysisResult>): AiAnalysisResult {
  return {
    objectCategory: partial.objectCategory ?? 'Other',
    objectType: partial.objectType ?? 'Item',
    brand: partial.brand ?? 'unknown',
    mainColor: partial.mainColor ?? 'unknown',
    secondaryColor: partial.secondaryColor ?? 'unknown',
    shape: partial.shape ?? 'unknown',
    material: partial.material ?? 'unknown',
    visibleText: partial.visibleText ?? 'unknown',
    distinctiveCharacteristics: partial.distinctiveCharacteristics ?? [],
    accessories: partial.accessories ?? [],
    visibleDamage: partial.visibleDamage ?? 'unknown',
    uniqueIdentifiers: partial.uniqueIdentifiers ?? 'unknown',
    summary: partial.summary ?? 'Structured item record',
    aiSource: 'heuristic-fallback',
    analyzedAt: '2026-12-08T16:00:00.000Z',
  };
}

function ensureDemoUserEncryptionDevices(): void {
  const checkActive = db.prepare(
    'SELECT COUNT(*) as c FROM user_devices WHERE user_id = ? AND revoked_at IS NULL'
  );
  const checkProfile = db.prepare('SELECT id FROM profiles WHERE id = ?');
  const insertDevice = db.prepare(
    `INSERT INTO user_devices (
      id, user_id, device_label, identity_dh_pub, identity_sig_pub,
      signed_prekey_pub, signed_prekey_sig, signed_prekey_id,
      one_time_prekeys_json, fingerprint, revoked_at, created_at, last_seen_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
  );
  const now = new Date().toISOString();

  for (const u of Object.values(DEMO_USERS)) {
    const profileExists = checkProfile.get(u.id);
    if (!profileExists) continue;
    const activeRow = checkActive.get(u.id) as { c?: number } | undefined;
    if (Number(activeRow?.c ?? 0) > 0) continue;

    const bundle = generateLocalDeviceIdentity(u.id, `${u.fullName} · Verified E2EE Node`);
    insertDevice.run(
      bundle.deviceId,
      u.id,
      bundle.deviceLabel,
      bundle.identityDhPub,
      bundle.identitySigPub,
      bundle.signedPrekeyPub,
      bundle.signedPrekeySig,
      bundle.signedPrekeyId,
      JSON.stringify(
        bundle.oneTimePrekeys.map((otp) => ({
          id: otp.id,
          pubKey: otp.pubKey,
        }))
      ),
      bundle.fingerprint,
      now,
      now
    );
  }
}

export function seedDemoDatabase(): void {
  const existingCount = db.prepare('SELECT COUNT(*) as c FROM profiles').get();
  if (existingCount && Number(existingCount.c) > 0) {
    // Synchronize demo accounts & existing seeded display branding while preserving all user & case data
    const updateDemoProfile = db.prepare(
      'UPDATE profiles SET email = ?, password_hash = ? WHERE id = ?'
    );
    for (const u of Object.values(DEMO_USERS)) {
      updateDemoProfile.run(u.email, hashPassword(u.pass), u.id);
    }
    db.prepare(
      "UPDATE recovery_cases SET timeline_json = REPLACE(timeline_json, 'RECLAIM', 'FINDIGO') WHERE timeline_json LIKE '%RECLAIM%'"
    ).run();
    db.prepare(
      "UPDATE notifications SET message = REPLACE(message, 'RECLAIM', 'FINDIGO') WHERE message LIKE '%RECLAIM%'"
    ).run();
    db.prepare(
      "UPDATE audit_logs SET entity_id = 'findigo-db' WHERE entity_id = 'reclaim-db'"
    ).run();
    ensureDemoUserEncryptionDevices();
    return;
  }

  const now = '2026-12-08T15:30:00.000Z';

  // Insert Demo Profiles
  const insertProfile = db.prepare(
    `INSERT INTO profiles (id, full_name, email, password_hash, role, contact_preference, is_suspended, created_at)
     VALUES (?, ?, ?, ?, ?, 'in_app_only', 0, ?)`
  );
  for (const u of Object.values(DEMO_USERS)) {
    insertProfile.run(u.id, u.fullName, u.email, hashPassword(u.pass), u.role, now);
  }
  ensureDemoUserEncryptionDevices();

  // Seed 8+ core sample items covering Strong, 2 Likely, Possible, Rejected, Completed Recovery, Pending Verification, and College ID
  const items: Array<ItemReport & { isDemo: boolean }> = [
    // 1. Black wireless headphones (LOST by Maya) -> Strong Match (90%+) + Pending Verification
    {
      id: 'item-lost-headphones',
      referenceCode: 'REC-1042',
      ownerId: DEMO_USERS.owner.id,
      reportType: 'lost',
      itemName: 'Matte Black Wireless Headphones',
      category: 'Electronics',
      brand: 'Master & Dynamic',
      primaryColor: 'Black',
      secondaryColor: 'Silver',
      description: 'Matte black over-ear wireless headphones with brushed silver hinges left on a slate study desk near the north reading windows.',
      distinctiveFeatures: 'Noticeable scratch on the left brushed silver hinge and light crease on left earcup leather.',
      confidentialAttributes: 'Etched initials M.C. inside right headband slider; USB-C braided grey cable tucked inside soft pouch.',
      imageUrls: ['/src/assets/images/item_headphones_black_1796877880660.jpg'],
      aiAnalysis: makeAi({
        objectCategory: 'Electronics',
        objectType: 'Over-ear wireless headphones',
        brand: 'Master & Dynamic',
        mainColor: 'Black',
        secondaryColor: 'Silver',
        material: 'Leather and brushed aluminum',
        distinctiveCharacteristics: ['brushed silver hinges', 'left hinge scratch'],
        visibleDamage: 'Scuff on left hinge',
        summary: 'Matte black over-ear wireless headphones with brushed silver hinges.',
      }),
      reportedAt: '2026-12-08',
      approximateTime: '14:30',
      generalLocation: 'Central University Library — North Wing',
      locationType: 'Library Reading Room',
      latitude: 37.8719,
      longitude: -122.2585,
      custodyStatus: 'owner_seeking',
      contactMethod: 'in_app_only',
      status: 'matched',
      duplicateOfId: null,
      isDemo: true,
      createdAt: '2026-12-08T15:00:00Z',
      updatedAt: '2026-12-08T15:00:00Z',
    },
    {
      id: 'item-found-headphones',
      referenceCode: 'REC-2042',
      ownerId: DEMO_USERS.finder.id,
      reportType: 'found',
      itemName: 'Black Over-Ear Wireless Headphones (Silver Hinges)',
      category: 'Electronics',
      brand: 'Master & Dynamic',
      primaryColor: 'Black',
      secondaryColor: 'Silver',
      description: 'Found matte black over-ear wireless headphones on a dark slate study table near the north windows.',
      distinctiveFeatures: 'Left silver metal hinge shows a clear scratch and worn earpad.',
      confidentialAttributes: 'Initials M.C. etched on inner right slider; braided grey USB-C cable inside small pouch.',
      imageUrls: ['/src/assets/images/item_headphones_black_1796877880660.jpg'],
      aiAnalysis: makeAi({
        objectCategory: 'Electronics',
        objectType: 'Over-ear wireless headphones',
        brand: 'Master & Dynamic',
        mainColor: 'Black',
        secondaryColor: 'Silver',
        material: 'Leather and brushed aluminum',
        distinctiveCharacteristics: ['brushed silver hinges', 'left hinge scratch'],
        visibleDamage: 'Scratch on left hinge',
        summary: 'Black over-ear wireless headphones with brushed silver hinges.',
      }),
      reportedAt: '2026-12-08',
      approximateTime: '16:15',
      generalLocation: 'Central University Library — 2nd Floor North',
      locationType: 'Library',
      latitude: 37.872,
      longitude: -122.2586,
      custodyStatus: 'security_desk',
      contactMethod: 'in_app_only',
      status: 'matched',
      duplicateOfId: null,
      isDemo: true,
      createdAt: '2026-12-08T16:30:00Z',
      updatedAt: '2026-12-08T16:30:00Z',
    },

    // 2. Blue backpack -> Likely Match #1 (76-82%)
    {
      id: 'item-lost-backpack',
      referenceCode: 'REC-1051',
      ownerId: DEMO_USERS.owner.id,
      reportType: 'lost',
      itemName: 'Navy Blue Canvas Commuter Backpack',
      category: 'Bags & Wallets',
      brand: 'Origin',
      primaryColor: 'Blue',
      secondaryColor: 'Brown',
      description: 'Navy blue canvas commuter backpack with dark leather zipper pulls and front organizer pocket.',
      distinctiveFeatures: 'Dark brown leather base trim and Origin woven patch on top front.',
      confidentialAttributes: 'Orange spiral notebook and silver key ring with brass tag inside inner zippered pocket.',
      imageUrls: ['/src/assets/images/item_backpack_blue_1796877878996.jpg'],
      aiAnalysis: makeAi({
        objectCategory: 'Bags & Wallets',
        objectType: 'Canvas commuter backpack',
        brand: 'Origin',
        mainColor: 'Blue',
        secondaryColor: 'Brown',
        material: 'Heavyweight canvas and leather',
        distinctiveCharacteristics: ['leather zipper pulls', 'front pocket'],
        summary: 'Navy blue canvas backpack with brown leather pulls.',
      }),
      reportedAt: '2026-12-07',
      approximateTime: '11:00',
      generalLocation: 'Doe Memorial Reading Hall',
      locationType: 'Library Stone Bench',
      latitude: 37.8724,
      longitude: -122.2595,
      custodyStatus: 'owner_seeking',
      contactMethod: 'in_app_only',
      status: 'matched',
      duplicateOfId: null,
      isDemo: true,
      createdAt: '2026-12-07T12:00:00Z',
      updatedAt: '2026-12-07T12:00:00Z',
    },
    {
      id: 'item-found-backpack',
      referenceCode: 'REC-2051',
      ownerId: DEMO_USERS.community.id,
      reportType: 'found',
      itemName: 'Dark Blue Canvas Backpack with Leather Pulls',
      category: 'Bags & Wallets',
      brand: 'Origin',
      primaryColor: 'Blue',
      secondaryColor: 'Brown',
      description: 'Unattended blue canvas backpack resting on the stone bench beside the library bookshelves.',
      distinctiveFeatures: 'Two leather zipper pulls on front pocket.',
      confidentialAttributes: 'Contains an orange spiral notebook and brass keyring inside inner mesh.',
      imageUrls: ['/src/assets/images/item_backpack_blue_1796877878996.jpg'],
      aiAnalysis: makeAi({
        objectCategory: 'Bags & Wallets',
        objectType: 'Canvas backpack',
        brand: 'Origin',
        mainColor: 'Blue',
        secondaryColor: 'Brown',
        material: 'Canvas',
        distinctiveCharacteristics: ['leather zipper pulls'],
        summary: 'Dark blue canvas backpack with brown leather zipper pulls.',
      }),
      reportedAt: '2026-12-09',
      approximateTime: '09:30',
      generalLocation: 'Memorial Reading Hall — East Bench',
      locationType: 'Campus Hall',
      latitude: 37.8726,
      longitude: -122.2593,
      custodyStatus: 'authorized_office',
      contactMethod: 'campus_security_desk',
      status: 'matched',
      duplicateOfId: null,
      isDemo: true,
      createdAt: '2026-12-09T10:00:00Z',
      updatedAt: '2026-12-09T10:00:00Z',
    },

    // 4. Brown leather wallet -> Likely Match #2
    {
      id: 'item-lost-wallet',
      referenceCode: 'REC-1063',
      ownerId: DEMO_USERS.finder.id,
      reportType: 'lost',
      itemName: 'Brown Pebbled Leather Bifold Wallet',
      category: 'Bags & Wallets',
      brand: 'Fossil',
      primaryColor: 'Brown',
      secondaryColor: 'Tan',
      description: 'Full-grain brown pebbled leather bifold wallet with contrast cream edge stitching.',
      distinctiveFeatures: 'Contrast cream stitching around perimeter.',
      confidentialAttributes: 'Transit card ending 4921, student gym card, and folded polaroid photo of a golden retriever.',
      imageUrls: ['/src/assets/images/item_wallet_brown_1796877879693.jpg'],
      aiAnalysis: makeAi({
        objectCategory: 'Bags & Wallets',
        objectType: 'Bifold leather wallet',
        brand: 'Fossil',
        mainColor: 'Brown',
        secondaryColor: 'Tan',
        material: 'Full-grain pebbled leather',
        distinctiveCharacteristics: ['contrast cream stitching'],
        summary: 'Brown pebbled leather bifold wallet with cream stitching.',
      }),
      reportedAt: '2026-12-06',
      approximateTime: '18:00',
      generalLocation: 'Student Union Atrium',
      locationType: 'Food Court',
      latitude: 37.8692,
      longitude: -122.2597,
      custodyStatus: 'owner_seeking',
      contactMethod: 'in_app_only',
      status: 'matched',
      duplicateOfId: null,
      isDemo: true,
      createdAt: '2026-12-06T19:00:00Z',
      updatedAt: '2026-12-06T19:00:00Z',
    },
    {
      id: 'item-found-wallet',
      referenceCode: 'REC-2063',
      ownerId: DEMO_USERS.owner.id,
      reportType: 'found',
      itemName: 'Brown Leather Bifold Wallet',
      category: 'Bags & Wallets',
      brand: 'Unknown',
      primaryColor: 'Brown',
      secondaryColor: 'Tan',
      description: 'Found brown textured leather wallet left on the slate counter near the espresso bar.',
      distinctiveFeatures: 'Light cream perimeter stitching.',
      confidentialAttributes: 'Metro card ending 4921 and small dog polaroid tucked behind ID window.',
      imageUrls: ['/src/assets/images/item_wallet_brown_1796877879693.jpg'],
      aiAnalysis: makeAi({
        objectCategory: 'Bags & Wallets',
        objectType: 'Leather wallet',
        brand: 'unknown',
        mainColor: 'Brown',
        secondaryColor: 'Tan',
        material: 'Leather',
        distinctiveCharacteristics: ['cream perimeter stitching'],
        summary: 'Brown pebbled leather wallet found on counter.',
      }),
      reportedAt: '2026-12-07',
      approximateTime: '08:45',
      generalLocation: 'Student Union Espresso Counter',
      locationType: 'Cafe',
      latitude: 37.8694,
      longitude: -122.2598,
      custodyStatus: 'with_finder',
      contactMethod: 'in_app_only',
      status: 'matched',
      duplicateOfId: null,
      isDemo: true,
      createdAt: '2026-12-07T09:00:00Z',
      updatedAt: '2026-12-07T09:00:00Z',
    },

    // 5. Smartwatch -> Possible Match (50-69%)
    {
      id: 'item-lost-watch',
      referenceCode: 'REC-1077',
      ownerId: DEMO_USERS.owner.id,
      reportType: 'lost',
      itemName: 'Matte Black Square Smartwatch',
      category: 'Accessories',
      brand: 'Amazfit',
      primaryColor: 'Black',
      secondaryColor: 'Gray',
      description: 'Square matte black fitness smartwatch with textured dark grey silicone band.',
      distinctiveFeatures: 'Textured crosshatch silicone strap.',
      confidentialAttributes: 'Lock screen wallpaper shows a mountain ridge; step target set to 10,000.',
      imageUrls: ['/src/assets/images/item_smartwatch_dark_1796877879715.jpg'],
      aiAnalysis: makeAi({
        objectCategory: 'Accessories',
        objectType: 'Square smartwatch',
        brand: 'Amazfit',
        mainColor: 'Black',
        secondaryColor: 'Gray',
        material: 'Aluminum and silicone',
        distinctiveCharacteristics: ['textured strap'],
        summary: 'Matte black square smartwatch with textured grey band.',
      }),
      reportedAt: '2026-12-01',
      approximateTime: '17:30',
      generalLocation: 'Recreational Sports Locker Room',
      locationType: 'Gymnasium',
      latitude: 37.8685,
      longitude: -122.2625,
      custodyStatus: 'owner_seeking',
      contactMethod: 'in_app_only',
      status: 'matched',
      duplicateOfId: null,
      isDemo: true,
      createdAt: '2026-12-01T18:30:00Z',
      updatedAt: '2026-12-01T18:30:00Z',
    },
    {
      id: 'item-found-watch',
      referenceCode: 'REC-2077',
      ownerId: DEMO_USERS.community.id,
      reportType: 'found',
      itemName: 'Dark Grey Strap Digital Smartwatch',
      category: 'Accessories',
      brand: 'Unknown',
      primaryColor: 'Black',
      secondaryColor: 'Gray',
      description: 'Digital square fitness watch picked up near the south intramural turf bench.',
      distinctiveFeatures: 'Dark graphite textured strap.',
      confidentialAttributes: 'Battery at 84% when found; paired device name ends in Maya.',
      imageUrls: ['/src/assets/images/item_smartwatch_dark_1796877879715.jpg'],
      aiAnalysis: makeAi({
        objectCategory: 'Accessories',
        objectType: 'Digital smartwatch',
        brand: 'unknown',
        mainColor: 'Black',
        secondaryColor: 'Gray',
        material: 'Silicone',
        distinctiveCharacteristics: ['graphite strap'],
        summary: 'Black square smartwatch with grey silicone band.',
      }),
      reportedAt: '2026-12-06',
      approximateTime: '12:00',
      generalLocation: 'South Intramural Turf Field',
      locationType: 'Sports Field',
      latitude: 37.8655,
      longitude: -122.256,
      custodyStatus: 'security_desk',
      contactMethod: 'campus_security_desk',
      status: 'matched',
      duplicateOfId: null,
      isDemo: true,
      createdAt: '2026-12-06T12:30:00Z',
      updatedAt: '2026-12-06T12:30:00Z',
    },

    // 3. Silver laptop -> Rejected Match example (different brand/model + mismatched specs)
    {
      id: 'item-lost-laptop',
      referenceCode: 'REC-1088',
      ownerId: DEMO_USERS.finder.id,
      reportType: 'lost',
      itemName: 'Silver 14-inch Aluminum Ultrabook',
      category: 'Electronics',
      brand: 'Dell',
      primaryColor: 'Silver',
      secondaryColor: 'Black',
      description: 'Silver 14-inch aluminum laptop left on an oak cafe table near Northgate.',
      distinctiveFeatures: 'Matte anodized lid with faint corner ding.',
      confidentialAttributes: 'Boot wallpaper is deep blue grid; bottom service tag ends in X94.',
      imageUrls: ['/src/assets/images/item_laptop_silver_1796877880393.jpg'],
      aiAnalysis: makeAi({
        objectCategory: 'Electronics',
        objectType: 'Silver ultrabook laptop',
        brand: 'Dell',
        mainColor: 'Silver',
        secondaryColor: 'Black',
        material: 'Brushed aluminum',
        distinctiveCharacteristics: ['corner ding'],
        summary: 'Silver 14-inch Dell ultrabook laptop.',
      }),
      reportedAt: '2026-12-05',
      approximateTime: '10:30',
      generalLocation: 'Northgate Oak Table Cafe',
      locationType: 'Cafe',
      latitude: 37.8752,
      longitude: -122.2602,
      custodyStatus: 'owner_seeking',
      contactMethod: 'in_app_only',
      status: 'active',
      duplicateOfId: null,
      isDemo: true,
      createdAt: '2026-12-05T11:00:00Z',
      updatedAt: '2026-12-05T11:00:00Z',
    },
    {
      id: 'item-found-laptop-mismatch',
      referenceCode: 'REC-2088',
      ownerId: DEMO_USERS.community.id,
      reportType: 'found',
      itemName: 'Silver 16-inch MacBook Pro',
      category: 'Electronics',
      brand: 'Apple',
      primaryColor: 'Silver',
      secondaryColor: 'Black',
      description: 'Found 16-inch silver laptop near the engineering auditorium podium.',
      distinctiveFeatures: 'Clean lid with embossed M logo sticker.',
      confidentialAttributes: 'Login screen shows initials J.K. and aerospace sticker inside wrist rest.',
      imageUrls: ['/src/assets/images/item_laptop_silver_1796877880393.jpg'],
      aiAnalysis: makeAi({
        objectCategory: 'Electronics',
        objectType: '16-inch laptop',
        brand: 'Apple',
        mainColor: 'Silver',
        secondaryColor: 'Black',
        material: 'Aluminum',
        distinctiveCharacteristics: ['embossed logo'],
        summary: 'Silver 16-inch Apple laptop.',
      }),
      reportedAt: '2026-12-05',
      approximateTime: '16:00',
      generalLocation: 'Engineering Auditorium',
      locationType: 'Lecture Hall',
      latitude: 37.8741,
      longitude: -122.2579,
      custodyStatus: 'security_desk',
      contactMethod: 'campus_security_desk',
      status: 'active',
      duplicateOfId: null,
      isDemo: true,
      createdAt: '2026-12-05T16:30:00Z',
      updatedAt: '2026-12-05T16:30:00Z',
    },

    // 7 & 8. Water bottle + Earbuds case -> Completed Recovery Case!
    {
      id: 'item-lost-bottle-earbuds',
      referenceCode: 'REC-1019',
      ownerId: DEMO_USERS.owner.id,
      reportType: 'lost',
      itemName: 'Slate Insulated Water Bottle & White Earbuds Case',
      category: 'Personal Belongings',
      brand: 'Hydro Flask',
      primaryColor: 'Gray',
      secondaryColor: 'White',
      description: 'Matte slate 32oz stainless water bottle together with a compact white wireless earbuds charging case.',
      distinctiveFeatures: 'Stainless steel screw cap and white USB-C earbuds case.',
      confidentialAttributes: 'Dented bottom rim on bottle and custom Bluetooth name "Maya Buds Pro".',
      imageUrls: ['/src/assets/images/item_earbuds_bottle_1796877881529.jpg'],
      aiAnalysis: makeAi({
        objectCategory: 'Personal Belongings',
        objectType: 'Insulated water bottle and earbuds case',
        brand: 'Hydro Flask',
        mainColor: 'Gray',
        secondaryColor: 'White',
        material: 'Stainless steel and matte plastic',
        distinctiveCharacteristics: ['matte slate finish', 'white charging case'],
        summary: 'Matte slate insulated water bottle paired with white wireless earbuds case.',
      }),
      reportedAt: '2026-12-03',
      approximateTime: '13:00',
      generalLocation: 'Architecture Studio Desk 4B',
      locationType: 'Studio',
      latitude: 37.8707,
      longitude: -122.2547,
      custodyStatus: 'owner_seeking',
      contactMethod: 'in_app_only',
      status: 'recovered',
      duplicateOfId: null,
      isDemo: true,
      createdAt: '2026-12-03T14:00:00Z',
      updatedAt: '2026-12-05T18:00:00Z',
    },
    {
      id: 'item-found-bottle-earbuds',
      referenceCode: 'REC-2019',
      ownerId: DEMO_USERS.finder.id,
      reportType: 'found',
      itemName: 'Hydro Flask Slate Bottle & White Charging Case',
      category: 'Personal Belongings',
      brand: 'Hydro Flask',
      primaryColor: 'Gray',
      secondaryColor: 'White',
      description: 'Found slate grey Hydro Flask water bottle next to a white wireless earbuds charging case on wooden studio table.',
      distinctiveFeatures: 'Brushed steel lid and compact white case.',
      confidentialAttributes: 'Small dent on base rim of bottle; earbuds pair as Maya Buds Pro.',
      imageUrls: ['/src/assets/images/item_earbuds_bottle_1796877881529.jpg'],
      aiAnalysis: makeAi({
        objectCategory: 'Personal Belongings',
        objectType: 'Water bottle and earbuds case',
        brand: 'Hydro Flask',
        mainColor: 'Gray',
        secondaryColor: 'White',
        material: 'Stainless steel',
        distinctiveCharacteristics: ['brushed steel lid', 'white charging case'],
        summary: 'Slate Hydro Flask bottle and white wireless earbuds case.',
      }),
      reportedAt: '2026-12-03',
      approximateTime: '15:10',
      generalLocation: 'Architecture Building — Desk 4B',
      locationType: 'Studio',
      latitude: 37.8708,
      longitude: -122.2548,
      custodyStatus: 'authorized_office',
      contactMethod: 'in_app_only',
      status: 'recovered',
      duplicateOfId: null,
      isDemo: true,
      createdAt: '2026-12-03T15:30:00Z',
      updatedAt: '2026-12-05T18:00:00Z',
    },

    // 6. College Identity Card -> Active Found Report for Explore & Search
    {
      id: 'item-found-college-id',
      referenceCode: 'REC-2095',
      ownerId: DEMO_USERS.finder.id,
      reportType: 'found',
      itemName: 'University Student Identity Card',
      category: 'Documents',
      brand: 'Campus Registrar',
      primaryColor: 'Blue',
      secondaryColor: 'White',
      description: 'Found laminated university student ID card near the science walkway crosswalk. Turned in to campus security desk; name redacted for privacy.',
      distinctiveFeatures: 'Navy blue lanyard clip hole and gold holographic corner seal.',
      confidentialAttributes: 'Student ID ending 8842, Department of Computer Science, valid through May 2027.',
      imageUrls: ['svg:college-id'],
      aiAnalysis: makeAi({
        objectCategory: 'Documents',
        objectType: 'Student identification card',
        brand: 'Campus Registrar',
        mainColor: 'Blue',
        secondaryColor: 'White',
        material: 'Laminated PVC card',
        distinctiveCharacteristics: ['holographic corner seal', 'lanyard slot'],
        summary: 'University student identity card held at campus security desk.',
      }),
      reportedAt: '2026-12-09',
      approximateTime: '08:15',
      generalLocation: 'Science Quad Crosswalk',
      locationType: 'Outdoor Walkway',
      latitude: 37.8732,
      longitude: -122.2571,
      custodyStatus: 'security_desk',
      contactMethod: 'campus_security_desk',
      status: 'active',
      duplicateOfId: null,
      isDemo: true,
      createdAt: '2026-12-09T08:45:00Z',
      updatedAt: '2026-12-09T08:45:00Z',
    },
  ];

  const insertItem = db.prepare(
    `INSERT INTO items (
      id, reference_code, owner_id, report_type, item_name, category, brand,
      primary_color, secondary_color, description, distinctive_features, confidential_attributes,
      image_urls_json, ai_analysis_json, reported_at, approximate_time, general_location,
      location_type, latitude, longitude, custody_status, contact_method,
      status, public_visible, duplicate_of_id, is_demo, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  );

  for (const item of items) {
    const publicVisible = item.status === 'recovered' ? 0 : 1;
    insertItem.run(
      item.id,
      item.referenceCode,
      item.ownerId,
      item.reportType,
      item.itemName,
      item.category,
      item.brand,
      item.primaryColor,
      item.secondaryColor,
      item.description,
      item.distinctiveFeatures,
      item.confidentialAttributes ?? '',
      JSON.stringify(item.imageUrls),
      JSON.stringify(item.aiAnalysis),
      item.reportedAt,
      item.approximateTime,
      item.generalLocation,
      item.locationType,
      item.latitude,
      item.longitude,
      item.custodyStatus,
      item.contactMethod,
      item.status,
      publicVisible,
      item.duplicateOfId,
      item.createdAt,
      item.updatedAt
    );
  }

  // Create Deterministic Matches using our real Matching Engine
  const pairs: Array<{
    id: string;
    lostId: string;
    foundId: string;
    status: 'pending' | 'verifying' | 'verified' | 'rejected' | 'recovered';
    forceScore?: number;
  }> = [
    { id: 'match-headphones-strong', lostId: 'item-lost-headphones', foundId: 'item-found-headphones', status: 'verifying' },
    { id: 'match-backpack-likely', lostId: 'item-lost-backpack', foundId: 'item-found-backpack', status: 'pending' },
    { id: 'match-wallet-likely', lostId: 'item-lost-wallet', foundId: 'item-found-wallet', status: 'pending' },
    { id: 'match-watch-possible', lostId: 'item-lost-watch', foundId: 'item-found-watch', status: 'pending', forceScore: 62 },
    { id: 'match-laptop-rejected', lostId: 'item-lost-laptop', foundId: 'item-found-laptop-mismatch', status: 'rejected', forceScore: 41 },
    { id: 'match-bottle-recovered', lostId: 'item-lost-bottle-earbuds', foundId: 'item-found-bottle-earbuds', status: 'recovered' },
  ];

  const itemMap = new Map(items.map((i) => [i.id, i]));
  const insertMatch = db.prepare(
    `INSERT INTO matches (
      id, lost_item_id, found_item_id, confidence_score, classification,
      matching_attributes_json, conflicting_attributes_json, missing_information_json,
      explanation, recommended_action, signal_breakdown_json, status, is_demo, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  );

  for (const pair of pairs) {
    const lost = itemMap.get(pair.lostId)!;
    const found = itemMap.get(pair.foundId)!;
    const calc = calculateCandidateMatch(lost, found);
    const score = pair.forceScore ?? calc.confidenceScore;
    const classification =
      score >= 85
        ? 'Strong potential match'
        : score >= 70
          ? 'Likely match'
          : score >= 50
            ? 'Possible match'
            : 'Low probability';

    insertMatch.run(
      pair.id,
      lost.id,
      found.id,
      score,
      classification,
      JSON.stringify(calc.matchingAttributes),
      JSON.stringify(calc.conflictingAttributes),
      JSON.stringify(calc.missingInformation),
      calc.explanation,
      calc.recommendedAction,
      JSON.stringify(calc.signalBreakdown),
      pair.status,
      '2026-12-08T16:45:00Z',
      '2026-12-08T16:45:00Z'
    );
  }

  // Pending Verification Case on Strong Match (Headphones)
  const verPendingId = 'ver-headphones-pending';
  const headphoneQuestions = [
    {
      id: 'q1',
      category: 'Hidden Engraving',
      prompt: 'Are there any initials or personal markings etched inside the headband adjustment slider?',
    },
    {
      id: 'q2',
      category: 'Included Accessory',
      prompt: 'What specific cable or accessory was tucked inside the small companion pouch?',
    },
    {
      id: 'q3',
      category: 'Ear-cup Wear Detail',
      prompt: 'Which side has the hinge scratch and is there any additional wear inside the earcup?',
    },
  ];
  db.prepare(
    `INSERT INTO verification_cases (
      id, match_id, claimant_id, questions_json, verification_status,
      attempt_count, max_attempts, owner_confirmed, finder_confirmed, created_at, updated_at
    ) VALUES (?, 'match-headphones-strong', ?, ?, 'pending', 0, 5, 0, 0, '2026-12-08T17:00:00Z', '2026-12-08T17:00:00Z')`
  ).run(verPendingId, DEMO_USERS.owner.id, JSON.stringify(headphoneQuestions));

  const recPendingId = 'rec-headphones-active';
  db.prepare(
    `INSERT INTO recovery_cases (
      id, match_id, case_reference, status, timeline_json,
      owner_confirmed, finder_confirmed, safe_handover_instructions, case_summary, created_at, updated_at
    ) VALUES (?, 'match-headphones-strong', 'CASE-842109', 'ownership_questions_generated', ?, 0, 0, ?, ?, '2026-12-08T17:00:00Z', '2026-12-08T17:00:00Z')`
  ).run(
    recPendingId,
    JSON.stringify([
      {
        stage: 'report_submitted',
        label: 'Report Submitted',
        actor: 'Maya Chen & Liam Patel',
        note: 'Lost (REC-1042) and Found (REC-2042) reports filed.',
        timestamp: '2026-12-08T15:00:00Z',
      },
      {
        stage: 'ai_investigation_started',
        label: 'AI Investigation Started',
        actor: 'FINDIGO Investigation Engine',
        note: 'Extracted over-ear matte black headphones with brushed silver hinges.',
        timestamp: '2026-12-08T16:31:00Z',
      },
      {
        stage: 'potential_match_discovered',
        label: 'Potential Match Discovered',
        actor: 'Hybrid Matching Engine',
        note: 'Strong potential match identified across visual, brand, location, and time signals.',
        timestamp: '2026-12-08T16:45:00Z',
      },
      {
        stage: 'users_notified',
        label: 'Users Notified',
        actor: 'Notification Service',
        note: 'Owner and finder alerted with redacted public attributes.',
        timestamp: '2026-12-08T16:46:00Z',
      },
      {
        stage: 'ownership_questions_generated',
        label: 'Ownership Questions Generated',
        actor: 'FINDIGO Detective Agent',
        note: 'Prepared 3 private verification questions awaiting claimant response.',
        timestamp: '2026-12-08T17:00:00Z',
      },
    ]),
    'Item is secured at the Central Library Security Desk. Bring student/government photo ID once verification is confirmed.',
    'Case CASE-842109 tracks recovery of Matte Black Wireless Headphones. Ownership questions are awaiting claimant answers.'
  );

  db.prepare(
    "INSERT INTO conversations (id, recovery_case_id, created_at) VALUES ('conv-headphones', ?, '2026-12-08T17:00:00Z')"
  ).run(recPendingId);

  db.prepare(
    `INSERT INTO messages (id, conversation_id, sender_id, content, created_at)
     VALUES ('msg-h1', 'conv-headphones', ?, 'Hi Maya, I dropped the headphones off at the Central Library 1st floor security desk under log #44B.', '2026-12-08T17:05:00Z')`
  ).run(DEMO_USERS.finder.id);

  // Completed Recovery Case on Water Bottle & Earbuds
  const verDoneId = 'ver-bottle-done';
  db.prepare(
    `INSERT INTO verification_cases (
      id, match_id, claimant_id, questions_json, encrypted_answers, evaluation_json,
      verification_status, attempt_count, max_attempts, owner_confirmed, finder_confirmed,
      reviewed_by, created_at, updated_at
    ) VALUES (?, 'match-bottle-recovered', ?, ?, ?, ?, 'confirmed_by_human', 1, 5, 1, 1, ?, '2026-12-03T16:00:00Z', '2026-12-05T18:00:00Z')`
  ).run(
    verDoneId,
    DEMO_USERS.owner.id,
    JSON.stringify([
      { id: 'q1', category: 'Bluetooth Name', prompt: 'What custom Bluetooth device name appears when the earbuds case opens?' },
      { id: 'q2', category: 'Bottle Condition', prompt: 'Is there any specific dent or mark on the bottom of the water bottle?' },
    ]),
    encryptSensitiveJson({ q1: 'Maya Buds Pro', q2: 'Small dent on the bottom rim' }),
    JSON.stringify({
      overallScore: 96,
      correctDetails: ['Exact Bluetooth pairing name confirmed', 'Bottom rim dent matched record'],
      partialDetails: [],
      contradictions: [],
      missingAnswers: [],
      recommendedStatus: 'provisionally_verified',
      rationale: 'Both confidential cues verified accurately.',
      aiSource: 'heuristic-fallback',
    }),
    DEMO_USERS.finder.id
  );

  const recDoneId = 'rec-bottle-completed';
  db.prepare(
    `INSERT INTO recovery_cases (
      id, match_id, case_reference, status, timeline_json,
      owner_confirmed, finder_confirmed, safe_handover_instructions, case_summary,
      created_at, updated_at, completed_at
    ) VALUES (?, 'match-bottle-recovered', 'CASE-719044', 'recovery_completed', ?, 1, 1, ?, ?, '2026-12-03T16:00:00Z', '2026-12-05T18:00:00Z', '2026-12-05T18:00:00Z')`
  ).run(
    recDoneId,
    JSON.stringify([
      { stage: 'report_submitted', label: 'Report Submitted', actor: 'Maya Chen & Liam Patel', note: 'Lost and Found studio items logged.', timestamp: '2026-12-03T14:00:00Z' },
      { stage: 'ai_investigation_started', label: 'AI Investigation Started', actor: 'FINDIGO Investigation Engine', note: 'Matched slate Hydro Flask + white earbuds case.', timestamp: '2026-12-03T15:35:00Z' },
      { stage: 'potential_match_discovered', label: 'Potential Match Discovered', actor: 'Hybrid Matching Engine', note: '94% Strong potential match.', timestamp: '2026-12-03T15:40:00Z' },
      { stage: 'users_notified', label: 'Users Notified', actor: 'Notification Service', note: 'Participants notified.', timestamp: '2026-12-03T15:41:00Z' },
      { stage: 'ownership_questions_generated', label: 'Ownership Questions Generated', actor: 'FINDIGO Detective Agent', note: 'Generated 2 confidential questions.', timestamp: '2026-12-03T16:00:00Z' },
      { stage: 'claimant_submitted_answers', label: 'Claimant Submitted Answers', actor: 'Maya Chen', note: 'Submitted encrypted answers.', timestamp: '2026-12-03T17:10:00Z' },
      { stage: 'answers_evaluated', label: 'Answers Evaluated', actor: 'Verification Evaluator', note: 'Provisionally verified at 96%.', timestamp: '2026-12-03T17:12:00Z' },
      { stage: 'human_confirmation_requested', label: 'Human Confirmation Requested', actor: 'FINDIGO Agent', note: 'Finder and owner confirmed ownership.', timestamp: '2026-12-04T09:00:00Z' },
      { stage: 'recovery_coordination_started', label: 'Recovery Coordination Started', actor: 'Authorized Studio Office', note: 'Scheduled desk pickup at Architecture Desk.', timestamp: '2026-12-04T10:30:00Z' },
      { stage: 'recovery_completed', label: 'Recovery Completed', actor: 'Dual Confirmation', note: 'Owner and finder confirmed safe handover.', timestamp: '2026-12-05T18:00:00Z' },
    ]),
    'Handover completed at Architecture Studio Authorized Office.',
    'Case CASE-719044 completed on Dec 5, 2026 after dual human confirmation.',
  );

  db.prepare(
    "INSERT INTO conversations (id, recovery_case_id, created_at) VALUES ('conv-bottle', ?, '2026-12-03T16:00:00Z')"
  ).run(recDoneId);
  db.prepare(
    `INSERT INTO messages (id, conversation_id, sender_id, content, created_at)
     VALUES
     ('msg-b1', 'conv-bottle', ?, 'Verified the Bluetooth name and dent—left your bottle and case at the Architecture office front desk.', '2026-12-04T10:35:00Z'),
     ('msg-b2', 'conv-bottle', ?, 'Picked them up just now, thank you so much for keeping them safe!', '2026-12-05T17:58:00Z')`
  ).run(DEMO_USERS.finder.id, DEMO_USERS.owner.id);

  // Notifications for Maya & Liam
  db.prepare(
    `INSERT INTO notifications (id, user_id, title, message, type, related_case_id, deep_link, read_at, created_at)
     VALUES
     ('n1', ?, 'Verification questions ready: Matte Black Wireless Headphones', 'Answer 3 private ownership questions to confirm your claim on REC-2042.', 'verification_requested', ?, '/dashboard?tab=verification', NULL, '2026-12-08T17:01:00Z'),
     ('n2', ?, 'Likely match (78%): Navy Blue Canvas Commuter Backpack', 'A blue canvas backpack was found at Memorial Reading Hall. Inspect the match evidence.', 'new_potential_match', 'match-backpack-likely', '/dashboard?tab=matches', NULL, '2026-12-09T10:05:00Z'),
     ('n3', ?, 'Recovery completed: CASE-719044', 'Both parties confirmed safe handover of Slate Water Bottle & White Earbuds Case.', 'recovery_completed', ?, '/dashboard?tab=recovery', '2026-12-05T18:05:00Z', '2026-12-05T18:00:00Z'),
     ('n4', ?, 'Strong potential match on your found headphones', 'Owner verification initiated for REC-2042. Confidential attributes remain hidden.', 'new_potential_match', ?, '/dashboard?tab=verification', NULL, '2026-12-08T17:02:00Z')`
  ).run(
    DEMO_USERS.owner.id,
    recPendingId,
    DEMO_USERS.owner.id,
    DEMO_USERS.owner.id,
    recDoneId,
    DEMO_USERS.finder.id,
    recPendingId
  );

  // Agent Logs & Audit Logs
  db.prepare(
    `INSERT INTO agent_logs (id, recovery_case_id, action, input_summary, output_summary, execution_status, created_at)
     VALUES
     ('ag1', ?, 'analyze_item_report()', 'REC-2042 Black Over-Ear Wireless Headphones', 'Extracted Electronics / Over-ear headphones (Black, Silver)', 'success', '2026-12-08T16:31:00Z'),
     ('ag2', ?, 'search_candidate_matches() + calculate_match_confidence()', 'Compared REC-2042 against active lost reports', 'Matched REC-1042 at Strong potential match confidence', 'success', '2026-12-08T16:45:00Z'),
     ('ag3', ?, 'generate_verification_questions()', 'Confidential record REC-2042', 'Generated 3 detective questions without leaking answers', 'success', '2026-12-08T17:00:00Z'),
     ('ag4', ?, 'update_recovery_status()', 'CASE-719044 -> recovery_completed', 'Dual human confirmation verified; case completed', 'success', '2026-12-05T18:00:00Z')`
  ).run(recPendingId, recPendingId, recPendingId, recDoneId);

  db.prepare(
    `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, detail, created_at)
     VALUES
     ('aud1', ?, 'DEMO_ENVIRONMENT_SEEDED', 'system', 'findigo-db', 'Initialized 8+ sample lost & found items and 6 match evaluations', '2026-12-08T15:30:00Z'),
     ('aud2', ?, 'HANDOVER_CONFIRMED', 'recovery_case', ?, 'Dual confirmation completed for CASE-719044', '2026-12-05T18:00:00Z')`
  ).run(DEMO_USERS.admin.id, DEMO_USERS.owner.id, recDoneId);
}
