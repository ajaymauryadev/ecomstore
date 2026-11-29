# Phase 5 remaining cache/offline work — 29 November 2026

User approved Phase 5 after the Phase 4 resumption. Phases 11/12 remain excluded. This resumption repairs demonstrated storage failures and adds missing local lifecycle/budget/migration/browser measurements. It does not claim complete hosted/device/retention/provenance acceptance.

## Checkpoint and dependency inspection

Tag `codex/phase5-remaining-offline-20261129` at `e6a110e518effc4fc8749edbfeadb69788d4be94`; `.git/phase5-remaining-offline-pre-worktree.patch`, `.git/phase5-remaining-offline-pre-untracked.txt`, and exact scoped copies in `.git/phase5-remaining-offline-before-source/`. The tag alone records the committed baseline, not the existing dirty worktree. Existing Phase 1–10 work and unrelated files were preserved. No phase commit, reset/clean, database cleanup, deployment or production writes.

Read AGENTS.md, Phase 5 master-plan/ledger/evidence, IndexedDB open/transaction/request helpers, snapshot serialization/budget/tag pruning and persistence deduplication, hydration/epoch gates, draft writes, manual financial and packing outbox callers, connection/status UI, unit setup, and offline/cart/browser fixtures. Existing dependencies already include fake-indexeddb, Vitest and Playwright; no dependency added.

Four failure modes reproduced against the exact pre-edit storage source (`storage-faults-before.log`, **4 FAIL/3 PASS**, exit 1):

1. A blocked open can outlive its rejected promise and retain a late connection.
2. An unexpected close leaves the cached connection unusable for subsequent operations.
3. Throwing after scheduling a write rejects the caller while the write still commits.
4. A synchronous `indexedDB.open` security exception leaves the cached promise permanently rejected, preventing retry.

## Implemented code and retained policy

Only runtime file changed in this resumption: `client/src/offline/storage.js`.

- Cache the open promise before invoking the native browser open, so synchronous errors can clear it.
- Clear only that same promise on rejection/close/versionchange; older requests cannot clear a newer cached connection.
- Abort an abandoned upgrade or close an abandoned late-success connection after `onblocked` rejection.
- Register transaction completion/error/abort handlers before calling the operation. A synchronous callback failure explicitly aborts already-enqueued writes before reporting failure; preserve the original error, including quota/security error types.

Keep database version 2, snapshot schema 1, the existing 240-key and 20 MiB estimated query-payload limits, latest-success ordering, immutable-entry weak cache, unchanged-snapshot write suppression and immediate changed-draft writes. No new TTL/eviction policy, cache wipe, forced worker activation or background financial replay. Measurements do not justify changing retention or memory architecture in this resumption. Drafts/outbox/identity remain separate stores.

New tests/artifacts:

- `client/src/offline/storage.test.js`: 8 lifecycle tests with isolated IDB factories: version-one migration preserves data, blocked late-open cleanup/retry, unexpected close, versionchange/future-version denial without deleting data, callback failure rollback, asynchronous abort, synchronous quota rollback/retry, missing storage/security-error recovery.
- `client/src/offline/storage.policy.test.js`: 4 tests preserve newest 240 keys/tag indexes, reject oversize payload while retaining useful small reads, exclude guest-private/authorization-rejected data, and reuse immutable saved entries while changed responses retain new data/timestamps. These characterize retained policy; no retention behavior was weakened to pass.
- `client/e2e-isolated/phase5-storage-recovery.spec.js`: native Chromium legacy database migration, two-tab blocked upgrade with public browsing/persistence recovery, injected snapshot quota failure retaining the last download/draft/pending manual intent followed by successful retry. Test-only seed pages use an intercepted disposable origin and never the configured application database.
- `client/scripts/phase5-storage-benchmark.mjs`: isolated real Chromium IndexedDB/heap/disk-estimate fixture; Vite serves only storage/diagnostics modules, never the application/API. Optional source override loads the exact pre-edit file at the same module URL. Final evidence asserts the override was loaded and records/independently verifies SHA-256 for each source.
- This evidence and `ECOMSTORE_IMPLEMENTATION_PROGRESS.md`.

## Comparable measurements and limits

Final source-verified matched pair: `storage-before-verified.json`, `storage-after-verified.json`, `comparison-verified.json`, corresponding logs. Same script/dependencies/Node v24.14.1/Chromium 140.0.7339.16, 1365×768, no artificial CPU/network throttle, five fresh contexts per arm, SW blocked, 240 public-product filters × 100 synthetic rows, one warmup then seven measured passes per context. Native Chromium IDB writes resolve only after transaction completion. All 240 keys restore offline in every context; draft and pending outbox fixture values remain equal.

From `client`:

```powershell
node scripts/phase5-storage-benchmark.mjs ../docs/performance/phase5/remaining-offline/storage-before-verified.json ../.git/phase5-remaining-offline-before-source/client__src__offline__storage.js
node scripts/phase5-storage-benchmark.mjs ../docs/performance/phase5/remaining-offline/storage-after-verified.json
```

