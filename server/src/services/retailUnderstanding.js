import { normalizeCommand, parseRetailCommand, RETAIL_NUMBER_PATTERN, parseRetailNumber } from './retailCommand.parser.js';

const wordNumbers = { aadha: .5, adha: .5, paav: .25, pav: .25, dedh: 1.5, sawa: 1.25, sava: 1.25,
  paune: .75, darjan: 12, dozen: 12, 'आधा': .5, 'पाव': .25, 'डेढ़': 1.5, 'सवा': 1.25, 'पौने': .75, 'दर्जन': 12 };
const units = { kilo: ['mass', 'kg'], kg: ['mass', 'kg'], kilogram: ['mass', 'kg'], 'किलो': ['mass', 'kg'],
  gram: ['mass', 'gram'], g: ['mass', 'gram'], 'ग्राम': ['mass', 'gram'], litre: ['volume', 'liter'], liter: ['volume', 'liter'],
  l: ['volume', 'liter'], 'लीटर': ['volume', 'liter'], ml: ['volume', 'mL'], 'मिलीलीटर': ['volume', 'mL'] };
const countUnits = new Set(['piece', 'pieces', 'pc', 'पीस', 'pack', 'packs', 'packet', 'packets', 'पैकेट', 'dozen', 'darjan', 'दर्जन']);
const NUMBER = `(?:${RETAIL_NUMBER_PATTERN}|darjan|dozen|दर्जन)`;
const value = (raw) => wordNumbers[raw] ?? parseRetailNumber(raw);
const validAmount = (n) => Number.isFinite(n) && n > 0 && n <= 1000000;
const proposal = (action, evidence) => ({ status: 'proposal', action, evidence });
const clarify = (question, pending = null) => ({ status: 'clarify', question, pending });
// A fresh amount or measured quantity can mark a boundary even without a pause.
// A bare number is insufficient (pack sizes and product names can contain digits).
const pricedPrefix = NUMBER + '\\s*(?:(?:rupaye|rupees|rs|रुपये|रुपए)?\\s*(?:ka|ke|ki|का|के|की)|' +
  Object.keys(units).join('|') + ')';
const startsPriced = new RegExp('^' + pricedPrefix + '\\s+', 'u');
const nextPriced = new RegExp('\\s+(?=' + pricedPrefix + '(?:\\s|$))', 'u');
const missingProduct = new RegExp('^' + pricedPrefix + '$', 'u');
const countMeasure = new RegExp('^' + NUMBER + '(?:\\s+(?:piece|pieces|pc|पीस|पैकेट|packs?|packets?))?$', 'u');
const recipient = /^(?<name>\p{L}[\p{L}\p{M} ]{0,79}?)\s+(?:ko|को|के लिए|के लिये|ke liye|के बिल में|के बिल मे|ke bill mei?n)\s+(?<order>.+)$/u;
const reservedName = /^(?:context|quick|bill|बिल|इस|उस|इसे|उसे|मेरे|मेरी|मुझे|isko|usko|it|this|that)$/u;
const splitItems = (text) => text.split(/\s*(?:,|\s+aur\s+|\s+और\s+|\s+and\s+)\s*/).filter(Boolean)
  .flatMap(part => startsPriced.test(part) ? part.split(nextPriced) : [part]);
const negation = /(?:^|[^\p{L}\p{M}])(?:मत|ना|न|नहीं|नही|mat|na|nahi|nahin|nhi|no|not|never|don['’]?t|won['’]?t|cannot|without)(?![\p{L}\p{M}])/u;
const questionCue = /(?:^|\s)(?:क्या|कितना|कितनी|कितने|कब|क्यों|कैसे|kya|kitn[aei]|kab|kyun|kaise|how|when|why|what|whether|did|has|if|अगर|agar)(?:\s|$)/u;
const paymentCue = /(?:^|[^\p{L}\p{M}])(?:उधार|udhaar|udhar|credit|pending|बाकी|baaki|baki|payment|पेमेंट|cash|कैश|upi|यूपीआई)(?![\p{L}\p{M}])/u;
const removalCue = /(?:^|\s)(?:हटा\S*|निकाल\S*|रिमूव|डिलीट|hata\S*|nikal\S*|remove|delete|cancel|रद्द)(?:\s|$)/u;
const correction = new RegExp('^(' + NUMBER + ')\\s*(?:रुपये|रुपए|rupaye|rs)?\\s+(?:नहीं|नही|nahi|nahin|nhi|not)\\s+(?:,\\s*)?(' + NUMBER + ')\\s*(?:रुपये|रुपए|rupaye|rs)?\\s+(?:का|के|की|ka|ke|ki)\\s+([\\p{L}\\p{M} ]{1,80})$', 'u');

// Financial intent must cover the whole utterance. Never infer credit from a keyword.
export function pendingMethod(text) {
  if (/[?？]/u.test(text)) return null;
  const phrase = normalizeCommand(text);
  if (/^(?:udhaa?r|उधार)(?:\s+(?:mein |में )?(?:kar ?do|karo|likh do|rakho|कर दो|करो|लिख दो|रखो))?$/u.test(phrase)) return 'credit';
  if (/^(?:pending payment|payment (?:baaki|baki)|पेमेंट बाकी|(?:baaki|baki) rakho|बाकी रखो)$/u.test(phrase)) return 'counter';
  return null;
}

