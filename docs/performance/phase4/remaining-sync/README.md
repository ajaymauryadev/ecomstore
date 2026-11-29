# Phase 4 remaining synchronization work — 28–29 November 2026

Scope: user approved continuing Phase 4 after the Phase 3 local repair. Phases 11/12 remain excluded. This is a bounded implementation resumption, not a waiver of the overall hosted/role/freshness acceptance gates.

## Checkpoint and inspected dependencies

Tag `codex/phase4-remaining-sync-20261128` at `e6a110e518effc4fc8749edbfeadb69788d4be94`; `.git/phase4-remaining-sync-pre-worktree.patch`, `.git/phase4-remaining-sync-pre-untracked.txt`, and exact scoped copies in `.git/phase4-remaining-sync-before-source/` preserve the dirty tracked baseline and inventory untracked prior work. The tag alone is not the dirty baseline. No unrelated commits, reset, clean, deployment or production writes.

Inspected master plan/matrix, earlier Phase 4 and Phase 10 evidence, synchronization middleware/helper/model, critical transaction callers, product/category/import/inbox controllers and routes, permissions/tenant filters, import preview, product optimistic revisions and stock ledger paths, revision client coordinator, domain socket batching, notification cache insertion, active/dormant query invalidation, saved packing replay, and isolated browser fixtures.

Phase 10 already commits financial/fulfillment changes and revisions together, but product/category transactions were not passing their request to that helper; toggles/archives/reorder/inbox read writes also still relied on the response-finish callback. A process death could therefore permanently lose their change counter. Another measured client gap: a reconnect arriving while an older revision response was held was discarded until the next minute heartbeat.

## Implemented behavior and changed files

- `server/src/controllers/product.controller.js`: existing create/edit/stock/bulk-price transactions now record revisions before commit. Toggle and archive writes now share that transaction boundary. Missing/foreign products still return 404 and cannot publish a revision. Keep server pricing/stock validation and exact response shapes.
- `server/src/controllers/category.controller.js`: create/edit/delete/reorder data and revisions share the commit; retain hierarchy/reference locks, tenant filters and API responses.
- `server/src/controllers/productImport.controller.js`: imported products, opening stock ledger and revisions commit together. Preview validation explicitly suppresses change publication and remains a read-only catalog operation.
- `server/src/controllers/notification.controller.js` and `server/src/utils/transaction.js`: inbox read/all-read and personal revision commit together. Notification routes use only `user:{recipient}`; do not increment tenant/platform counters for an inbox read. Existing recipient/owner-inbox filters and response shapes remain.
- `client/src/offline/savedData.js`: forced reconnect/session checks arriving during a running probe coalesce into one follow-up. Recheck the current epoch/scope, online/visibility/storage guards before that follow-up. Ignore results after coordinator stop. Keep minute probes, outbox independence, normal throttling and all domain sockets.
- `client/src/offline/savedData.test.jsx`: held older response + five reconnect events, one follow-up/touched active query, dormant query retention; stop discards queued follow-up and ignores older result.
- `server/test/api.security.test.js`: 15 catalog/category/import/personal-revision fault/recovery tests, including real process death after commit, foreign-tenant denial, exact one-counter increment and preview suppression. Existing tests remain intact.
- `client/e2e-isolated/phase4-sync-recovery.spec.js`: guest storefront at 390/1440px, separate authenticated actor changes product, guest has no socket; deliberately hold old revision bytes, send five reconnect events, then assert one follow-up, one product read and fresh name with no blank/error/overflow.
- `server/scripts/phase4-sync-benchmark.js`: isolated, repeatable loopback workload; never loads `.env` or accepts a database URI.

## Freshness ownership and retained fallbacks

