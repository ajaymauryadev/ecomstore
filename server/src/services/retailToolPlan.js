// A spoken add followed by a total is one bill write and a read of its saved result.
// Keep the second step outside model output so it cannot become a second write.
const totalSuffix = /\s+(?:और|फिर|and|then)\s+(?:(?:इस|मेरे|current|this)\s+(?:बिल|bill)\s+(?:का|की)\s+)?(?:कुल|टोटल|total)\s+(?:भी\s+)?(?:बताओ|बताइए|बता\s+दो|बोलो|tell\s+me)\s*[।.!]?$/iu;

export function splitAddAndTotal(raw) {
  const match = typeof raw === 'string' && raw.match(totalSuffix);
  if (!match) return { text: raw, readTotal: false };
  const text = raw.slice(0, match.index).trim();
  return text && text.length <= 220 ? { text, readTotal: true } : { text: raw, readTotal: false };
}
