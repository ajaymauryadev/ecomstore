export const browserRecognizer = () => window.SpeechRecognition || window.webkitSpeechRecognition;

// Only storefront labels and fixed vocabulary. No transaction or customer data.
function offerCatalog(engine, products) {
  const Phrase = window.SpeechRecognitionPhrase;
  if (!('phrases' in engine) || typeof Phrase !== 'function' || !products?.length) return false;
  const labels = new Set();
  for (const item of products) {
    if (item.isActive === false) continue;
    for (const value of [item.name, ...(item.aliases || [])]) {
      const label = typeof value === 'string' && value.trim().replace(/[- ]+/g, ' ');
      if (label && /^[\p{L}\p{M} ]{2,48}$/u.test(label)) labels.add(label);
      if (labels.size === 48) break;
    }
    if (labels.size === 48) break;
  }
  if (!labels.size) return false;
  const hindi = /\p{Script=Devanagari}/u;
  engine.phrases = Array.from(labels, label => new Phrase(label, hindi.test(label) ? 5 : 2))
    .concat(['बिल से', 'बिल में से', 'from the bill'].map(text => new Phrase(text, 3)));
  return true;
}

// One recognition turn at a time. Interim text stays in the UI, including on
// timeout, disconnect and abort. Only an entirely final result can leave on end.
export function createBrowserSpeech({ onListening, onPreview, onFinal, onFailure, getProducts }) {
  const Recognizer = browserRecognizer();
  let current = null;
  let timer;
  let destroyed = false;
  let emptyStarts = 0;
  let allowHints = true;

  const pause = () => {
    clearTimeout(timer);
    const previous = current;
    current = null;
    try { previous?.abort(); } catch { /* Already ended. */ }
  };
  const fail = (reason) => {
    pause();
    onFailure(reason);
  };
  const resume = () => {
    if (current || destroyed) return;
    clearTimeout(timer);
    let engine;
    try {
      engine = new Recognizer();
      current = engine;
      engine.lang = 'hi-IN';
      engine.interimResults = true;
      engine.continuous = false;
      engine.maxAlternatives = 3;
      let hinted = false;
      if (allowHints) {
        try { hinted = offerCatalog(engine, getProducts?.()); }
        catch { allowHints = false; }
      }
      let finalText = '';
      let alternatives = [];
      let started = Date.now();
      let speaking = false;
      const boundSpeech = () => {
        if (current !== engine || speaking) return;
        speaking = true;
        clearTimeout(timer);
        timer = setTimeout(() => fail('Speech timed out. Restart voice and try a shorter phrase.'), 15000);
      };
      engine.onstart = () => {
        if (current !== engine) return;
        started = Date.now();
        clearTimeout(timer);
        onListening();
      };
      engine.onspeechstart = boundSpeech;
      engine.onresult = ({ results }) => {
        if (current !== engine) return;
        boundSpeech();
        const parts = Array.from(results);
        const fragments = parts.map((part) => part[0]?.transcript?.trim());
        const text = fragments.join(' ').trim();
        if (text.length > 500) return fail('Speech too long. Restart voice and use a shorter phrase.');
        finalText = parts.every((part) => part.isFinal === true && part[0]?.transcript?.trim()) ? text : '';
        alternatives = [];
        if (finalText && text.length <= 80) {
          // Change only one final segment at a time. Never splice independent
          // guesses into a new customer, price and item combination.
          for (let i = 0; i < parts.length && alternatives.length < 2; i++) {
            for (const entry of Array.from(parts[i]).slice(1, 3)) {
              const phrase = entry.transcript?.trim();
              if (!phrase || phrase === fragments[i]) continue;
              const variant = fragments.map((part, index) => i === index ? phrase : part).join(' ');
              if (variant.length <= 80 && !alternatives.includes(variant)) alternatives.push(variant);
              if (alternatives.length === 2) break;
            }
          }
        }
        onPreview(text);
      };
      engine.onerror = ({ error }) => {
        if (current !== engine) return;
        finalText = '';
        if (error === 'phrases-not-supported' && hinted) {
          allowHints = false;
          pause();
          onPreview('');
          timer = setTimeout(resume, 100);
          return;
        }
        if (error === 'no-speech') return;
        fail(['not-allowed', 'service-not-allowed'].includes(error)
          ? 'Browser speech permission denied. Check microphone access.'
          : 'Live Hindi unavailable. Retry or use manual POS.');
      };
      engine.onend = () => {
        if (current !== engine) return;
        clearTimeout(timer);
        current = null;
        if (finalText) {
          emptyStarts = 0;
          if (alternatives.length) onFinal(finalText, alternatives);
          else onFinal(finalText);
          return;
        }
        emptyStarts = Date.now() - started < 1000 ? emptyStarts + 1 : 0;
        if (emptyStarts >= 3) return fail('Browser speech stopped. Retry or use manual POS.');
        onPreview('');
        timer = setTimeout(resume, 300);
      };
      timer = setTimeout(() => fail('Live Hindi did not start. Check microphone access.'), 15000);
      try { engine.start(); } catch (error) {
        if (!hinted || error.name !== 'NotSupportedError') throw error;
        engine.onerror({ error: 'phrases-not-supported' });
      }
    } catch {
      fail('Live Hindi unavailable. Retry or use manual POS.');
    }
  };
  return { pause, resume, destroy: () => { destroyed = true; pause(); } };
}
