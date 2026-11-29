# Phase 5 local evidence — 28 November 2026

Status: partial implementation, validation BLOCKED. No deployment or production writes.

Checkpoint: `codex/phase5-pre-cache-20261128` at `e6a110e`. Existing tracked edits are additionally preserved in `.git/phase5-pre-worktree.patch`; pre-existing untracked Phase 3/4 artifacts remain in place. No user changes were committed or reset.

## Measurement

`npx vitest run src/offline/storage.performance.test.js --reporter=dot`, same local Node/Vitest/jsdom fixture, 240 immutable public-product queries with 100 rows each. Seven consecutive snapshot preparations per run, no network or IDB. Raw baseline ms: `[19.630,5.830,5.869,7.189,4.667,4.328,4.190]`. After ms: `[16.055,0.259,0.192,0.102,0.100,0.112,0.099]`. Nearest-rank p50/p95: 5.830/19.630 → 0.112/16.055 ms. Both retain 240 entries and serialized size 11,635,668 bytes (UTF-16 estimate). The weak cache stores saved entry wrappers and sizes, not serialized payload strings; it cannot establish a heap reduction. Later full-suite timings are affected by concurrent tests and are not comparable samples.

Draft test: 240 setters repeating the same primitive value produce zero `savedStorage.put` calls; one changed value produces one immediate draft write. Before code unconditionally writes on every setter, but no instrumented before draft trace was captured. No disk-byte/time reduction claim is made. Snapshot persistence skips an identical successfully persisted snapshot; failed writes remain retryable and session changes discard the comparison reference.

## Changes and limits

- `storage.js`: weakly cache immutable RTK entry serialization size and saved wrapper, eliminating repeated stringify of unchanged payloads. Current snapshot schema, 20 MiB and 240-entry budgets remain readable by previous builds.
- `savedData.js`: skip identical snapshot writes after a successful save. Compare scoped entries, omission count and provided tags; retain identity and authorization epoch checks.
- `useSavedViewState.js`: skip identical value setters only when a saved key exists. Changed drafts still write immediately, with no debounce crash window.
- `SavedDataStatus.jsx`: remove minimum timestamp calculation and oldest-visible-snapshot text, hide healthy settled status, retain checking/offline/session/failure/quota/coverage/pending/conflict states. Per-view first-download failures continue through SavedReadBoundary. Comprehensive per-view age/provenance remains unfinished.

No universal short TTL, new eviction policy or schema change was introduced. The current latest-success ordering and budget remain; a measured recency/domain policy, memory bound for large active queries, and schema migration fault tests are outstanding. Cart, outbox, identity expiry and service-worker behavior were inspected through existing call paths/tests and not changed.

## Validation

- `client/npm test -- --reporter=dot`: PASS 38 files, 192 tests. Includes saved data isolation/logout/identity failure/4xx, cart, packing replay/conflict, outbox and draft recovery. An initial new test had the wrong router key expectation (`view` instead of `/`); corrected to the actual route and reran the whole suite.
- `server/npm test -- --reporter=dot`: PASS 4 files, 166 tests.
- `client/npm run build`: PASS.
- `STOREFRONT_PRODUCTION=true npx playwright test e2e-isolated/saved-data.spec.js --config playwright.storefront.config.js --project chromium --max-failures=1 --reporter=dot`: FAIL, first owner case remained on sign-in before product appeared, with disposable Mongo `ECONNRESET`; 10 cases did not run. Required browser gate BLOCKED. Existing retained trace: `client/.cache/test-results/storefront/saved-data-owner-saved-con-70cb2-erver-failure-and-reconnect-chromium/trace.zip`.

Outstanding: matched heap and real IDB write bytes/time, 240-filter browser revisit speed/offline hit rate, complete blocked/quota/versionchange/schema migration cases, mobile/desktop route-role matrix and per-view provenance. No phase completion or overall memory/disk/revisit improvement is claimed. Roll back only the listed Phase 5 edits against the checkpoint plus pre-worktree patch; schema is unchanged and drafts/outbox must not be deleted.
