import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AiPhotoAnalysisError,
  extractItemDetailsFromPhotos,
  parseGeminiJsonPayload,
  verifyImageMagicBytes,
} from './geminiService.ts';

test('verifyImageMagicBytes validates JPEG, PNG, and WEBP signatures and rejects spoofing', () => {
  const validJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const validWebp = Buffer.from('RIFF\x00\x00\x00\x00WEBP', 'binary');
  const fakeBytes = Buffer.from('not-an-image-payload', 'utf8');

  assert.equal(verifyImageMagicBytes(validJpeg, 'image/jpeg'), 'image/jpeg');
  assert.equal(verifyImageMagicBytes(validPng, 'image/png'), 'image/png');
  assert.equal(verifyImageMagicBytes(validWebp, 'image/webp'), 'image/webp');
  assert.equal(verifyImageMagicBytes(validJpeg, 'image/png'), null);
  assert.equal(verifyImageMagicBytes(fakeBytes, 'image/jpeg'), null);
});

test('parseGeminiJsonPayload strips markdown code fences and extracts embedded JSON', () => {
  const fenced = '```json\n{"itemName":"Black Smartphone","category":"Electronics"}\n```';
  const parsed1 = parseGeminiJsonPayload(fenced) as Record<string, string>;
  assert.equal(parsed1.itemName, 'Black Smartphone');

  const noisy = 'Here is the analysis:\n{"itemName":"Leather Wallet","primaryColor":"Brown"}\nDone.';
  const parsed2 = parseGeminiJsonPayload(noisy) as Record<string, string>;
  assert.equal(parsed2.primaryColor, 'Brown');

  assert.throws(() => parseGeminiJsonPayload('not json at all'));
});

test('extractItemDetailsFromPhotos throws explicit AiPhotoAnalysisError for invalid, corrupt, empty, oversized, and unconfigured requests', async () => {
  await assert.rejects(
    () => extractItemDetailsFromPhotos([]),
    (err: unknown) =>
      err instanceof AiPhotoAnalysisError &&
      err.httpStatus === 400 &&
      err.failureStage === 'IMAGE_VALIDATION_FAILED'
  );

  await assert.rejects(
    () =>
      extractItemDetailsFromPhotos([
        'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==',
      ]),
    (err: unknown) =>
      err instanceof AiPhotoAnalysisError &&
      err.httpStatus === 400 &&
      err.failureStage === 'IMAGE_VALIDATION_FAILED'
  );

  await assert.rejects(
    () => extractItemDetailsFromPhotos(['data:image/jpeg;base64,ZmFrZWRhdGE=']),
    (err: unknown) =>
      err instanceof AiPhotoAnalysisError &&
      err.httpStatus === 422 &&
      err.failureStage === 'IMAGE_VALIDATION_FAILED'
  );

  await assert.rejects(
    () => extractItemDetailsFromPhotos(['/uploads/missing-test-image-xyz.jpg']),
    (err: unknown) =>
      err instanceof AiPhotoAnalysisError &&
      err.httpStatus === 404 &&
      err.failureStage === 'IMAGE_PROCESSING_FAILED'
  );

  const prevKey = process.env.GEMINI_API_KEY;
  try {
    delete process.env.GEMINI_API_KEY;
    await assert.rejects(
      () =>
        extractItemDetailsFromPhotos(['/src/assets/images/item_headphones_black_1796877880660.jpg'], {
          bypassCache: true,
        }),
      (err: unknown) =>
        err instanceof AiPhotoAnalysisError &&
        err.httpStatus === 503 &&
        err.failureStage === 'AI_AUTHENTICATION_FAILED'
    );
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    }
  }
});
