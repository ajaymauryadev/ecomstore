const hindi = ['शून्य','एक','दो','तीन','चार','पांच','छह','सात','आठ','नौ','दस','ग्यारह','बारह','तेरह','चौदह','पंद्रह','सोलह','सत्रह','अठारह','उन्नीस','बीस','इक्कीस','बाईस','तेईस','चौबीस','पच्चीस','छब्बीस','सत्ताईस','अट्ठाईस','उनतीस','तीस','इकतीस','बत्तीस','तैंतीस','चौंतीस','पैंतीस','छत्तीस','सैंतीस','अड़तीस','उनतालीस','चालीस','इकतालीस','बयालीस','तैंतालीस','चवालीस','पैंतालीस','छियालीस','सैंतालीस','अड़तालीस','उनचास','पचास','इक्यावन','बावन','तिरपन','चौवन','पचपन','छप्पन','सत्तावन','अट्ठावन','उनसठ','साठ','इकसठ','बासठ','तिरसठ','चौंसठ','पैंसठ','छियासठ','सड़सठ','अड़सठ','उनहत्तर','सत्तर','इकहत्तर','बहत्तर','तिहत्तर','चौहत्तर','पचहत्तर','छिहत्तर','सतहत्तर','अठहत्तर','उन्यासी','अस्सी','इक्यासी','बयासी','तिरासी','चौरासी','पचासी','छियासी','सत्तासी','अट्ठासी','नवासी','नब्बे','इक्यानवे','बानवे','तिरानवे','चौरानवे','पंचानवे','छियानवे','सत्तानवे','अट्ठानवे','निन्यानवे'];
const english = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen','twenty'];
const roman = { ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, che: 6, saat: 7, aath: 8, nau: 9, das: 10, bees: 20, tees: 30, chalis: 40, pachas: 50, sau: 100, aadha: .5, adha: .5, pav: .25, paav: .25, sava: 1.25, dedh: 1.5, paune: .75 };
const words = new Map([...hindi.map((word, index) => [word, index]), ...english.map((word, index) => [word, index]), ...Object.entries(roman)]);
for (const [word, value] of Object.entries({ 'पाँच': 5, 'सौ': 100, 'आधा': .5, 'पाव': .25, 'सवा': 1.25, 'डेढ़': 1.5, 'पौने': .75, hundred: 100 })) words.set(word, value);
const digitChars = '०१२३४५६७८९٠١٢٣٤٥٦٧٨٩';
export const normalizeCommand = (value) => String(value || '').toLocaleLowerCase().normalize('NFKC')
  .replace(/[०-९٠-٩]/g, (char) => String(digitChars.indexOf(char) % 10))
  .replace(/[₹!?।]/g, ' ').replace(/,/g, ' , ').replace(/\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim();
export const cleanName = (value) => normalizeCommand(value).replace(/\b(?:sabun|soap|packet|pack)\b/g, (part) => part).trim();
const number = (value) => /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : words.get(value);
const wordsPattern = [...words.keys()].sort((a, b) => b.length - a.length).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const NUMBER = `(?:\\d+(?:\\.\\d+)?|${wordsPattern})`;
export { NUMBER as RETAIL_NUMBER_PATTERN, number as parseRetailNumber };
const unitInfo = { kg: ['mass','kg'], kilo: ['mass','kg'], kilogram: ['mass','kg'], किलो: ['mass','kg'], ग्राम: ['mass','gram'], gram: ['mass','gram'], grams: ['mass','gram'], g: ['mass','gram'], ml: ['volume','mL'], मिलीलीटर: ['volume','mL'], liter: ['volume','liter'], litre: ['volume','liter'], लीटर: ['volume','liter'] };

export function parseRetailCommand(raw) {
  const text = normalizeCommand(raw).replace(new RegExp(`(${NUMBER})\\s+(?:sau|सौ|hundred)(?:\\s+(${NUMBER}))?`, 'g'),
    (phrase, hundreds, remainder) => Number.isInteger(number(hundreds)) && number(hundreds) > 0 &&
      (!remainder || Number.isInteger(number(remainder))) ? String(number(hundreds) * 100 + (number(remainder) || 0)) : phrase)
    .replace(new RegExp(`(?:paune|पौने)\\s+(${NUMBER})`, 'g'),
      (phrase, next) => Number.isInteger(number(next)) && number(next) > 0 ? String(number(next) - .25) : phrase);
  if (!text) return { intent: 'clarify', reason: 'Enter a command.' };
  if (/^(?:usme|उसमें|isme|इसमें)\s+(?:do|दो|two)\s+(?:aur|और|more)$/.test(text))
    return { intent: 'clarify', reason: 'Choose the exact line to increase in the bill.' };
  if (/(?:\bnahi\b|\bno\b|नहीं|नही|instead|बदलो|hatao|हटाओ)/.test(text)) return { intent: 'clarify', reason: 'Correction needs a specific line and quantity; edit the bill manually.' };
  const hold = /^(?:isko roko|इसे रोको|इसको रोको|hold(?: this)? bill|roko)$/.test(text);
  if (hold) return { intent: 'hold', target: 'context' };
  const lookup = text.match(/^(.+?)\s+(?:ka kitna|का कितना|price|rate|stock)$/);
  if (lookup) return { intent: 'lookup', productText: lookup[1] };
  const final = text.match(/^(.+?)\s+(?:ka bill|का बिल|bill)\s+(?:final karo|फाइनल करो|finalize)$/);
  if (final) return { intent: 'quote', target: final[1].trim() };
  const resume = text.match(/^(.+?)\s+(?:ka bill|का बिल|bill)\s+(?:kholo|खोलो|resume karo|resume)$/);
  if (resume) return { intent: 'resume', target: resume[1].trim() };
  if (/(?:cash mila|कैश मिला|upi mila|पेमेंट मिला)/.test(text)) return { intent: 'clarify', reason: 'Review the bill and payment before checkout.' };
  let remainder = text;
  const holdContext = /^(?:isko roko|इसे रोको|इसको रोको|hold(?: this)? bill|roko)\s*,\s*/.test(remainder);
  if (holdContext) remainder = remainder.replace(/^(?:isko roko|इसे रोको|इसको रोको|hold(?: this)? bill|roko)\s*,\s*/, '');
  let target = 'quick';
  const named = remainder.match(/^([\p{L}][\p{L} ]{0,79}?)\s+(?:ko|को)\s+(?=\d|[\p{L}])/u);
  if (named && number(named[1].trim()) === undefined) {
    const originalName = String(raw).trim().match(/^([\p{L}][\p{L} ]{0,79}?)\s+(?:ko|को)\s+/iu);
    target = originalName?.[1].trim() || named[1].trim();
    remainder = remainder.slice(named[0].length);
  }
  if (/^(?:usme|उसमें|isme|इसमें)\s+/.test(remainder)) { target = 'context'; remainder = remainder.replace(/^(?:usme|उसमें|isme|इसमें)\s+/, ''); }
  remainder = remainder.replace(/\s+(?:quick sale|क्विक सेल)\s+(?:mein|में)\s+(?:dalo|डालो)$/, '');
  if (/(?:quick sale|क्विक सेल)/.test(remainder)) target = 'quick';
  const clauses = remainder.split(/\s*(?:,|\s+aur\s+|\s+और\s+|\s+and\s+)\s*/).filter(Boolean);
  if (!clauses.length || clauses.length > 12) return { intent: 'clarify', reason: 'Use 1 to 12 clear item clauses.' };
  const items = [];
  for (let clause of clauses) {
    clause = clause.replace(/\s+(?:dalo|डालो|add|दे दो)$/, '').trim();
    const amount = clause.match(new RegExp(`^(${NUMBER})\\s*(?:rupaye|rupees|rs|रुपये|रुपए)?\\s*(?:ka|ki|ke|का|की)\\s+(.+)$`));
    if (amount) { items.push({ kind: 'amount', amountMinor: Math.round(number(amount[1]) * 100), productText: amount[2] }); continue; }
    const measured = clause.match(new RegExp(`^(${NUMBER})\\s*(${Object.keys(unitInfo).join('|')})\\s+(.+)$`));
    if (measured) { items.push({ kind: 'measured', quantity: number(measured[1]), unit: unitInfo[measured[2]][1], dimension: unitInfo[measured[2]][0], productText: measured[3] }); continue; }
    const priced = clause.match(new RegExp(`^(${NUMBER})\\s+(${NUMBER})\\s*(?:wali|wala|वाली|वाला)\\s+(.+)$`));
    if (priced) { items.push({ kind: 'count', quantity: number(priced[1]), variantPriceMinor: Math.round(number(priced[2]) * 100), productText: priced[3] }); continue; }
    const count = clause.match(new RegExp(`^(${NUMBER})\\s+(?:(?:packet|pack|पीस|piece)\\s+)?(.+)$`));
    if (count) { items.push({ kind: 'count', quantity: number(count[1]), productText: count[2].replace(/\s+(?:packet|pack)$/, '') }); continue; }
    return { intent: 'clarify', reason: `Specify a quantity for “${clause}”.` };
  }
  if (items.some((item) => !Number.isFinite(item.quantity ?? item.amountMinor) || (item.quantity ?? item.amountMinor) <= 0)) return { intent: 'clarify', reason: 'Invalid quantity or amount.' };
  return { intent: 'add', target, items, holdContext };
}

