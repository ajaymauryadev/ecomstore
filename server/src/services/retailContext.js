import { normalizeCommand, parseRetailNumber } from './retailCommand.parser.js';
import { parseBaseQuantity } from '../utils/measurement.js';

const ttl = 5 * 60_000;
const itemEdits = new Set(['add_items', 'set_item_quantity', 'replace_item', 'add_relative', 'edit_draft']);
const valueOf = (line) => {
  if (line.qty) return { value: line.qty, unit: 'pieces' };
  if (line.amountMinor) return { value: line.amountMinor / 100, unit: 'INR' };
  return line.view?.measurement?.dimension === 'mass' ?
    { value: line.quantityBase / 1e6, unit: 'kg' } : { value: line.quantityBase / 1000, unit: 'liter' };
};

export function proposedTurn(action, utteranceId, bill) {
  const variantId = itemEdits.has(action.kind) ?
    action.resolvedItems?.at(-1)?.variantId || bill?.lines.find((line) => line.lineId === action.lineId)?.variantId : null;
  const turn = { kind: action.kind, utteranceId, variantId: variantId ? String(variantId) : undefined, at: new Date() };
  if (variantId && action.kind === 'add_items' && action.items?.length === 1) {
    const { kind, quantity, unit, dimension, amountMinor } = action.items[0];
    turn.addition = { key: utteranceId, kind, quantity, unit, dimension, amountMinor };
  }
  return turn;
}

// Promote a proposal only if the server's newest committed bill action proves it succeeded.
// This reuses the normal bill read and avoids another write after an inventory transaction.
export function refreshTurns(state, bill, changed, now = Date.now()) {
  const lines = bill?.lines || [];
  const action = state.recentAction;
  const committed = bill?.actions?.at(-1);
  const sameBill = bill && String(state.activeBillId) === String(bill._id);
  const fresh = (turn) => turn?.at && now - new Date(turn.at).getTime() < ttl;
  const applied = changed && fresh(action) && action.variantId && committed?.key === action.utteranceId &&
    committed.version === bill?.version;
  const matches = applied ? lines.filter((line) => String(line.variantId) === action.variantId) : [];
  const line = matches.length === 1 ? matches[0] : null;
  const failed = !changed && action?.variantId;
  const keep = sameBill && !failed && (!changed || line && bill.version === state.billVersion + 1);
  const turns = keep ? (state.turns || []).filter((turn) => fresh(turn) &&
    lines.some((row) => row.lineId === turn.lineId && String(row.variantId) === turn.variantId)) : [];
  if (line) turns.push({ kind: action.kind, lineId: line.lineId, variantId: action.variantId,
    ...valueOf(line), at: action.at, addition: action.addition });
  state.turns = turns.slice(-4);
  const focus = line || lines.find((row) => row.lineId === turns.at(-1)?.lineId) ||
    (lines.length === 1 && !state.activeBillId && !action?.utteranceId ? lines[0] : null);
  if (focus && !state.turns.length) {
    state.turns = [{ kind: 'single_line', lineId: focus.lineId, variantId: String(focus.variantId),
      ...valueOf(focus), at: new Date(now) }];
  }
  state.recentItem = focus ? { lineId: focus.lineId, variantId: String(focus.variantId) } : undefined;
  if (changed) state.recentAction = undefined;
}

// Only anonymized active line labels, quantities and committed item changes reach the model.
export function modelContext(bill, state) {
  const rows = bill?.lines || [];
  const focus = rows.find((line) => line.lineId === state.recentItem?.lineId);
  const earlier = [...(state.turns || [])].reverse().find((turn) => turn.lineId !== focus?.lineId);
  const prior = rows.find((line) => line.lineId === earlier?.lineId);
  const targets = { focus, prior, first: rows[0], second: rows[1], last: rows.at(-1) };
  const history = state.turns || [];
  const referenced = history.map((turn) => rows.find((line) => line.lineId === turn.lineId));
  const visible = [...new Set([focus, prior, rows.at(-1), ...referenced, ...rows].filter(Boolean))].slice(0, 8);
  const position = (row) => rows.indexOf(row) + 1;
  const label = (text) => String(text || '').replace(/\p{Cc}/gu, ' ').slice(0, 40);
  return { targets, rows, summary: {
    count: rows.length,
    lines: visible.map((line) => ({ row: position(line), name: label(line.view?.name),
      variant: label(line.view?.variantName), ...valueOf(line) })).sort((a, b) => a.row - b.row),
    focus: position(focus) || null, prior: position(prior) || null,
    history: history.map(({ kind, lineId, value, unit }) =>
      ({ kind, row: position(rows.find((line) => line.lineId === lineId)), value, unit })),
  } };
}

