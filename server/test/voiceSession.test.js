import { afterEach, expect, test, vi } from 'vitest';
import { PERMISSIONS } from '../src/constants/permissions.js';

const stt = vi.hoisted(() => ({ transcribe: vi.fn(), status: vi.fn() }));
const understanding = vi.hoisted(() => ({ interpret: vi.fn() }));
const billing = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock('../src/config/socket.js', () => ({ currentSocketUser: async () => ({ _id: 'operator', tenantId: 'store', role: 'staff' }),
  socketPermissions: () => [PERMISSIONS.POS_ACCESS] }));
vi.mock('../src/services/voiceBilling.service.js', () => ({ executeVoiceBilling: billing.execute }));
vi.mock('../src/services/voice.service.js', () => ({
  transcribeVoice: stt.transcribe, voiceStatus: stt.status,
}));
vi.mock('../src/services/retailConversation.service.js', () => ({ understandVoiceUtterance: understanding.interpret }));
import { registerVoiceSession, speechConfig } from '../src/services/voiceSession.service.js';

function fakeSocket(permitted = true) {
  const handlers = new Map(); const events = [];
  const socket = { connected: true, user: { tenantId: 'store', userId: 'operator', role: 'staff' },
    permissions: permitted ? [PERMISSIONS.POS_ACCESS] : [],
    on: (name, fn) => handlers.set(name, fn),
    emit: (name, payload) => events.push({ name, payload }) };
  registerVoiceSession(socket);
  return { handlers, events, socket };
}
afterEach(() => {
  vi.unstubAllEnvs(); stt.transcribe.mockReset(); stt.status.mockReset(); understanding.interpret.mockReset(); billing.execute.mockReset();
});
test('permission and provider readiness gate the socket session', () => {
  stt.status.mockReturnValue({ ready: false });
  expect(fakeSocket(false).handlers.size).toBe(0);
  const { handlers } = fakeSocket();
  const ack = vi.fn();
  handlers.get('voice:session')({ action: 'start' }, ack);
  expect(ack).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
  expect(speechConfig()).toMatchObject({ sttMode: 'vad_segmented_utterances', partialTranscripts: false });
});
test('paid Hindi uses speech segments, fast interpretation and browser TTS after a committed operation', async () => {
  stt.status.mockReturnValue({ ready: true, paidHindi: true });
  stt.transcribe.mockResolvedValue({ text: 'रस्क एक पीस' });
  understanding.interpret.mockResolvedValue({ status: 'proposal', action: { kind: 'add_items' } });
  billing.execute.mockResolvedValue({ status: 'applied', message: 'Jod diya.', bill: { active: true, status: 'open', lines: [] } });
  const { handlers, events } = fakeSocket();
  expect(speechConfig().browserStreaming).toBe(false);
  handlers.get('voice:session')({ action: 'start' });
  await handlers.get('voice:utterance')({ utteranceId: '12345678-1234-1234-1234-123456789abc',
    audio: Buffer.alloc(1200), mimeType: 'audio/wav', durationSeconds: 1 });
  expect(understanding.interpret.mock.calls[0][0]).toMatchObject({ fastBrowser: true, text: 'रस्क एक पीस' });
  expect(events.find(event => event.name === 'voice:operation').payload.message).toBe('जोड़ दिया।');
  expect(events.at(-1).payload).toMatchObject({ text: 'जोड़ दिया।', fallback: true });
});
test('spoken receipt reply uses Hindi grammar even when the operation message is Romanized', async () => {
  stt.status.mockReturnValue({ ready: true, paidHindi: true });
  stt.transcribe.mockResolvedValue({ text: 'रसीद सुनाओ' });
  understanding.interpret.mockResolvedValue({ status: 'proposal', action: { kind: 'receipt' } });
  billing.execute.mockResolvedValue({ status: 'applied', message: 'Raseed taiyar hai.' });
  const { handlers, events } = fakeSocket();
  handlers.get('voice:session')({ action: 'start' });
  await handlers.get('voice:utterance')({ utteranceId: '12345678-1234-1234-1234-123456789abd',
    audio: Buffer.alloc(1200), mimeType: 'audio/wav', durationSeconds: 1 });
  expect(events.find(event => event.name === 'voice:audio').payload.text).toBe('रसीद तैयार है।');
});
test('completed cash checkout says the bill is ready in singular Hindi', async () => {
  stt.status.mockReturnValue({ ready: true, paidHindi: true });
  stt.transcribe.mockResolvedValue({ text: 'कैश में पूरे पैसे मिल गए' });
  understanding.interpret.mockResolvedValue({ status: 'proposal', action: {
    kind: 'payment_received', method: 'cash', amountMinor: 84000, fullVoicePayment: true } });
  billing.execute.mockResolvedValue({ status: 'applied', finalized: true, message: 'paid' });
  const { handlers, events } = fakeSocket();
  handlers.get('voice:session')({ action: 'start' });
  await handlers.get('voice:utterance')({ utteranceId: '12345678-1234-1234-1234-123456789abe',
    audio: Buffer.alloc(1200), mimeType: 'audio/wav', durationSeconds: 1 });
  expect(events.find(event => event.name === 'voice:audio').payload.text)
    .toBe('कैश ₹840 दर्ज हुआ। बिल तैयार है।');
});
test.each(['add_items', 'remove_item'])('production reports only safe timing fields for %s', async kind => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('VOICE_PAID_HINDI', 'true');
  stt.status.mockReturnValue({ ready: true, paidHindi: true });
  stt.transcribe.mockResolvedValue({ text: 'private transcript' });
  understanding.interpret.mockImplementation(({ onInference }) => {
    onInference();
    return { status: 'proposal', action: { kind } };
  });
  billing.execute.mockResolvedValue({ status: 'applied', message: 'private bill' });
  const { handlers } = fakeSocket();
  const log = vi.spyOn(console, 'info').mockImplementation(() => {});
  try {
    handlers.get('voice:session')({ action: 'start' });
    await handlers.get('voice:utterance')({ utteranceId: '12345678-1234-1234-1234-123456789abc',
      audio: Buffer.alloc(1200), mimeType: 'audio/wav', durationSeconds: 1 });
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(log.mock.calls[0][0])).toEqual({ event: 'voice_turn', action: kind, result: 'applied',
      sttMs: expect.any(Number), billingMs: expect.any(Number), llmCalls: 1, serverMs: expect.any(Number) });
  } finally { log.mockRestore(); }
});
test('audio vocabulary is scoped to recent successful server bills and resets on pause', async () => {
  stt.status.mockReturnValue({ ready: true });
  stt.transcribe.mockResolvedValue({ text: 'दस का जी रह' });
  understanding.interpret.mockResolvedValue({ status: 'proposal', corrected: ['Jeera'], action: { kind: 'add_items' } });
  const applied = { status: 'applied', message: 'Added', bill: { active: true, status: 'open',
    displayName: 'Customer', lines: [{ productId: 'product1' }] } };
  billing.execute.mockResolvedValueOnce(applied).mockResolvedValueOnce(applied).mockRejectedValueOnce(new Error('failed'));
  const { handlers, events } = fakeSocket();
  const session = handlers.get('voice:session');
  session({ action: 'start' });
  const send = n => handlers.get('voice:utterance')({ utteranceId: '12345678-1234-1234-1234-123456789ab' + n,
    audio: Buffer.alloc(1200), mimeType: 'audio/webm', durationSeconds: 1, recentProductIds: ['spoofed'] });
  await send(1);
  await send(2);
  session({ action: 'pause' });
  session({ action: 'resume' });
  await send(3);
  expect(stt.transcribe.mock.calls.map(([input]) => input.recentProductIds)).toEqual([[], ['product1'], []]);
  const outcomes = events.filter(event => event.name === 'voice:operation').map(event => event.payload);
  expect(outcomes[0]).toMatchObject({ transcript: 'दस का जी रह', message: 'समझा Jeera। Added' });
  expect(outcomes[2].message).not.toContain('Jeera');
});
test('only final utterance executes a typed billing command and publishes the committed bill', async () => {
  stt.status.mockReturnValue({ ready: true });
  stt.transcribe.mockResolvedValue({ text: 'दो साबुन' });
  understanding.interpret.mockResolvedValue({ status: 'proposal', action: { kind: 'add_items' } });
  billing.execute.mockResolvedValue({ status: 'applied', message: 'Jod diya.', bill: { _id: 'bill1', version: 2 } });
  const { handlers, events } = fakeSocket();
  handlers.get('voice:session')({ action: 'start' }, vi.fn());
  const ack = vi.fn();
  await handlers.get('voice:utterance')({ utteranceId: '12345678-1234-1234-1234-123456789abc',
    audio: Buffer.alloc(1200), mimeType: 'audio/webm', durationSeconds: 1 }, ack);
  expect(ack).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
  expect(events.find((event) => event.name === 'voice:transcript')?.payload).toMatchObject({
    type: 'transcript.final', text: 'दो साबुन' });
  expect(billing.execute).toHaveBeenCalledTimes(1);
  expect(events.find((event) => event.name === 'voice:operation')?.payload).toMatchObject({
    status: 'applied', transcript: 'दो साबुन', bill: { _id: 'bill1', version: 2 } });
  expect(events.some((event) => event.name === 'voice:audio')).toBe(true);
});