| Domain | Actor / connected peer | Missed-event recovery | Decision |
|---|---|---|---|
| Orders, packing, delivery, financial transactions | Existing RTK mutation tags; domain sockets and scoped generic hints | Phase 10 durable tenant/platform counters; reconnect + minute probes | Retain all; no additional removal based on these narrower tests |
| Product/category/import | Existing mutation invalidation; scoped generic hints | Same-commit tenant/platform counters, including abrupt API process death | Durable boundary added; public endpoint still exposes catalog counters only |
| Inbox read/all-read | Existing mutation tags; recipient-scoped hint | Same-commit personal counter | Keep persisted inbox and notification event recovery; no broad tenant invalidation |
| Store/settings, coupons/offers, users, plans and other unconverted writes | Existing tags and socket hints | Some paths still publish counters after response | **Open gap**; no blanket durability claim and no polling/event removal |

The fixed 75ms event batching window remains. Domain + generic hints or an actor response can still refresh a key in separate windows; this resumption does not prove one GET per committed write for every domain. Do not remove those paths without full durable coverage and matched end-to-end traces.

## Measurements and raw evidence

Same Node v24.14.1/Mongo 7.0.14, disposable single-member WiredTiger replica set, pool 10, loopback HTTP, one product/11 notices, one warmup per route then ten sequential samples. Before/after use identical benchmark code, dependencies and fixture sizes. Baseline `node scripts/phase4-sync-benchmark.js ../docs/performance/phase4/remaining-sync/timing-before.json` before source changes; final after command uses `timing-after.json`, with no competing test/build processes. `timing-after.log` is an earlier exploratory run alongside a focused client test and is excluded from the comparison; `timing-after-final.log` is final. Baseline shutdown logged an ECONNRESET after evidence collection; process exit 0 and all reconciliation assertions passed.

| HTTP write | n per arm | Before p50/p95 ms | After p50/p95 ms |
|---|---:|---:|---:|
| Category create | 10 | 23.602 / 32.445 | 22.814 / 34.146 |
| Product edit | 10 | 26.780 / 40.639 | 26.557 / 35.705 |
| Inbox mark-read | 10 | 17.658 / 49.980 | 17.326 / 21.639 |

Raw samples, conditions and revision records: `timing-before.json`, `timing-after.json`. Both reconcile 11 categories, 11 read notices, product stock 10 and final name; tenant/platform counters 22 each and personal counter 11. These small local samples do not establish a general performance gain or staging overhead limit. Publication is now acknowledged within the transaction rather than after HTTP success.

Deterministic reconnect trace: one held old revision response + five signals during it. Baseline test **FAIL**, only one revision read and no recovery (`reconnect-before.log`); fixed trace **PASS**, two total revision reads and one affected active product GET, dormant filter retained. n=1 controlled scenario, not latency percentiles. An unchanged reconnect still probes counters without broad business refetches; existing six-minute/active-dormant tests are retained.

## Validation ledger

Commands from their respective package directories; PowerShell assigns build/runtime environment variables explicitly.

| Check | Command / raw log | Result |
|---|---|---|
| Pre-resumption current baseline | Phase 3 `remaining-ui/frontend-after.log`, `backend-final-sequential.log` | PASS 222 client / 179 backend tests on the exact prior source |
| Backend focused fault/recovery | `npx vitest run test/api.security.test.js -t 'Phase 4 durable' --pool=forks --poolOptions.forks.singleFork=true --reporter=dot`; `backend-focused.log` | PASS, exit 0, 15 selected tests; other tests intentionally filtered, not counted as pass |
| Client regression red | focused new reconnect test; `reconnect-before.log` | FAIL, exit 1, expected 2 probes/received 1 |
| Client focused fixed | savedData suite; `reconnect-after.log` | PASS 25 tests before adding stop regression; full final suite pending |
| Backend full final | `npm test -- --reporter=dot`; `backend-final.log` | PASS, exit 0, 5 files/194 tests |
| Frontend full final | `npm test -- --reporter=dot`; `frontend-final.log` | PASS, exit 0, 42 files/224 tests |
| Production build/lint | explicit `/api/v1`, empty WS override, enabled sockets; `npm run build`; `npm run lint`; `build-final.log`, `lint-final.log` | PASS, exit 0; lint zero errors/three pre-existing layout-export warnings |
| Affected production browsers | new reconnect + existing saved-data, notification, role, catalog/category and fulfillment suites; `browser-final-verified.log` | PASS, exit 0, 28/28 Chromium production-preview cases |

