const API_BASE = import.meta.env.VITE_API_URL?.replace('/api/v1', '') || '';

// Preserve stored upload paths and remote/signed image URLs exactly. This only
// adds the configured API origin to a path that already starts with '/'.
export function imageSrc(url) {
  return url?.startsWith('/') ? `${API_BASE}${url}` : url;
}

// Some existing views explicitly normalize every empty value to null; others
// pass it through. Keep that distinction while sharing the URL construction.
export function nullableImageSrc(url) {
  return url ? imageSrc(url) : null;
}