function itemFromClause(clause) {
  // Speech often ends a priced clause with a copula: "दस की मिर्च है".
  // A quantity must already be present; catalog resolution still decides the item.
  const withoutCopula = clause.replace(/\s+(?:है|hai)$/u, '');
  if (withoutCopula !== clause && new RegExp(`^${NUMBER}\\s`, 'u').test(withoutCopula))
    return itemFromClause(withoutCopula);
  const spokenAdd = clause.match(new RegExp(`^([\\p{L}][\\p{L}\\p{M} ]{0,79}?)\\s+(?:add\\s+(?:kar\\s+)?(?:do|dena|karo)|ऐड\\s+कर\\s+दो|जोड़\\s+दो|डाल\\s+दो)\\s+(${NUMBER})\\s*(?:rupaye|rupees|rs|रुपये|रुपए)?\\s*(?:ka|ke|ki|का|के|की)$`, 'u'));
  if (spokenAdd && validAmount(value(spokenAdd[2]))) return { kind: 'amount',
    amountMinor: Math.round(value(spokenAdd[2]) * 100), productText: spokenAdd[1] };
  const trailingAdd = clause.replace(/\s+(?:add\s+(?:kar\s+)?(?:do|dena|karo)|ऐड\s+कर\s+दो|जोड़\s+दो|डाल\s+दो)$/, '');
  if (trailingAdd !== clause) return itemFromClause(trailingAdd);
  const productAmount = clause.match(new RegExp(`^([\\p{L}][\\p{L}\\p{M} ]{1,79}?)\\s+(${NUMBER})\\s*(?:rupaye|rupees|rs|रुपये|रुपए)?\\s*(?:wala|wali|वाला|वाली)$`, 'u'));
  if (productAmount && validAmount(value(productAmount[2]))) return { kind: 'amount',
    amountMinor: Math.round(value(productAmount[2]) * 100), productText: productAmount[1] };
  const amount = clause.match(new RegExp(`^(${NUMBER})\\s*(?:rupaye|rupees|rs|रुपये|रुपए)?\\s*(?:ka|ke|ki|का|के|की)\\s+(.+)$`, 'u'));
  if (amount && validAmount(value(amount[1]))) return { kind: 'amount', amountMinor: Math.round(value(amount[1]) * 100), productText: amount[2] };
  const measured = clause.match(new RegExp(`^(${NUMBER})\\s*(${Object.keys(units).join('|')})\\s+(.+)$`, 'u'));
  if (measured && validAmount(value(measured[1]))) return { kind: 'measured', quantity: value(measured[1]),
    dimension: units[measured[2]][0], unit: units[measured[2]][1], productText: measured[3] };
  const leading = clause.match(new RegExp(`^(${NUMBER})\\s+(.+)$`, 'u'));
  if (!leading || !validAmount(value(leading[1]))) return null;
  let rest = leading[2];
  const first = rest.split(' ')[0];
  if (countUnits.has(first)) rest = rest.slice(first.length).trim();
  const size = rest.match(new RegExp(`^(.+?)\\s+(${NUMBER})\\s*(${Object.keys(units).join('|')})\\s+(.+)$`, 'u'));
  if (size && validAmount(value(size[2]))) return { kind: 'count', quantity: value(leading[1]),
    productText: `${size[1]} ${size[4]}`, sizeHint: { quantity: value(size[2]), unit: units[size[3]][1] } };
  const trailingSize = rest.match(new RegExp(`^(.+?)\\s+(${NUMBER})\\s*(${Object.keys(units).join('|')})$`, 'u'));
  if (trailingSize && validAmount(value(trailingSize[2]))) return { kind: 'count', quantity: value(leading[1]),
    productText: trailingSize[1], sizeHint: { quantity: value(trailingSize[2]), unit: units[trailingSize[3]][1] } };
  return rest ? { kind: 'count', quantity: value(leading[1]), productText: rest } : null;
}

// The provider can point to words, but it cannot choose a bill, quantity or unit.
export function namedAddition({ targetName, remainder }, product, measure) {
  if (!/^\p{L}[\p{L}\p{M} ]{0,79}$/u.test(product) || !remainder.includes(product) ||
      !(missingProduct.test(measure) || countMeasure.test(measure)))
    return null;
  const words = remainder.replace(/\s(?:लिख|डाल|जोड़|दे|कर|likh|daal|dal|kar|de) (?:दो|do)$/u, '').split(' ');
  const tokens = ' ' + remainder + ' ';
  if (!tokens.includes(' ' + product + ' ') || !tokens.includes(' ' + measure + ' ') ||
      words.filter(word => Number.isFinite(value(word)) || /\d/u.test(word)).length !== 1) return null;
  const item = itemFromClause(measure + ' ' + product);
  if (!item || item.productText !== product) return null;
  const outside = tokens.replace(' ' + measure + ' ', ' ').trim().split(' ');
  if (outside.some(word => units[word] || countUnits.has(word) || /^(?:रुपये|रुपए|rs|rupaye|rupees)$/u.test(word)))
    return null;
  return proposal({ kind: 'add_items', targetName, items: [item], modelSelected: true }, remainder);
}