Initial expanded production run: `STOREFRONT_PRODUCTION=true npx playwright test --config playwright.storefront.config.js phase4-sync-recovery.spec.js saved-data.spec.js phase3-notifications.spec.js role-navigation.spec.js category-browsing.spec.js owner-fulfillment.spec.js phase10-reliability.spec.js`, **FAIL**, exit 1, 27 PASS/1 FAIL (`browser-final.log`). The new desktop test timed out awaiting the first public revision baseline; the mobile case passed after the minute heartbeat. Corrected only test setup to request that initial baseline explicitly through the existing reconnect event after the catalog is visible; the deliberately held old response, five reconnect signals, two-probe/one-product-read assertions and timeout remain unchanged. The full same-command rerun is `browser-final-verified.log`.

Final rerun **PASS 28/28**, exit 0. New race cases pass at 390px/1440px (2.8s/2.2s test duration, not a freshness performance metric). The fixture logs an ECONNRESET after the last assertion and `server shutting down`; retain it as teardown noise, not a failed or blocked browser assertion. It does not provide hosted shutdown/drain evidence. Lint has only the same three existing warnings. Scoped `git diff --check` passes. No full-matrix or general duplicate-request improvement is claimed.

| Matrix cases | Role / route / conditions in selected browser tests | Coverage limit |
|---|---|---|
| C01–C03, O03 | Guest storefront at 390/1440px with owner API mutation; old revision bytes held, five reconnect signals, no guest socket; catalog category/search/filter hierarchy, scroll, reload/back and keyboard sheets | Assertions require one follow-up and one active product read; not all catalog/tenant/network combinations |
| O01/S01/P01/D01/SA01 and selected protected owner routes | Five-role foreground navigation, API/runtime errors and denied routes from `role-navigation`; Chromium production preview | Route smoke and named interactions, not every permission combination |
| C07–C08/O03/O34 and common offline/reconnect conditions | Saved content through slow/error/offline/recovery, offline sign-out/reload, scoped saved screen restoration; inbox exact-key filters/error/retry at 390/1365px | Fixture conditions only; not field freshness percentiles |
| O16–O19/P01–P02 | Owner/employee packing, verification and delivery in one session; offline packing reload and exactly-once replay | Existing scenario assertions retained; not every assignment/conflict possibility |
| O09/O11/O23 | Purchase, stock adjustment and return with lost committed HTTP response at 390/1440px | Existing idempotency/stock/receipt assertions retained; not full financial workload |

The 15 new backend tests additionally cover O03–O06/O11/O34 API transaction rollback, tenant isolation, import preview, single revision increment, and process death immediately after catalog commit. Mutation response schemas and public revision privacy remain asserted. No complete matrix-cell PASS is inferred from these selected interactions.

## Acceptance and rollback

Required local failures must be fixed before next-phase approval. Hosted matched domain traces/freshness lag, full role/tenant/network/device matrix and durable publication for remaining unconverted mutation families are **BLOCKED/open**, not passed by these local tests. No staging URL/disposable staging accounts or agreed hosted resource fixture is available. The phase remains **NOT COMPLETE** until its full gates are evidenced. Phases 11/12 remain excluded.

Rollback only this resumption's controller/helper/client/test changes using the exact pre-edit copies plus saved baseline patch; preserve all earlier Phase 10 work. Revert the personal helper/controller changes together. No schema/data migration is required. Restore prior client coordinator if reconnect behavior regresses, retaining the 60s fallback and scoped events. Do not delete drafts/outbox, counters or mutation receipt history. Stop for approval before beginning another phase under AGENTS.md rule 1.
