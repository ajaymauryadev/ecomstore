# Supplied Hindi voice notes: phase 1 baseline

Three user-supplied OGG files are preserved byte-for-byte in `server/test/fixtures/voice-notes/`. `cases.json` records SHA-256 hashes, two independent OpenRouter transcripts, provisional reference wording and the intended meaning. The user has not verified a verbatim transcript. The chilli phrase in note 2 is uncertain, so it is not a ground-truth product ID.

## Read-only provider probes

On 2026-12-22, the original OGG files were sent once each to `openai/whisper-large-v3` on OpenRouter's audio transcription endpoint with `language=hi`, and once each to `google/gemini-3-flash-preview` on OpenRouter's chat endpoint with an audio input and a verbatim Hindi transcription instruction. All six requests returned HTTP 200. Exact outputs are in `cases.json`. There was no catalog vocabulary in these probe requests. They are **not** matched production STT measurements: the POS sends 16 kHz WAV and a store vocabulary. Request latency and provider cost were not captured, so no speed or cost claim is made.

## Existing voice-understanding path

Environment: local Vitest, mocked tenant catalog and bill, `fastBrowser=true`, no external inference or database writes. Source: `server/test/retailConversation.test.js`. Each provider transcript of notes 2 and 3 was tested with a fresh conversation state. Sample count: 1 per provider transcript per note; correctness only, no performance inference.

| Note | Expected task | Observed current path | Failure stage / remaining risk |
| --- | --- | --- | --- |
| Ajay, five rupee-amount items | One named five-line proposal, ₹55 requested | Existing Gemini-wording test produces all five resolved items and amount minors `[500,1000,2000,1000,1000]` | No actual speech-to-saved-bill replay with this OGG in this phase. Catalog, price and stock still decide executable lines. |
| Ram Khilawan, three amount items and three packets | Named six-item addition, or a targeted question for uncertain chilli | Both observed transcripts result in `clarify`; no item action | Understanding/product resolution stops the full sentence. Whisper also distorts the name and chilli segment. No silent wrong bill write. |
| Ram bill item/quantity question | Resolve one authorized bill and answer from saved lines without mutation | Both observed transcripts result in `no_action`; no bill mutation | No bill-read intent or item-wise voice answer in this path. “Ram” must resolve uniquely before any future answer. |

The direct deterministic parser alone returns `fallback` for notes 1 and 2 and `no_action` for note 3. The first note's existing conversation test shows why parser-only results cannot be treated as end-to-end results. No live user microphone, browser audio segmentation, hosted STT adapter, payment, stock mutation or production data was exercised by these baseline tests.

Next phase should address the named mixed-item sentence using the same files and expected fields. The read-only bill question belongs to the later approved bill-query phase.