// Only item changes on one open draft are composable. Keep the ordinary item
// list, corrections and checkout on their existing single-operation paths.
const connector = /\s*(?:,|\s+(?:और|aur|and|फिर|phir|then)\s+)\s*/u;
const editCue = /(?:^|\s)(?:set|update|बदलो|बदल|करो|कर दो|kar do|karo|रखो|कर दीजिए)(?:\s|$)/u;
const otherIntent = /(?:^|\s)(?:पेमेंट|नकद|भुगतान|upi|paid|pay|discount|छूट|credit|order|total|कुल|pdf|पीडीएफ|बिल|bill|checkout|final|clear|cancel|hold|undo|quick|सब|सभी|all|price|rate|stock|कीमत|दाम|भाव|रुपया|खाता|के लिए|ke liye|को|ko)(?:\s|$)/u;
const numbersIn = text => text.split(' ').some(word => Number.isFinite(value(word)) || /\d/u.test(word));
const blocked = () => ({ status: 'no_action' });

// Evidence for actions that would otherwise be unsafe to infer (moving a line,
// repeating a quantity, or removing multiple rows). The model still chooses the tool.
export function historyRequest(raw) {
  const text = normalizeCommand(raw);
  if (text.length > 180 || /[?？₹\d]/u.test(text) || negation.test(text) || questionCue.test(text) ||
      paymentCue.test(text.replace(/(?:^| )(?:बाकी|baaki|baki)(?= |$)/gu, ' ')) ||
      /(?:^| )(?:बिल|bill|payment|भुगतान|discount|छूट|cash|pay|रद्द|cancel|नकद|order)(?: |$)/u.test(text)) return null;
  if (removalCue.test(text) && /(?:^| )(?:बाकी|baaki|baki|rest|others)(?: |$)/u.test(text) &&
      /(?:^| )(?:रहने|रख\S*|छोड़\S*|keep|leave|except|rehne|rakho)(?: |$)/u.test(text))
    return { tool: 'keep_only', text };
  if (removalCue.test(text) || numbersIn(text)) return null;
  if (/(?:^| )(?:उतना|उतनी|वही|same|इतना|utna|utni|wahi)(?: |$)/u.test(text) &&
      /(?:^| )(?:और|दोबारा|फिर|more|again|repeat|aur|dobara)(?: |$)/u.test(text))
    return { tool: 'repeat', text };
  const correction = text.match(/(?:^| )(?:ये|यह|वो|वह|इसे|वाला|वाली|ye|yeh|wo|woh) (\p{L}[\p{L}\p{M} ]{0,59}?) (?:का|की|के|ka|ki|ke) (?:था|थी|थे|है|tha|thi|hai)$/u);
  if (correction && !reservedName.test(correction[1]) && !otherIntent.test(correction[1]))
    return { tool: 'move', text: text.replace(' ' + correction[1] + ' ', ' CUSTOMER '), name: correction[1] };
  return null;
}

// Screen unsafe turns before any model sees them. Keep complete item lists, short
// labels, addressed orders and corrections on their dedicated low-latency paths.
export function conversationalInput(raw) {
  const normalized = normalizeCommand(raw);
  const addressed = /^(?:भैया|bhaiya) .+? (?:के|का|की|ke|ka|ki) (?:बिल|bill)(?: |$)/u.test(normalized);
  const text = normalized.replace(addressed ? /^(?:भैया|bhaiya) /u : /^(?:please|प्लीज) /u, '');
  const remove = removalCue.test(text);
  const noLongerWanted = /(?:^| )(?:नहीं|नही|nahi|nahin|nhi) (?:चाहिए|chahiye)(?: |$)/u.test(text);
  if (/[?？]/u.test(raw) || [paymentCue, questionCue].some(re => re.test(text)) ||
      negation.test(text) && !(remove && noLongerWanted) ||
      /(?:^|\s)(?:paid|pay|नकद|भुगतान|discount|छूट|balance|रद्द|cancel|undo|वापस|बकाया)(?:\s|$)/u.test(text)) return null;
  const bill = /(?:^|\s)(?:bill|बिल|billing|बिलिंग)(?:\s|$)/u.test(text);
  const parts = splitItems(text);
  if (parts.length !== 1 && !(remove && noLongerWanted && parts.length === 2 &&
      !removalCue.test(parts[0]) && removalCue.test(parts[1]) && !numbersIn(text)) || text.length > 220) return null;
  if (!bill && (recipient.test(text) || !remove && (countMeasure.test(text) ||
      itemFromClause(text) && text.split(' ').length <= 4))) return null;
  if (!bill && !remove && !numbersIn(text)) return null;
  if (text.split(' ').length <= 2 && !bill) return null;
  return { text, bill, remove };
}