// Reference words identify which utterances need context. The model selects the operation.
const references = {
  first: /^(?:पहला|पहले|पहली|pehla|pehle|first)$/u,
  second: /^(?:दूसरा|दूसरे|दूसरी|dusra|doosra|second)$/u,
  last: /^(?:आखिरी|आख़िरी|अंतिम|aakhri|last)$/u,
  prior: /^(?:previous|previously|पिछले|पिछली|पिछला|pichla|pichhle)$/u,
  focus: /^(?:इसे|उसे|इसको|उसको|इसमें|उसमें|इसका|उसका|इसकी|उसकी|यही|वही|इसी|उसी|वहीं|isko|usko|ise|usey|isse|usse|isme|usme|uski|iski|wahi|wohi|usi|isi|that|it|same)$/u,
};
export function referenceIn(text) {
  const words = normalizeCommand(text).split(' ');
  return Object.keys(references).find((key) => words.some((word) => references[key].test(word)));
}

const units = new Map(Object.entries({
  kg: 'kg', kilo: 'kg', 'किलो': 'kg', g: 'gram', gram: 'gram', 'ग्राम': 'gram',
  litre: 'liter', liter: 'liter', 'लीटर': 'liter', ml: 'ml', 'मिलीलीटर': 'ml',
  'रुपये': 'rs', 'रुपए': 'rs', rs: 'rs', rupaye: 'rs', rupees: 'rs',
  'पीस': 'pieces', 'पैकेट': 'pieces', packet: 'pieces', piece: 'pieces', pieces: 'pieces',
}));

export function bindReference(text, decision, context) {
  const { kind } = decision;
  const ref = referenceIn(text);
  const line = context.targets[ref];
  if (!line || !ref || !Number.isInteger(decision.row) || context.rows[decision.row - 1] !== line ||
      !line.lineId || !line.productId || !line.variantId || line.actualQuantityBase) return null;
  const words = normalizeCommand(text).replace(/(\d)(?=[\p{L}])/gu, '$1 ').split(' ');
  if (words.some((word) => Object.entries(references).some(([key, pattern]) => key !== ref && pattern.test(word)))) return null;
  const numbers = words.map((word, index) => ({ index, quantity: parseRetailNumber(word) }))
    .filter(({ index, quantity }) => Number.isFinite(quantity) &&
      !(index === words.length - 1 && ['do', 'दो'].includes(words[index]) &&
        /^(?:kar|कर|बढ़ा|घटा|हटा|निकाल|hata|badha|ghata|दे)$/u.test(words[index - 1])) &&
      !(words[index] === 'one' && referenceIn(words[index - 1])));
  const target = { lineId: line.lineId, modelSelected: true, resolvedItems: [
    { productId: String(line.productId), variantId: String(line.variantId) }] };
  const proposal = (fields) => ({ status: 'proposal', evidence: text, action: { ...target, ...fields } });
  if (kind === 'remove_item') return !numbers.length && !text.includes('₹') &&
      !words.some((word) => units.has(word) || /\d/u.test(word)) ?
    proposal({ kind: 'remove_item' }) : null;
  if (!['set_quantity', 'increase', 'decrease'].includes(kind) || numbers.length !== 1) return null;
  const [{ index, quantity }] = numbers;
  if (quantity <= 0 || quantity > 1000000 ||
      words.some((word, i) => (i !== index && /\d/u.test(word)) || (i !== index + 1 && units.has(word)))) return null;
  const unit = units.get(words[index + 1]);
  const money = unit === 'rs' || text.includes('₹') || /^(?:की|का|के|ki|ka|ke)$/u.test(words[index + 1]);
  const delta = kind === 'increase' ? 1 : kind === 'decrease' ? -1 : 0;
  const next = (old, amount) => delta ? old + delta * amount : amount;
  let value, canonical;
  if (line.qty) {
    if (money || unit && unit !== 'pieces' || !Number.isSafeInteger(quantity) ||
        /(?:kilos?|grams?|litres?|liters?|kgs?|gms?|milliliters?|किलोग्राम|किग्रा|मिलीलीटर|रुपया|rupee|inr)/iu.test(text)) return null;
    value = next(line.qty, quantity);
    canonical = 'pieces';
  } else if (line.amountMinor) {
    if (unit && unit !== 'rs' || !money || !/^\d+(?:\.\d{1,2})?$/.test(String(quantity))) return null;
    value = next(line.amountMinor, Math.round(quantity * 100)) / 100;
    canonical = 'rs';
  } else {
    const measurement = line.view?.measurement;
    if (!unit || !measurement || money) return null;
    let base;
    try { base = parseBaseQuantity(String(quantity), unit, measurement.dimension, measurement.incrementBase); }
    catch { return null; }
    canonical = measurement.dimension === 'mass' ? 'kg' : 'liter';
    value = next(line.quantityBase, base) / (canonical === 'kg' ? 1e6 : 1000);
  }
  return Number.isFinite(value) && value > 0 && value <= (line.qty ? 1000 : 1000000) ?
    proposal({ kind: 'set_item_quantity', quantity: value, unit: canonical }) : null;
}
