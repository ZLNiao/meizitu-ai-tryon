export const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const DEFAULT_MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export function validateImageFile(file, maxBytes = DEFAULT_MAX_IMAGE_BYTES) {
  if (!file || typeof file.type !== 'string' || typeof file.size !== 'number') {
    return { ok: false, error: 'Missing image file.' };
  }
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    return { ok: false, error: 'Only JPEG, PNG, and WebP images are accepted.' };
  }
  if (file.size <= 0 || file.size > maxBytes) {
    return { ok: false, error: `Image must be between 1 byte and ${maxBytes} bytes.` };
  }
  return { ok: true };
}

export function validateTryOnFiles(person, garments, maxBytes = DEFAULT_MAX_IMAGE_BYTES) {
  const personResult = validateImageFile(person, maxBytes);
  if (!personResult.ok) return { ok: false, error: `Person photo: ${personResult.error}` };
  if (!Array.isArray(garments) || garments.length < 1 || garments.length > 2) {
    return { ok: false, error: 'Upload one or two garment reference images.' };
  }
  for (const [index, garment] of garments.entries()) {
    const result = validateImageFile(garment, maxBytes);
    if (!result.ok) return { ok: false, error: `Garment image ${index + 1}: ${result.error}` };
  }
  return { ok: true };
}