// Quantities always come from the utterance. "दो" after a verb is not a second amount.
export function spokenMeasure(text) {
  const tokens = text.replace(/(?:^| )(?:हटा|निकाल|जोड़|लिख|डाल|कर|दे|बढ़ा|घटा|hata|nikal|kar|de) (?:दो|do)(?= |$)/gu, ' ')
    .split(' ').filter(Boolean);
  const values = tokens.filter(word => Number.isFinite(value(word)) || /\d/u.test(word));
  if (!values.length) return null;
  if (values.length !== 1) return false;
  const start = tokens.indexOf(values[0]);
  const measure = [3, 2, 1].map(length => tokens.slice(start, start + length).join(' '))
    .find(span => missingProduct.test(span) || countMeasure.test(span));
  if (!measure) return false;
  const remaining = tokens.slice(start + measure.split(' ').length);
  if ([...tokens.slice(0, start), ...remaining].some(word => units[word] || countUnits.has(word))) return false;
  const money = /^(?:रुपये|रुपए|rupees|rs|rupaye)$/u.test(remaining[0]) && measure === values[0];
  const item = itemFromClause(measure + (money ? ' का' : '') + ' item');
  if (!item || item.productText !== 'item' || item.kind === 'count' &&
    (!Number.isSafeInteger(item.quantity) || item.quantity > 1000 || /(?:रुपये|रुपए|rupees|rs|rupaye)/u.test(text))) return false;
  return item;
}

export function spokenLabel(raw) {
  if (typeof raw !== 'string' || raw.length > 80 || /[?？₹]/u.test(raw)) return '';
  const label = normalizeCommand(raw);
  if (!/^\p{L}[\p{L}\p{M}-]*(?: \p{L}[\p{L}\p{M}-]*){0,3}$/u.test(label) || numbersIn(label) ||
      [otherIntent, connector, questionCue, paymentCue, negation, editCue, removalCue].some(re => re.test(label))) return '';
  return label;
}
export function draftClauses(raw) {
  if (typeof raw !== 'string' || raw.length > 500) return null;
  const text = normalizeCommand(raw);
  if (!connector.test(text)) return null;
  const parts = text.split(connector).map(part =>
    part.replace(/^(?:बिल से|bill se)\s+(?=.+\s+(?:हटा|निकाल|hata|nikal|remove))/u, '')
      .replace(/\s+(?:को|ko)\s+(?=हटा|निकाल|hata|nikal|remove)/u, ' '));
  if (parts.length < 2 || !parts.some(part => removalCue.test(part) ||
      numbersIn(part.replace(/\s+(?:कर दो|kar do)$/u, '')) &&
      editCue.test(part.replace(/\s+(?:add|ऐड)\s+(?:कर दो|kar do|karo)$/u, '')))) return null;
  if (parts.length > 4 || /[?？]/u.test(raw) || parts.some(part =>
    !part || negation.test(part) || paymentCue.test(part) || questionCue.test(part) || otherIntent.test(part)))
    return blocked();
  const clauses = [];
  for (const part of parts) {
    const action = interpretRetail(part).action;
    const removing = removalCue.test(part);
    if (removing) {
      const label = part.replace(/\s+(?:हटा|निकाल|hata|nikal)\s+(?:दो|do)$/u, '');
      if (numbersIn(label) || /(?:^|\s)(?:रुपये|रुपए|किलो|ग्राम|पीस|kg|kilo|gram|pieces?|rupees|rupaye)(?:\s|$)/u.test(label)) return blocked();
      const product = action?.kind === 'remove_item' ? action.productText : label !== part ? label : null;
      clauses.push({ text: part, role: 'remove', step: product ? { op: 'remove', productText: product } : null });
    } else if (action?.kind === 'set_item_quantity') {
      if (numbersIn(action.productText)) return blocked();
      clauses.push({ text: part, role: 'set', step: { op: 'set', ...action } });
    } else if (action?.kind === 'add_items' && action.targetName === 'context' && action.items.length === 1) {
      const item = action.items[0];
      if (numbersIn(item.productText) || editCue.test(item.productText)) return blocked();
      clauses.push({ text: part, role: 'add', step: { op: 'add', ...item } });
    } else {
      if (!numbersIn(part) || action && action.kind !== 'add_items') return blocked();
      clauses.push({ text: part, role: editCue.test(part) ? 'set' : 'quantity',
        possibleName: action?.targetName, step: null });
    }
  }
  if (clauses.every(clause => clause.role === 'add')) return null;
  return { status: 'draft', clauses };
}

export function bindDraftStep(clause, decision) {
  const product = typeof decision?.product === 'string' ? normalizeCommand(decision.product) : '';
  if (!(decision?.op === clause.role || clause.role === 'quantity' && ['add', 'set'].includes(decision?.op)) ||
      clause.possibleName && !product.split(' ').includes(clause.possibleName) ||
      !/^\p{L}[\p{L}\p{M} ]{0,79}$/u.test(product) ||
      !(' ' + clause.text + ' ').includes(' ' + product + ' ')) return null;
  const { op } = decision;
  if (op === 'remove') return { op, productText: product };
  const tokens = clause.text.split(' ');
  const index = tokens.findIndex(word => Number.isFinite(value(word)) || /^\d/u.test(word));
  if (index < 0) return null;
  const measure = [3, 2, 1].map(n => tokens.slice(index, index + n).join(' '))
    .find(span => missingProduct.test(span) || countMeasure.test(span));
  if (!measure) return null;
  const item = namedAddition({ remainder: clause.text }, product, measure)?.action.items[0];
  if (!item) return null;
  if (op === 'add') return { op, ...item };
  return { op, productText: product, quantity: item.kind === 'amount' ? item.amountMinor / 100 : item.quantity,
    unit: item.kind === 'amount' ? 'rs' : item.unit || 'pieces' };
}