| Metric | Before | After | Interpretation |
|---|---:|---:|---|
| Snapshot preparation p50/p95 ms | 0.300 / 1.100 | 0.300 / 1.100 | Existing immutable-entry preparation preserved |
| Native IDB snapshot write p50/p95 ms | 24.100 / 33.000 | 22.800 / 31.900 | 35 operations/arm clustered within five contexts; no general speedup claim |
| Native IDB snapshot read p50/p95 ms | 23.100 / 33.900 | 22.700 / 31.200 | Data restore only; not complete application route useful-content time |
| Serialized snapshot UTF-16 estimate B | 11,635,668 | 11,635,668 | Same retained content, not exact on-disk bytes |
| Browser IndexedDB usage estimate B | 316,897 in all five contexts | 316,897 in all five contexts | Approximate allocated origin usage; compressible synthetic strings; no disk reduction |
| Retained heap delta median B | 6,292,452 | 6,295,412 | CDP JSHeapUsedSize after forced GC, includes fixture state and retained weak-cache wrappers; no heap reduction |
| Offline restored filters | 240/240 × five contexts | 240/240 × five contexts | Harness storage hit rate, not every app route or field workflow |

Raw samples are nested by context; 35 operations are not 35 independent devices. Heap raw deltas and storage estimates are retained per context. Preliminary `storage-{before,after}.json` and `storage-{before,after}-repeat.json` show substantial timing variability and are retained; the final verified pair is the stated comparison. No universal speed/heap/disk improvement, physical quota-exhaustion behavior, low-end device guarantee or hosted SLA is established. This is principally a storage recovery/correctness repair.

## Validation commands and results

| Check | Exact command / evidence | Result |
|---|---|---|
| Pre-resumption baseline | Phase 4 `remaining-sync/frontend-final.log`, `backend-final.log` | PASS, 224 client / 194 backend tests on prior source |
| Reproduced storage faults | client `npx vitest run src/offline/storage.test.js --reporter=dot`; `storage-faults-before.log` | FAIL, exit 1, 4/7 failed before changes |
| Initial focused fixed tests | same; `storage-faults-after.log` | PASS, exit 0, 7 tests before adding explicit quota regression |
| Full frontend | client `npm test -- --reporter=dot`; `frontend-final.log` | PASS, exit 0, 44 files/236 tests including 8 lifecycle + 4 policy cases |
| Production frontend | PowerShell `VITE_API_URL=/api/v1`, `VITE_WS_URL=''`, `VITE_DISABLE_WEBSOCKETS=false`, then `npm run build`; `build-final.log` | PASS, exit 0 |
| Lint | client `npm run lint`; `lint-final.log` | PASS, exit 0, zero errors/three pre-existing layout-export warnings |
| Backend | server `npm test -- --reporter=dot`; `backend-final.log` | PASS, exit 0, 5 files/194 tests |
| Production Chromium | client `STOREFRONT_PRODUCTION=true npx playwright test --config playwright.storefront.config.js phase5-storage-recovery.spec.js saved-data.spec.js storefront-cart-draft.spec.js unvisited-saved-views.spec.js phase10-reliability.spec.js role-navigation.spec.js`; `browser-final.log` | PASS, exit 0, 24/24 |
| Scoped whitespace | `git diff --check` on changed source/tests | PASS |

All failure/recovery checks retain the existing assertions, timeouts and role/tenant/offline behavior. No test skips or relaxed assertions were added. Quota is deliberately injected, not physical disk exhaustion; unexpected close/future-version/security exceptions use isolated fake-indexeddb unit fixtures. Native browser tests separately exercise real migration, blocked-upgrade and transaction persistence.

## Selected route/role evidence

| Matrix scope | Browser/device/condition | Result and limit |
|---|---|---|
| C01/C02/C04/C05/C06 and common storage failure | Chromium public catalog during native migration/two-tab blocked upgrade and snapshot quota; guest cart at 390px; restore revalidates price/stock/variants/coupon | PASS named cases; no blanket all-condition matrix signoff |
| Common offline, A03/A04/O03/S01/P01/D01/SA01/C07–C08 | Owner/staff/packer/delivery/admin/customer foreground routes and saved navigation/reload; slow/error/offline/reconnect; private data waits for verified scope; offline sign-out | PASS existing saved-data and role-navigation cases; account isolation preserved |
| O02/O09/O11/O23/P02 | Saved financial intent, purchase/stock/return response loss at 390/1440px; offline packing reload and exactly-once reconciliation | PASS existing fixture cases; no new automatic financial posting |
| O27 and common unvisited-route behavior | First unvisited offline Supplier Payments view, online recovery, later offline reload | PASS; controls/missing-data message remain and unrelated datasets are not downloaded |

## Remaining gates, decision and rollback

Overall Phase 5 remains **NOT COMPLETE/BLOCKED** for representative hosted/device/full permission/tenant/offline matrix, physical quota pressure, comprehensive per-view age/provenance, and usage-driven domain/recency retention choices. No representative staging URL, disposable staging identities or agreed physical devices are available. Those limits are not resolved by the harness or by excluding Phases 11/12. Existing app route/first-load/offline status behavior is retained; no broad UI redesign introduced.

Rollback only this resumption's storage lifecycle/transaction hunks and new test/harness/evidence files against the scoped exact pre-edit copy plus checkpoint/patch. Preserve the earlier Phase 5 weak cache/deduplication, Phase 4 sync work and unrelated edits. No database or snapshot schema migration is introduced, so old/new code can read the same retained data. Never clear drafts, identity/logout markers or outbox to roll back. Stop before Phase 6 and obtain approval under AGENTS.md rule 1.
