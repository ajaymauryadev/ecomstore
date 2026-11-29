# Phase 10 resumption — restart, recovery and retry authorization

29 November 2026. **Expanded local gates PASS; overall Phase 10 remains BLOCKED / NOT COMPLETE for release acceptance.** This resumption expands missing local fault/recovery evidence on top of the existing implementation. No runtime defect was exposed by these new tests, and no application/controller/authorization/financial calculation/dependency change was made. No deployment or production-data operation; Phases 11/12 remain excluded.

## Inspection and changes

Inspected transaction retry/commit handling, deferred notification publication, order/mutation receipt fingerprints and unique indexes, purchase/stock/return callers and routes, current-user authorization, client persisted submission scope/manual retry, backup capture/redaction/reconciliation/restore, existing restart fixture and prior Phase 10 evidence. Notification publication already catches transport failures, and existing receipt services already protect the scenarios below; they were retained rather than changed speculatively.

Changed code files:

- `server/test/api.security.test.js`: five new regression cases in `Phase 10 restart and recovered receipt gates`. Reuses the existing real child-process failure fixture and a helper that shuts down only its own child. Every database/media target is disposable.
- `client/e2e-isolated/phase10-reliability.spec.js`: extend both existing mobile/desktop lost-response cases to reload and reconnect before manual purchase retry. All original purchase/stock/return assertions remain.
- This evidence and `ECOMSTORE_IMPLEMENTATION_PROGRESS.md`.

## New backend fault gates

| Case | Actual failure/boundary | Required result |
|---|---|---|
| Purchase restart | Child exits 77 immediately after Mongo acknowledges commit, before HTTP confirmation | Fresh child replays same receipt twice, changed body gets 409; one purchase/ledger/audit, stock20→22, supplier purchased60/paid20/pending40 |
| Stock adjustment restart | Same post-commit process exit | Fresh child returns original stock18/change−2 without a new movement/audit; changed body gets409 |
| Return restart | Same exit after return reservation/receipt commit | Fresh child returns same return twice; quantity reserved once; duplicate approval restocks once, stock20→18 after sale→19 after return, one RETURN_IN row |
| Retry authorization | Retry uses another authorized actor, revoked permission, inactive account, old token version, then fresh valid token | Other actor409; revoked permission403; inactive/revoked token401; authorized original actor replays200; financial state unchanged |
| Restore then HTTP retry | Capture recovery archive, restore isolated DB/media, assert ready/reconciliation, start fresh child against restored DB | Original purchase receipt replays200 with same ID/private fields redacted; changed body409; source and restored financial snapshots unchanged, one purchase/ledger, stock2, supplier60/20/40 |

Restart cases compare raw product/order/purchase/return/ledger/supplier/audit/inbox/revision snapshots before and after replay, and verify a foreign product remains unchanged. These are explicit scenario assertions, not universal exactly-once delivery or complete matrix claims. Actual unique-index rollout remains a release prerequisite where automatic index creation is disabled; no production index was created here.

`focused-initial.log`: **PASS5/5**, 198 other tests explicitly skipped by the test-name filter. This is a coverage addition against an already working implementation; no failing-before defect or runtime fix is claimed. The full backend run is separate and must pass all tests.

Reproduce from `server`:

```powershell
npm test -- --reporter=dot -t 'Phase 10 restart and recovered receipt gates'
npm test -- --reporter=dot
```

## Browser retry evidence

Both 390px and1440px cases commit a purchase but abort its HTTP response, wait for a retry intent, reload the document, and verify the retry still exists. A native offline→online transition then produces **zero purchase POSTs during the one-second observation window**. The cashier edits the form and explicitly retries; the request must still carry the original payload/key, return the original receipt and leave one purchase/ledger movement. Existing lost-response adjustment/return checks then run unchanged. This bounded observation and existing manual-outbox implementation support manual retry behavior; it is not a claim to have observed all future timers or physical network conditions.

`browser-focused.log`: **PASS2/2**, production Chromium, disposable Mongo/API, external fonts stubbed. No backend state or browser assertion was weakened to pass. The final expanded browser run adds bill settlement, POS, supplier/Udhar, daily closing, fulfillment, realtime, synchronization, saved-data/roles and stock history cases.

## Source, build and performance evidence

The refreshed Babel inventory parses455 files with no errors. [Source comparison](source-comparison.json) against the immediately preceding accepted Phase9 inventory confirms only the two expected test files differ; all174 runtime contract hashes and package/lockfile hashes agree. Routes/API and runtime source are unchanged. An initial comparator was started before its generated input existed; that invalid intermediate result was discarded and the comparison rerun after successful inventory completion. It is not a failed application gate.

[Bundle verification](bundle-verification.json) compares the fresh production rebuild with the accepted inventory already reverified in Phase9, using the same dependencies/build environment: API `/api/v1`, empty WS override, websockets enabled. Every asset filename/raw/gzip entry matches: application JS **1,601,949 raw /506,031 gzip B**, **111** precache entries/**1,767,184 raw B**, worker **8,584 raw /3,539 gzip B**. These are single deterministic inventories, not latency samples.

No runtime optimization occurred, so new before/after API latency or p50/p95 comparisons are not applicable. Test wall time includes replica setup/process startup/intentional death and is not an endpoint performance benchmark. Prior Phase10 raw POS timing evidence is retained separately and no speedup/capacity claim is made here.

## Validation and acceptance limits

- `frontend-final.log`: **PASS244/244**, 44 files.
- `backend-final.log`: **PASS203/203**, 5 files, including all five new fault gates and existing financial/stock/tenant/encrypted-recovery cases.
- `build-final.log`: production build **PASS**.
- `lint-final.log`: **PASS**, zero errors and three pre-existing layout export warnings.
- `browser-final.log`: **PASS49/49**, exit0. One worker, production preview, disposable replica set/API and local font fixture. Specs: phase10-reliability, pos-walkin, udhar-split, supplier-payments, bill-settlement, daily-closing-expenses, owner-fulfillment, cart-payment-regressions, realtime-work, search-buy-assignment, saved-data, role-navigation, phase4-sync-recovery and phase7-stock-ledger. Earlier evidence outputs are untouched. Fixture connection-reset diagnostics remain in the log; no failed assertion is waived.

**BLOCKED:** no representative disposable staging URL/accounts, agreed multi-replica/fault/load harness, operational vault/provider credentials or recovery host. Hosted concurrent financial invariants, tail latency/contention, full permission/tenant/device matrix, backup retention/alerts and recovery after provider/host loss remain unverified. Local isolated archive/HTTP replay is not the operator-controlled vault/host recovery drill. Existing encrypted archive/corruption/restore tests remain part of the full backend suite.

The overall phase must remain open despite local passes; earlier phase blockers are unchanged. Do not start Phase11 or12: both are excluded by the user.

## Checkpoint and rollback

Tag `codex/phase10-remaining-integrity-20261129` at `e6a110e518effc4fc8749edbfeadb69788d4be94`; `.git/phase10-remaining-integrity-pre-worktree.patch`, pre-untracked inventory and exact source/tracker copies in `.git/phase10-remaining-integrity-before-source/`. The tag alone does not capture the dirty baseline. Earlier phase/user work is preserved; no combined commit/reset/clean.

To reverse this resumption, reviewably restore only the new API-test describe and browser reload/reconnect assertions from exact copies, plus tracker/evidence. The restart fixture was inspected/snapshotted but unchanged. There is no runtime rollback, DB migration, receipt deletion, cache clearing or automatic deployment. Earlier Phase10 implementation retains its separately recorded paired rollback instructions.