const sessionId = '12345678-1234-1234-1234-123456789abc';
const live = { action: 'start', mode: 'browser_stream', sessionId };
const final = { sessionId, utteranceId: '12345678-1234-1234-1234-123456789def',
  type: 'transcript.final', text: 'दो साबुन' };

test('browser mode is opt-in, bound to the session and accepts only final text', async () => {
  stt.status.mockReturnValue({ ready: true });
  vi.stubEnv('VOICE_BROWSER_STREAMING', 'false');
  const { handlers, events } = fakeSocket();
  const session = handlers.get('voice:session');
  const send = handlers.get('voice:utterance');
  const ack = vi.fn();
  session(live, ack);
  expect(ack).toHaveBeenLastCalledWith(expect.objectContaining({ ok: false }));
  vi.stubEnv('VOICE_BROWSER_STREAMING', 'true');
  session({ action: 'start', sessionId }, ack);
  await send(final, ack);
  expect(ack).toHaveBeenLastCalledWith(expect.objectContaining({ ok: false }));
  session(live, ack);
  expect(ack.mock.lastCall[0].config).toMatchObject({ sttMode: 'browser_stream', partialTranscripts: true });
  for (const invalid of [{ text: ' ' }, { text: 'x'.repeat(501) }, { text: {} }, { type: 'transcript.partial' },
    { sessionId: 'unrelated' }, { audio: Buffer.alloc(1200) }]) {
    await send({ ...final, ...invalid }, ack);
    expect(ack).toHaveBeenLastCalledWith(expect.objectContaining({ ok: false }));
  }
  expect(understanding.interpret).not.toHaveBeenCalled();
  understanding.interpret.mockResolvedValue({ status: 'proposal', action: { kind: 'add_items' } });
  billing.execute.mockResolvedValue({ status: 'applied', message: 'Done.' });
  await send({ ...final, tenantId: 'other', action: { kind: 'finalize' } }, ack);
  expect(understanding.interpret).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'store',
    actorId: 'operator', sessionId, text: final.text }));
  expect(billing.execute.mock.calls[0][2].action.kind).toBe('add_items');
  expect(events.find(({ name }) => name === 'voice:transcript').payload.mode).toBe('browser_stream');
  session({ action: 'stop' });
  await send(final, ack);
  expect(billing.execute).toHaveBeenCalledTimes(1);
  expect(stt.transcribe).not.toHaveBeenCalled();
});

