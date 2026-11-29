import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

test.each([
  [undefined, ''], ['', ''], ['/api/v1', ''],
  ['https://api.example.test/api/v1', 'https://api.example.test'],
])('retains image URL and empty-value contracts with API base %s', async (api, prefix) => {
  vi.stubEnv('VITE_API_URL', api);
  vi.resetModules();
  const { imageSrc, nullableImageSrc } = await import('./imageSrc');
  for (const value of [undefined, null, '']) {
    expect(imageSrc(value)).toBe(value);
    expect(nullableImageSrc(value)).toBe(null);
  }
  for (const value of [false, 0]) {
    expect(() => imageSrc(value)).toThrow(TypeError);
    expect(nullableImageSrc(value)).toBe(null);
  }
  for (const value of [
    '/uploads/public/tenant/product.webp', '/uploads/tenant/product.webp',
    '//cdn.example.test/product.webp', // preserve the existing leading-slash rule
  ]) {
    expect(imageSrc(value)).toBe(prefix + value);
    expect(nullableImageSrc(value)).toBe(prefix + value);
  }
  for (const value of [
    'https://ik.imagekit.io/shop/public/product.webp?ik-s=signed&ik-t=123',
    'https://cdn.example.test/image.webp?signature=signed',
    'blob:https://shop.example.test/id', 'data:image/png;base64,AA==', 'relative.webp',
  ]) {
    expect(imageSrc(value)).toBe(value);
    expect(nullableImageSrc(value)).toBe(value);
  }
});
