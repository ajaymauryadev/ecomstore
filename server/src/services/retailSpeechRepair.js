import { normalizeCommand } from './retailCommand.parser.js';
import { interpretRetail } from './retailUnderstanding.js';
import { exactCatalogMatches, resolveCandidates, weakSpokenMatch } from './retailRetrieval.js';
import { translateProductNames } from './retailIntentProvider.js';

// Compare the whole order outside product spans, including recipients, units,
// negation and separators. No alternate transcript is submitted for execution.
function frame(text, action) {
  let rest = ' ' + normalizeCommand(text) + ' ';
  const parts = [];
  for (const { productText, ...measure } of action.items) {
    const label = normalizeCommand(productText);
    const at = rest.indexOf(' ' + label + ' ');
    if (at < 0) return null;
    parts.push([rest.slice(0, at), measure]);
    rest = rest.slice(at + label.length + 1);
  }
  return JSON.stringify([action.targetName, parts, rest]);
}

function corroborate(text, action, alternatives, weak, products) {
  if (!alternatives.length || alternatives.length > 2 || !weak.size) return [];
  const original = frame(text, action);
  if (!original) return [];
  const agreed = new Set(weak.keys());
  for (const transcript of alternatives) {
    if (typeof transcript !== 'string' || transcript.length > 80 || /\p{N}[:-]\p{N}/u.test(transcript)) return [];
    const other = interpretRetail(transcript);
    if (other.status !== 'proposal' || other.action.kind !== 'add_items' ||
        frame(transcript, other.action) !== original) return [];
    const labels = new Map();
    for (const [i, item] of other.action.items.entries()) {
      if (item.productText === action.items[i].productText) continue;
      if (!weak.has(i)) return [];
      labels.set(item.productText, [item.productText]);
    }
    const matches = exactCatalogMatches(other.action.items, products, labels);
    for (const i of agreed) {
      const candidate = resolveCandidates(matches[i]).candidate;
      const { row } = weak.get(i);
      if (candidate?.id !== row.id || candidate.productId !== row.productId) agreed.delete(i);
    }
  }
  return [...agreed];
}

// Reuse one translation call for all remaining uncertain labels. Only the
// current bill can supply a hint. A hint narrows the accepted answer to one ID.
export async function repairAdditions({ text, action, alternatives, products, matches, recentItem, learned, suggestions }) {
  const { items } = action;
  const uncertain = i => !action.productSelections?.[i] && (!matches[i].length || matches[i][0].score > 1);
  const weak = new Map();
  for (const [i, item] of items.entries()) {
    if (!uncertain(i)) continue;
    const evidence = weakSpokenMatch(item, matches[i], products);
    if (evidence) weak.set(i, evidence);
  }
  const corrected = new Set();
  for (const i of corroborate(text, action, alternatives, weak, products)) {
    const { row } = weak.get(i);
    matches[i] = [{ ...row, score: 1 }];
    corrected.add(row.name);
  }
  // Do not let a second model decision override disagreement about a weak
  // product, the recipient or the quantity. Keep the existing clarification.
  if (alternatives.length && [...weak.keys()].some(uncertain)) return [...corrected];
  if (learned?.size && !alternatives.length) {
    const reuse = new Map();
    for (const [i, item] of items.entries()) {
      const known = learned.get(item.productText);
      if (uncertain(i) && known?.until > Date.now() && known.kind === item.kind && known.dimension === item.dimension)
        reuse.set(item.productText, known.terms);
    }
    if (reuse.size) {
      const rows = exactCatalogMatches(items, products, reuse);
      for (const [i, item] of items.entries()) {
        const known = learned.get(item.productText);
        const candidate = resolveCandidates(rows[i]).candidate;
        if (!uncertain(i) || !candidate || known?.kind !== item.kind || known.dimension !== item.dimension ||
            candidate.id !== known.id || candidate.productId !== known.productId) continue;
        matches[i] = rows[i];
        corrected.add(candidate.name);
      }
    }
  }
  const names = [...new Set(items.filter((_, i) => uncertain(i)).map(item => item.productText))];
  if (!names.length) return [...corrected];
  const hints = [];
  const expected = new Map();
  if (action.targetName === 'context' && recentItem) {
    for (const [i, { row, labels }] of weak) {
      if (!uncertain(i) || row.id !== recentItem.variantId) continue;
      hints.push({ heard: items[i].productText, recent: row.name.slice(0, 80), similar: labels[0].slice(0, 80) });
      expected.set(i, row);
    }
  }
  const translations = await translateProductNames(names, hints).catch(error => {
    if (items.some((_, i) => uncertain(i) && !matches[i].length)) throw error;
    return null;
  });
  if (translations) {
    const translated = exactCatalogMatches(items, products, translations);
    for (const [i, rows] of translated.entries()) {
      if (!rows.length || !uncertain(i)) continue;
      const candidate = resolveCandidates(rows).candidate;
      const hint = expected.get(i);
      if (hint && (candidate?.id !== hint.id || candidate.productId !== hint.productId)) continue;
      matches[i] = rows;
      if (candidate) {
        corrected.add(candidate.name);
        const { productText, kind, dimension } = items[i];
        if (!hint && !alternatives.length && !items[i].sizeHint)
          suggestions?.set(productText, { terms: translations.get(productText), id: candidate.id,
            productId: candidate.productId, kind, dimension, until: Date.now() + 300000 });
      }
    }
  }
  return [...corrected];
}
