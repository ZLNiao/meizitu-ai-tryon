import test from 'node:test';
import assert from 'node:assert/strict';
import { validateImageFile, validateTryOnFiles } from '../src/lib/validation.mjs';

function file(type = 'image/png', size = 20) {
  return { type, size };
}

test('accepts JPEG, PNG, and WebP within the configured size limit', () => {
  for (const type of ['image/jpeg', 'image/png', 'image/webp']) {
    assert.deepEqual(validateImageFile(file(type)), { ok: true });
  }
});

test('rejects unsupported types and oversized files', () => {
  assert.equal(validateImageFile(file('image/gif')).ok, false);
  assert.equal(validateImageFile(file('image/png', 100), 50).ok, false);
});

test('requires one person photo and one or two garment images', () => {
  assert.equal(validateTryOnFiles(file(), []).ok, false);
  assert.equal(validateTryOnFiles(file(), [file(), file()]).ok, true);
  assert.equal(validateTryOnFiles(file(), [file(), file(), file()]).ok, false);
});
