import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCandidateMatch,
  classifyMatchScore,
  detectPotentialDuplicates,
} from './engine.ts';
import type { ItemReport } from '../../types/reclaim.ts';

function makeItem(overrides: Partial<ItemReport>): ItemReport {
  return {
    id: 'item-1',
    referenceCode: 'REC-1001',
    ownerId: 'user-1',
    reportType: 'lost',
    itemName: 'Matte Black Wireless Headphones',
    category: 'Electronics',
    brand: 'Sony',
    primaryColor: 'Black',
    secondaryColor: 'Silver',
    description: 'Over-ear wireless noise-canceling headphones with silver hinges.',
    distinctiveFeatures: 'Small scratch on left silver hinge, worn earpad leather.',
    confidentialAttributes: 'Initials M.C. etched inside headband slider.',
    imageUrls: [],
    aiAnalysis: {
      objectCategory: 'Electronics',
      objectType: 'Over-ear wireless headphones',
      brand: 'Sony',
      mainColor: 'Black',
      secondaryColor: 'Silver',
      shape: 'Over-ear curved band',
      material: 'Matte plastic and brushed aluminum',
      visibleText: 'unknown',
      distinctiveCharacteristics: ['silver hinge', 'scratch on left cup'],
      accessories: [],
      visibleDamage: 'Minor scuff on left silver hinge',
      uniqueIdentifiers: 'unknown',
      summary: 'Matte black over-ear wireless headphones with silver hinge.',
      aiSource: 'heuristic-fallback',
      analyzedAt: '2026-12-09T12:00:00Z',
    },
    embedding: null,
    reportedAt: '2026-12-08',
    approximateTime: 'Afternoon',
    generalLocation: 'Central University Library',
    locationType: 'Library',
    latitude: 37.8719,
    longitude: -122.2585,
    custodyStatus: 'owner_seeking',
    contactMethod: 'in_app_only',
    status: 'active',
    duplicateOfId: null,
    isDemo: true,
    createdAt: '2026-12-08T14:00:00Z',
    updatedAt: '2026-12-08T14:00:00Z',
    ...overrides,
  };
}

test('classifyMatchScore maps thresholds accurately', () => {
  assert.equal(classifyMatchScore(92), 'Strong potential match');
  assert.equal(classifyMatchScore(85), 'Strong potential match');
  assert.equal(classifyMatchScore(76), 'Likely match');
  assert.equal(classifyMatchScore(70), 'Likely match');
  assert.equal(classifyMatchScore(55), 'Possible match');
  assert.equal(classifyMatchScore(49), 'Low probability');
});

test('strong matching lost and found pair scores >= 85 and never exposes confidential attributes', () => {
  const lost = makeItem({ id: 'lost-1', reportType: 'lost' });
  const found = makeItem({
    id: 'found-1',
    ownerId: 'user-2',
    reportType: 'found',
    itemName: 'Black Wireless Over-Ear Headphones',
    description: 'Found black over-ear wireless headphones with silver hinge near study desks.',
    distinctiveFeatures: 'Left silver hinge has a noticeable scratch.',
    confidentialAttributes: 'Secret sticker on inner left pad',
    reportedAt: '2026-12-08',
    generalLocation: 'Central University Library 2nd Floor',
    latitude: 37.872,
    longitude: -122.2586,
    custodyStatus: 'security_desk',
  });

  const result = calculateCandidateMatch(lost, found);
  assert.ok(result.confidenceScore >= 85, `Expected >=85, got ${result.confidenceScore}`);
  assert.equal(result.classification, 'Strong potential match');
  assert.ok(!result.explanation.includes('Secret sticker'));
  assert.ok(!result.explanation.includes('M.C.'));
});

test('same category alone does NOT produce a high score', () => {
  const lost = makeItem({
    id: 'lost-laptop',
    itemName: 'Silver 14-inch Ultrabook Laptop',
    category: 'Electronics',
    brand: 'Apple',
    primaryColor: 'Silver',
    secondaryColor: 'Black',
    description: 'Closed silver aluminum laptop left at cafe.',
    distinctiveFeatures: 'Mountain sticker on lid',
    aiAnalysis: null,
    reportedAt: '2026-12-01',
    generalLocation: 'Northgate Coffee Roasters',
    latitude: 37.875,
    longitude: -122.26,
  });

  const found = makeItem({
    id: 'found-watch',
    ownerId: 'user-2',
    reportType: 'found',
    itemName: 'Red Wired Gaming Mouse',
    category: 'Electronics',
    brand: 'Logitech',
    primaryColor: 'Red',
    secondaryColor: 'White',
    description: 'Found wired optical mouse near gym bleachers.',
    distinctiveFeatures: 'Missing rubber foot pad',
    aiAnalysis: null,
    reportedAt: '2026-12-09',
    generalLocation: 'South Athletics Stadium',
    latitude: 37.86,
    longitude: -122.24,
  });

  const result = calculateCandidateMatch(lost, found);
  assert.ok(result.confidenceScore < 50, `Expected <50, got ${result.confidenceScore}`);
  assert.equal(result.classification, 'Low probability');
});

test('detectPotentialDuplicates flags similar reports by the same owner', () => {
  const itemA = makeItem({ id: 'a1', ownerId: 'user-1', itemName: 'Navy Blue Canvas Backpack', category: 'Bags & Wallets', primaryColor: 'Blue', description: 'Navy canvas commuter backpack with leather pulls' });
  const itemB = makeItem({ id: 'a2', ownerId: 'user-1', itemName: 'Navy Blue Commuter Backpack', category: 'Bags & Wallets', primaryColor: 'Blue', description: 'Navy canvas backpack with leather zipper pulls' });
  const itemC = makeItem({ id: 'a3', ownerId: 'user-2', itemName: 'Navy Blue Commuter Backpack', category: 'Bags & Wallets', primaryColor: 'Blue', description: 'Navy canvas backpack with leather zipper pulls' });

  const dups = detectPotentialDuplicates(itemA, [itemB, itemC]);
  assert.equal(dups.length, 1);
  assert.equal(dups[0].id, 'a2');
});