test('stopping during interpretation cancels a late proposal before dispatch', async () => {
  stt.status.mockReturnValue({ ready: true });
  vi.stubEnv('VOICE_BROWSER_STREAMING', 'true');
  const { handlers } = fakeSocket();
  const session = handlers.get('voice:session');
  session(live);
  understanding.interpret.mockImplementation(async () => {
    session({ action: 'stop' });
    session(live);
    return { status: 'proposal', action: { kind: 'finalize' } };
  });
  await handlers.get('voice:utterance')(final);
  expect(understanding.interpret).toHaveBeenCalledOnce();
  expect(billing.execute).not.toHaveBeenCalled();
});

test('browser traffic is bounded per operator across socket restarts without charging Groq', async () => {
  stt.status.mockReturnValue({ ready: true });
  vi.stubEnv('VOICE_BROWSER_STREAMING', 'true');
  understanding.interpret.mockResolvedValue({ status: 'no_action' });
  for (let i = 0; i < 31; i++) {
    const { handlers, socket, events } = fakeSocket();
    socket.user.userId = 'rate-test';
    handlers.get('voice:session')(live);
    await handlers.get('voice:utterance')(final);
    if (i === 30) expect(events.at(-1).payload).toMatchObject({ code: 'browser_minute', resetAt: expect.any(Number) });
  }
  expect(understanding.interpret).toHaveBeenCalledTimes(30);
  expect(stt.transcribe).not.toHaveBeenCalled();
});
