import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createBrowserSpeech } from './browserSpeech';

let engines;
let capture;
let callbacks;
const result = (transcript, isFinal) => Object.assign([{ transcript }], { isFinal });
beforeEach(() => {
  vi.useFakeTimers();
  engines = [];
  vi.stubGlobal('webkitSpeechRecognition', class {
    start() { engines.push(this); this.onstart(); }
    abort() { this.onend(); }
  });
  callbacks = { onListening: vi.fn(), onPreview: vi.fn(), onFailure: vi.fn(), onFinal: vi.fn() };
  capture = createBrowserSpeech(callbacks);
  capture.resume();
});
afterEach(() => { capture.destroy(); vi.useRealTimers(); vi.unstubAllGlobals(); });

test('live Hindi hints boost catalog Hindi and fixed bill vocabulary and retry without unsupported phrases', () => {
  capture.destroy();
  vi.stubGlobal('SpeechRecognitionPhrase', class {
    constructor(phrase, boost) { this.phrase = phrase; this.boost = boost; }
  });
  vi.stubGlobal('SpeechRecognition', class {
    phrases = [];
    start() { engines.push(this); this.onstart(); }
    abort() { this.onend(); }
  });
  capture = createBrowserSpeech({ ...callbacks, getProducts: () => [
    { name: 'Non-Stick Pan', aliases: ['नॉन स्टिक पैन', 'नॉन स्टिक पैन', '12345'], price: 99, displayName: 'Private' },
    { name: 'Unavailable', isActive: false },
  ] });
  capture.resume();
  const hinted = engines.at(-1);
  expect(hinted.phrases.map(item => item.phrase)).toEqual(['Non Stick Pan', 'नॉन स्टिक पैन', 'बिल से', 'बिल में से', 'from the bill']);
  expect(hinted.phrases[1].boost).toBeGreaterThan(hinted.phrases[0].boost);
  hinted.onerror({ error: 'phrases-not-supported' });
  vi.advanceTimersByTime(100);
  const plain = engines.at(-1);
  expect(plain.phrases).toEqual([]);
  hinted.onresult({ results: [result('untrusted stale result', true)] });
  hinted.onend();
  plain.onresult({ results: [result('एक नॉन स्टिक पैन', true)] });
  plain.onend();
  expect(callbacks.onFinal).toHaveBeenCalledOnce();
  expect(callbacks.onFinal).toHaveBeenCalledWith('एक नॉन स्टिक पैन');
  expect(callbacks.onFailure).not.toHaveBeenCalled();
});

test('interim changes stay local until all segments are final and speech ends', () => {
  const engine = engines[0];
  expect(engine).toMatchObject({ lang: 'hi-IN', interimResults: true, continuous: false });
  engine.onresult({ results: [result('बीस', false)] });
  engine.onresult({ results: [result('तीस', true), result('की चीनी', false)] });
  expect(callbacks.onPreview).toHaveBeenLastCalledWith('तीस की चीनी');
  engine.onresult({ results: [result('तीस', true), result('की चीनी', true)] });
  expect(callbacks.onFinal).not.toHaveBeenCalled();
  engine.onend();
  engine.onend();
  expect(callbacks.onFinal).toHaveBeenCalledOnce();
  expect(callbacks.onFinal).toHaveBeenCalledWith('तीस की चीनी');
  vi.advanceTimersByTime(5000);
  expect(engines).toHaveLength(1);
  capture.resume();
  expect(engines).toHaveLength(2);
});

test('only two alternatives from a single final segment can accompany the transcript', () => {
  const engine = engines[0];
  expect(engine.maxAlternatives).toBe(3);
  const segment = result('जीरा', true);
  segment.push({ transcript: ' jira ' }, { transcript: 'jeera' }, { transcript: 'other' });
  engine.onresult({ results: [segment] });
  expect(callbacks.onFinal).not.toHaveBeenCalled();
  engine.onend();
  expect(callbacks.onFinal).toHaveBeenCalledWith('जीरा', ['jira', 'jeera']);
});

test('a final order can carry alternate segments without combining independent guesses', () => {
  const engine = engines[0];
  const price = result('बीस का', true);
  price.push({ transcript: 'तीस का' });
  const name = result('जी रह', true);
  name.push({ transcript: 'जीरा' });
  engine.onresult({ results: [price, name] });
  expect(callbacks.onFinal).not.toHaveBeenCalled();
  engine.onend();
  expect(callbacks.onFinal).toHaveBeenCalledWith('बीस का जी रह', ['तीस का जी रह', 'बीस का जीरा']);
});

test('a later partial cancels a tentative final and an empty turn can restart', () => {
  const engine = engines[0];
  engine.onresult({ results: [result('बिल पूरा करो', true)] });
  engine.onresult({ results: [result('बिल पूरा करो', true), result('मत', false)] });
  engine.onend();
  vi.advanceTimersByTime(300);
  expect(engines).toHaveLength(2);
  expect(callbacks.onFinal).not.toHaveBeenCalled();
});

test.each(['pause', 'destroy'])('%s discards a queued final and ignores late browser callbacks', (method) => {
  const engine = engines[0];
  engine.onresult({ results: [result('udhar', true)] });
  capture[method]();
  engine.onend();
  engine.onerror({ error: 'network' });
  vi.advanceTimersByTime(20000);
  expect(engines).toHaveLength(1);
  expect(callbacks.onFinal).not.toHaveBeenCalled();
  expect(callbacks.onFailure).not.toHaveBeenCalled();
});

test.each(['network', 'not-allowed', 'audio-capture', 'language-not-supported'])('stops on %s without replay', (error) => {
  engines[0].onresult({ results: [result('100 cash mile', true)] });
  engines[0].onerror({ error });
  vi.advanceTimersByTime(30000);
  expect(callbacks.onFailure).toHaveBeenCalledOnce();
  expect(callbacks.onFinal).not.toHaveBeenCalled();
  expect(engines).toHaveLength(1);
});

test('discard long speech even if a result arrives after timeout', () => {
  engines[0].onspeechstart();
  vi.advanceTimersByTime(15000);
  engines[0].onresult({ results: [result('बिल बना दो', true)] });
  engines[0].onend();
  expect(callbacks.onFailure).toHaveBeenCalledOnce();
  expect(callbacks.onFinal).not.toHaveBeenCalled();
});
