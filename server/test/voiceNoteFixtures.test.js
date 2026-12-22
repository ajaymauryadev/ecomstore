import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import cases from './fixtures/voice-notes/cases.json';

const fixtureUrl = new URL('./fixtures/voice-notes/', import.meta.url);

test('the three supplied voice notes are intact and have independent transcripts', async () => {
  expect(cases.notes.map((note) => note.id)).toEqual([
    'ajay-five-items', 'ram-khilawan-six-items', 'ram-bill-question',
  ]);
  for (const note of cases.notes) {
    const audio = await readFile(fileURLToPath(new URL(note.audio, fixtureUrl)));
    expect(audio.toString('ascii', 0, 4)).toBe('OggS');
    expect(createHash('sha256').update(audio).digest('hex')).toBe(note.sha256);
    expect(note.transcripts.whisperLargeV3).toBeTruthy();
    expect(note.transcripts.gemini3Flash).toBeTruthy();
  }
});

test('amounts, packet counts and the read-only question retain different meanings', () => {
  const [ajay, ram, question] = cases.notes;
  expect(ajay.expected.items.map((item) => item.kind)).toEqual(Array(5).fill('amount'));
  expect(ajay.expected.items.reduce((sum, item) => sum + item.amountMinor, 0))
    .toBe(ajay.expected.totalRequestedMinor);
  expect(ram.expected.items.map((item) => item.kind)).toEqual([
    'amount', 'amount', 'amount', 'count', 'count', 'count',
  ]);
  expect(ram.expected.items.slice(3).map((item) => item.quantity)).toEqual([1, 1, 1]);
  expect(ram.uncertainSpans).toHaveLength(1);
  expect(question.expected).toMatchObject({ mutatesBill: false, answerFromSavedBill: true,
    requiresUniqueBillResolution: true });
});