/** Pure, bounded interpretation. Nothing returned here is authorized for execution. */
export function interpretRetail(text, context = {}) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > 500) return clarify('Phir se boliye?');
  const normalized = normalizeCommand(raw).replace(/\bpaune\s+(\d+(?:\.\d+)?)\b/g,
    (_match, n) => Number(n) > 0 ? String(Number(n) - .25) : _match)
    .replace(/पौने\s+(\d+(?:\.\d+)?)/g, (_match, n) => Number(n) > 0 ? String(Number(n) - .25) : _match)
    .replace(new RegExp(`^(?:अब|अभी|ab)\\s+(?=${NUMBER}\\s)`, 'u'), '');
  const pending = context.pending && Date.parse(context.pending.expiresAt) > Date.now() &&
    String(context.pending.billId || '') === String(context.billId || '') && context.pending.billVersion === context.billVersion
    ? context.pending : null;
  if (/^(?:haan|han|yes|ji|hmm|hm|हाँ|हां|जी)$/.test(normalized)) {
    if (!pending || pending.kind === 'spoken_item' || /[?？]/u.test(raw)) return { status: 'no_action' };
    if (pending.kind === 'choice' || pending.subject === 'customer') return clarify(pending.question, pending);
    return proposal({ ...pending.action, confirmedQuestionId: pending.questionId }, raw);
  }
  if (/^(?:nahi|nahin|no|नहीं|नही)$/.test(normalized)) return pending ? { status: 'rejected', questionId: pending.questionId } : { status: 'no_action' };
  // Guard pending replies, the local parser and the model fallback alike.
  const inert = { status: 'no_action' };
  const clausesSpoken = splitItems(normalized);
  const financial = paymentCue.test(normalized);
  const inquiryOnly = /[?？]/u.test(raw) || questionCue.test(normalized);
  if (negation.test(normalized)) {
    if (financial || inquiryOnly || removalCue.test(normalized)) return inert;
    const corrected = normalized.match(correction);
    if (corrected && validAmount(value(corrected[1])) && validAmount(value(corrected[2])) &&
        !negation.test(corrected[3]) && splitItems(corrected[3]).length === 1 &&
        !corrected[3].split(' ').some((word) => Number.isFinite(value(word)))) {
      return proposal({ kind: 'add_items', targetName: 'context', items: [
        { kind: 'amount', amountMinor: Math.round(value(corrected[2]) * 100), productText: corrected[3] }] }, raw);
    }
    // "I don't want X" can only propose a removal, never checkout or addition.
    if (clausesSpoken.length === 1 && /(?:nahi|nahin|nhi|नहीं|नही) (?:chahiye|चाहिए)$/u.test(normalized))
      return { status: 'fallback', allowedKind: 'remove_item' };
    return inert;
  }
  if (/^(?:total|kitna hua|कितना हुआ|bill total)$/.test(normalized)) return proposal({ kind: 'get_bill_total' }, raw);
  const balance = normalized.match(/^(.+?)\s+(?:ka|का)\s+(?:udhar|उधार)\s+(?:kitna|कितना|balance)(?: hai| है)?$/u);
  if (balance) return proposal({ kind: 'customer_balance', customerName: balance[1] }, raw);
  const inquiry = normalized.match(/^(.+?)\s+(?:ka kitna|का कितना|ka bhav|का भाव|price|rate|stock|स्टॉक)$/);
  if (inquiry) return proposal({ kind: 'lookup', productText: inquiry[1] }, raw);
  if (inquiryOnly) return inert;
  if (/^(?:(?:bill|बिल)\s+)?(?:complete|पूरा|final|फाइनल)\s*(?:kar do|karo|कर दो|करो)?\s*(?:(?:aur|और|karke|करके)\s*)?(?:pdf|पीडीएफ)\s*(?:nikalo|निकालो|download|डाउनलोड)?$/.test(normalized))
    return proposal({ kind: 'checkout_request', targetName: 'context', downloadPdf: true }, raw);
  if (clausesSpoken.length > 1 && (financial || removalCue.test(normalized))) return inert;
  const collection = normalized.match(new RegExp(`^(.+?)\\s+(?:ne|ने)\\s+(?:purane|पुराने|udhar|उधार)\\s+(${NUMBER})\\s*(?:rupaye|rs|रुपये)?\\s*(?:diye|दिए|jama|जमा)$`, 'u'));
  if (collection && validAmount(value(collection[2]))) return proposal({ kind: 'debt_collection', customerName: collection[1],
    amountMinor: Math.round(value(collection[2]) * 100) }, raw);
  const cash = normalized.match(new RegExp(`^(${NUMBER})\\s*(?:rupaye|rs|रुपये|रुपए)?\\s*(cash|कैश|upi)\\s*(?:mil gaye|mile|mila|received|मिल गए|मिले|मिला)$`, 'u'));
  if (cash && validAmount(value(cash[1]))) return proposal({ kind: 'payment_received', method: cash[2] === 'upi' ? 'upi' : 'cash',
    attested: cash[2] === 'upi', amountMinor: Math.round(value(cash[1]) * 100) }, raw);
  if (financial) {
    const method = pendingMethod(raw);
    if (!method && /(?:^| )(?:cash|कैश|upi|यूपीआई)(?: |$)/u.test(normalized) &&
        /(?:^| )(?:मिला|मिले|received|mila|mile)(?: |$)/u.test(normalized) && !numbersIn(normalized))
      return clarify('मिली हुई रकम भी बोलें। भुगतान दर्ज नहीं हुआ।');
    return method ? proposal({ kind: 'pending_payment', method, text: normalized }, raw) : inert;
  }
  if (pending?.kind === 'spoken_item') {
    const amount = /(?:रुपये|रुपए|rupaye|rupees|rs)$/u.test(normalized) || raw.startsWith('₹');
    const measure = amount && !missingProduct.test(normalized) ? normalized + ' का' : normalized;
    if (missingProduct.test(measure) || countMeasure.test(measure)) {
      const item = itemFromClause(measure + ' ' + pending.productText);
      if (!item || item.productText !== pending.productText ||
          (item.kind === 'count' ? pending.dimension || !Number.isInteger(item.quantity) :
            !pending.dimension || item.dimension && item.dimension !== pending.dimension)) return clarify(pending.question, pending);
      return proposal({ kind: 'add_items', targetName: 'context', items: [item], confirmedQuestionId: pending.questionId }, raw);
    }
  }
  if (pending?.kind === 'choice') {
    const index = /^(?:pehle wala|first|पहला)$/.test(normalized) ? 0 :
      /^(?:doosra wala|second|दूसरा)$/.test(normalized) ? 1 : -1;
    if (index >= 0 && pending.candidates?.[index]) return proposal({ ...pending.action,
      selectedId: pending.candidates[index].id, confirmedQuestionId: pending.questionId }, raw);
    const named = pending.candidates?.filter((candidate) => [candidate.name, candidate.variant,
      `${candidate.name} ${candidate.variant || ''}`].some((label) => label && normalizeCommand(label) === normalized)) || [];
    if (named.length === 1) return proposal({ ...pending.action,
      selectedId: named[0].id, confirmedQuestionId: pending.questionId }, raw);
    const short = normalized.replace(/\s+(?:wala|wali|वाला|वाली)$/, '');
    if (short.length >= 3) {
      const partial = pending.candidates?.filter((candidate) => [candidate.name, candidate.variant]
        .some((label) => label && normalizeCommand(label).split(' ').includes(short))) || [];
      if (partial.length === 1) return proposal({ ...pending.action,
        selectedId: partial[0].id, confirmedQuestionId: pending.questionId }, raw);
    }
  }
  if (pending?.kind === 'confirm' && pending.subject === 'customer' &&
      pending.candidates?.length === 1 && normalizeCommand(pending.candidates[0].name) === normalized)
    return proposal({ ...pending.action, selectedId: pending.candidates[0].id,
      confirmedQuestionId: pending.questionId }, raw);
  if (pending?.kind === 'quantity') {
    const item = itemFromClause(`${normalized} ${pending.productText}`);
    if (item && item.productText === pending.productText) {
      const items = [...pending.action.items]; items[pending.itemIndex] = item;
      return proposal({ ...pending.action, items, confirmedQuestionId: pending.questionId }, raw);
    }
    return clarify(pending.question, pending);
  }
  // A recorded Whisper collision for "बीस रुपये की ..." must never set a money amount
  // without the cashier confirming the recovered amount and product aloud.
  const misheardTwenty = normalized.match(/^(?:बिस्?\s*रुके|बिसरुपे|बीस्रुके)\s+(?:कि|की)\s+([\p{L}\p{M} ]{2,80})$/u);
  if (misheardTwenty) {
    const productText = misheardTwenty[1].trim();
    const question = `क्या ₹20 की ${productText} जोड़ूँ?`;
    return clarify(question, { kind: 'confirm', subject: 'speech_repair', question,
      action: { kind: 'add_items', targetName: 'context', items: [{ kind: 'amount',
        amountMinor: 2000, productText }] } });
  }
  if (/^(?:cancel|rehne do|रहने दो|रद्द करो)$/.test(normalized)) return { status: 'cancelled' };
  if (/^(?:undo|wapas karo|वापस करो)$/.test(normalized)) return proposal({ kind: 'undo_last_action' }, raw);
  if (/^(?:bill clear kar(?:o|do)|clear bill|बिल क्लियर कर(?:ो| दो))$/.test(normalized))
    return proposal({ kind: 'checkout_request', targetName: 'context' }, raw);
  if (/^(?:(?:bill|बिल)\s+)?(?:complete|पूरा|finish|खत्म)\s*(?:kar do|karo|कर दो|करो)?$/.test(normalized))
    return proposal({ kind: 'checkout_request', targetName: 'context' }, raw);
  if (/^(?:sab hatao|saare item hatao|सब हटाओ|सारे आइटम हटाओ)$/.test(normalized))
    return proposal({ kind: 'clear_draft', explicit: true }, raw);
  if (/^(?:bill cancel karo|cancel bill|बिल रद्द करो)$/.test(normalized))
    return proposal({ kind: 'cancel_bill', explicit: true }, raw);
  if (/^(?:discount hatao|remove discount|छूट हटाओ)$/.test(normalized)) return proposal({ kind: 'remove_discount' }, raw);
  if (/^(?:new sale|naya bill|नया बिल|anonymous sale|quick sale)$/.test(normalized)) return proposal({ kind: 'new_sale', anonymous: true }, raw);
  if (/^(?:bill bana do|bill banao|बिल बना दो|बिल बनाओ)$/.test(normalized)) return proposal({ kind: 'finalize', targetName: 'context' }, raw);
  if (/^(?:receipt|rasid|रसीद|print bill|pdf|पीडीएफ|pdf nikalo|पीडीएफ निकालो|bill pdf|बिल पीडीएफ)$/.test(normalized))
    return proposal({ kind: 'receipt', downloadPdf: /pdf|पीडीएफ/.test(normalized) }, raw);
  const assign = normalized.match(/^(.+?)\s+(?:ko|को)\s+(?:customer banao|ग्राहक बनाओ|bill do|बिल दो)$/u);
  if (assign) return proposal({ kind: 'assign_customer', targetName: assign[1] }, raw);
  const switchBill = normalized.match(/^(.+?)\s+(?:ka bill kholo|का बिल खोलो|bill switch karo|का बिल लगाओ)$/u);
  if (switchBill) return proposal({ kind: 'switch_bill', targetName: switchBill[1] }, raw);
  if (/^(?:isko roko|roko|hold bill|इसे रोको)$/.test(normalized)) return proposal({ kind: 'hold', target: 'context' }, raw);
  const resume = normalized.match(/^(.+?)\s+(?:ka bill|का बिल|bill)\s+(?:kholo|खोलो|resume)$/);
  if (resume) return proposal({ kind: 'resume', targetName: resume[1] }, raw);
  const discount = normalized.match(new RegExp(`^(${NUMBER})\\s*(?:rupaye|rs|रुपये)?\\s*(?:discount|छूट)$`, 'u'));
  if (discount && validAmount(value(discount[1]))) return proposal({ kind: 'apply_discount', amountMinor: Math.round(value(discount[1]) * 100) }, raw);
  const final = normalized.match(/^(?:(.+?)\s+(?:ka bill|का बिल|bill)\s+)?(?:final karo|फाइनल करो|finalize)$/);
  if (final) return proposal({ kind: 'finalize', targetName: final[1] || 'context' }, raw);
  const replace = normalized.match(new RegExp(`^(.+?)\\s+(${NUMBER})\\s+(?:ki jagah|के बजाय|की जगह|instead of)\\s+(${NUMBER})\\s*(kg|kilo|gram|g|liter|litre|ml|किलो|ग्राम|लीटर)?$`, 'u'));
  if (replace && validAmount(value(replace[2])) && validAmount(value(replace[3]))) return proposal({ kind: 'replace_item',
    productText: replace[1], previousQuantity: value(replace[2]), quantity: value(replace[3]),
    unit: replace[4] || null }, raw);
  const removeFromBill = normalized.match(/^(.+?)(?:\s+(?:ko|को))?\s+(?:bill|बिल)\s+(?:se|से)\s+(?:remove|रिमूव|hata|हटा|nikal|निकाल)\s*(?:(?:kar|कर)\s*)?(?:do|दो|karo|करो)?$/u);
  if (removeFromBill) return proposal({ kind: 'remove_item', productText: removeFromBill[1] }, raw);
  const setQuantity = normalized.match(new RegExp(`^(?:(?:bill|बिल)\\s+(?:se|में|mein)\\s+)?(.+?)\\s+(?:ki\\s+)?(${NUMBER})\\s*(kg|kilo|gram|g|liter|litre|ml|किलो|ग्राम|लीटर|पीस|piece|pieces|packet|पैकेट|रुपये|रुपए|rupaye|rs)?\\s*(?:kar\\s+do|karo|कर\\s+दो|करो|set\\s+karo|update\\s+karo|कर\\s+दीजिए)$`, 'u'));
  if (setQuantity && validAmount(value(setQuantity[2]))) return proposal({ kind: 'set_item_quantity',
    productText: setQuantity[1], quantity: value(setQuantity[2]), unit: setQuantity[3] || null }, raw);
  const remove = normalized.match(/^(?:(?:bill|बिल)\s+(?:se|से|mein|में)\s+)?(.+?)\s+(?:hatao|हटाओ|remove karo|remove|nikal do|निकाल दो|delete karo|डिलीट करो)$/u);
  if (remove) return proposal({ kind: 'remove_item', productText: remove[1] }, raw);
  const relative = normalized.match(new RegExp(`^(?:isme|usme|इसमें|उसमें)\\s+(${NUMBER})\\s+(?:aur|और|more)$`, 'u'));
  if (relative && validAmount(value(relative[1]))) return context.recentItem?.lineId ? proposal({ kind: 'add_relative',
    lineId: context.recentItem.lineId, quantity: value(relative[1]) }, raw) : clarify('Kis item mein?');
  // Keep a natural edit request out of the general "customer ko item" add path.
  // The structured model can select its meaning from the exact spoken spans.
  if (new RegExp(`^.+?\\s+(?:ko|को)\\s+${NUMBER}\\b`, 'u').test(normalized) &&
      !/(?:bill|बिल)\s+(?:karo|करो)$/u.test(normalized) &&
      !/(?:ऐड|add)\s+(?:कर|kar)\s+(?:दो|do)$/u.test(normalized) &&
      /(?:karna hai|kar do|karo|update|set|करना है|कर दो|करो|बदल|अपडेट)$/u.test(normalized)) {
    const address = normalized.match(recipient)?.groups;
    if (address && !reservedName.test(address.name) && startsPriced.test(
      address.order.replace(/\s+(?:karna hai|kar do|karo|करना है|कर दो|करो)$/u, '')))
      return { status: 'fallback', namedOrder: { targetName: address.name, remainder: address.order } };
    return { status: 'fallback', allowedKind: 'set_item_quantity' };
  }
  let remainder = normalized.replace(/\s+(?:bill karo|बिल करो|dalo|डालो|add)$/, '');
  let targetName = null;
  const quick = remainder.match(/^(?:quick sale|anonymous sale|naya bill|नया बिल)\s+(.+)$/u);
  if (quick) { targetName = 'quick'; remainder = quick[1]; }
  const prefix = remainder.match(recipient)?.groups;
  if (prefix && !itemFromClause(prefix.name)) {
    if (targetName || reservedName.test(prefix.name) || splitItems(prefix.name).length !== 1) return inert;
    targetName = prefix.name;
    remainder = prefix.order;
  }
  const named = !targetName && remainder.match(/^(\p{L}[\p{L}\p{M}]{1,39})\s+(.+)$/u);
  if (named && !itemFromClause(remainder) && itemFromClause(named[2])) { targetName = named[1]; remainder = named[2]; }
  const suffix = remainder.match(/^(.+?)\s+(\p{L}[\p{L}\p{M}]{0,79})\s+(?:ko|को|के लिए|के लिये|ke liye)$/u);
  if (suffix && !targetName) {
    if (reservedName.test(suffix[2])) return inert;
    remainder = suffix[1]; targetName = suffix[2];
  }
  if (/(?:^|\s)(?:को|ko|के लिए|के लिये|ke liye|के बिल में|ke bill mei?n)(?:\s|$)/u.test(remainder)) return inert;
  const clauses = splitItems(remainder);
  if (clauses.length > 12) return clarify('एक बार में 12 तक सामान बोलिए।');
  if (clauses.length > 0) {
    if (clauses.some(part => missingProduct.test(part)))
      return clarify('हर रकम के साथ सामान का नाम बोलिए।');
    const items = clauses.map(itemFromClause);
    if (items.every(Boolean)) return proposal({ kind: 'add_items', targetName: targetName || 'context', items }, raw);
    const missing = items.map((item, index) => item ? -1 : index).filter((index) => index >= 0);
    const uncertainAmount = missing.length === 1 && clauses[missing[0]].match(
      /^(?:पीस|pis|pees|pieces?)\s+(?:की|का|के|ki|ka|ke)\s+([\p{L}\p{M}]+(?: [\p{L}\p{M}]+){0,2})$/u);
    if (targetName && targetName !== 'context' && clauses.length > 1 && uncertainAmount) {
      const productText = uncertainAmount[1];
      const question = `${productText} कितने रुपये की?`;
      return clarify(question, { kind: 'quantity', basketAmount: true, loose: true, question,
        action: { kind: 'add_items', targetName, items }, productText, itemIndex: missing[0] });
    }
    if (clauses.length > 1 && missing.length === 1 && /^[\p{L}][\p{L}\p{M} ]{0,79}$/u.test(clauses[missing[0]])) {
      const productText = clauses[missing[0]];
      const pendingAction = { kind: 'add_items', targetName: targetName || 'context', items };
      return clarify(`${productText} kitna?`, { kind: 'quantity', question: `${productText} kitna?`,
        action: pendingAction, productText, itemIndex: missing[0] });
    }
  }
  // Never let a fallback silently convert a named order into an active-cart add.
  if (targetName && targetName !== 'quick') {
    if (removalCue.test(remainder)) return { status: 'fallback', allowedKind: 'remove_item' };
    return clauses.length === 1 ? { status: 'fallback', namedOrder: { targetName, remainder } } : inert;
  }
  const legacy = parseRetailCommand(raw);
  if (legacy.intent === 'add') return proposal({ kind: 'add_items', targetName: legacy.target, items: legacy.items }, raw);
  return { status: 'fallback' };
}
