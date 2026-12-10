import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from './db.ts';
import {
  getCachedPublicQuery,
  invalidatePublicQueryCache,
  runScheduledRecoveryCleanup,
  setCachedPublicQuery,
} from './jobs.ts';

test('public query cache stores and invalidates entries cleanly', () => {
  setCachedPublicQuery('explore:test', { items: ['a'], total: 1 });
  assert.deepEqual(getCachedPublicQuery('explore:test'), { items: ['a'], total: 1 });
  invalidatePublicQueryCache();
  assert.equal(getCachedPublicQuery('explore:test'), null);
});

test('runScheduledRecoveryCleanup purges public visibility & search index for FOUND items while preserving owner recovery record', () => {
  const userId = `test-user-${crypto.randomUUID()}`;
  const itemId = `test-item-${crypto.randomUUID()}`;
  const activeItemId = `test-active-${crypto.randomUUID()}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO profiles (id, full_name, email, password_hash, role, contact_preference, is_suspended, created_at)
     VALUES (?, 'Cleanup Tester', ?, 'hash', 'user', 'in_app_only', 0, ?)`
  ).run(userId, `${userId}@test.local`, now);

  try {
    db.prepare(
      `INSERT INTO items (
        id, reference_code, owner_id, report_type, item_name, category, brand,
        primary_color, secondary_color, description, distinctive_features, confidential_attributes,
        image_urls_json, reported_at, approximate_time, general_location, location_type,
        custody_status, contact_method, status, public_visible, found_at, search_index_text,
        is_demo, created_at, updated_at
      ) VALUES (?, 'REC-9901', ?, 'lost', 'Recovered Test Keys', 'Keys', 'Unknown', 'Silver', '',
        'Silver house keys with blue fob found after cleanup test.', '', '', '[]', '2026-12-09',
        '01:00 PM', 'Main Quad', 'Campus', 'owner_seeking', 'in_app_only', 'FOUND', 1, ?, 'recovered test keys silver',
        0, ?, ?)`
    ).run(itemId, userId, now, now, now);

    db.prepare(
      `INSERT INTO items (
        id, reference_code, owner_id, report_type, item_name, category, brand,
        primary_color, secondary_color, description, distinctive_features, confidential_attributes,
        image_urls_json, reported_at, approximate_time, general_location, location_type,
        custody_status, contact_method, status, public_visible, search_index_text,
        is_demo, created_at, updated_at
      ) VALUES (?, 'REC-9902', ?, 'lost', 'Active Lost Bag', 'Bags & Wallets', 'Unknown', 'Black', '',
        'Active lost bag must remain untouched by scheduled cleanup.', '', '', '[]', '2026-12-09',
        '02:00 PM', 'Library', 'Campus', 'owner_seeking', 'in_app_only', 'LOST', 1, 'active lost bag black',
        0, ?, ?)`
    ).run(activeItemId, userId, now, now);

    db.prepare(
      'INSERT INTO recovery_activities (id, item_id, user_id, action, note, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(crypto.randomUUID(), itemId, userId, 'MARKED_FOUND', 'Recovered keys', now);

    const res = runScheduledRecoveryCleanup(Date.now());
    assert.ok(res.cleanedItemIds.includes(itemId), 'FOUND item should be cleaned');
    assert.ok(!res.cleanedItemIds.includes(activeItemId), 'Active LOST item must not be cleaned');

    const cleanedRow = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId)!;
    assert.equal(Number(cleanedRow.public_visible), 0);
    assert.equal(String(cleanedRow.search_index_text), '');
    assert.ok(Boolean(cleanedRow.public_cleaned_at), 'public_cleaned_at should be recorded');
    assert.equal(String(cleanedRow.status), 'FOUND', 'Owner private recovery status preserved');

    const activeRow = db.prepare('SELECT * FROM items WHERE id = ?').get(activeItemId)!;
    assert.equal(Number(activeRow.public_visible), 1);
    assert.equal(String(activeRow.search_index_text), 'active lost bag black');

    const actCount = db.prepare('SELECT COUNT(*) as c FROM recovery_activities WHERE item_id = ?').get(itemId);
    assert.equal(Number(actCount?.c), 1, 'Owner recovery activity history must remain intact');

    // Second run should be idempotent for the cleaned item
    const secondRun = runScheduledRecoveryCleanup(Date.now());
    assert.ok(!secondRun.cleanedItemIds.includes(itemId));
  } finally {
    db.prepare('DELETE FROM audit_logs WHERE entity_id IN (?, ?)').run(itemId, activeItemId);
    db.prepare('DELETE FROM profiles WHERE id = ?').run(userId);
  }
});
