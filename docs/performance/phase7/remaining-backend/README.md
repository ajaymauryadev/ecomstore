# Phase 7 resumption — product stock history, 29 November 2026

Local implementation is validated by the logs below. **Overall Phase 7 remains BLOCKED / NOT COMPLETE** for representative staging query plans, agreed endpoint budgets and the full search/report/role matrix. This evidence supplements the earlier completed-packing-queue work; it does not replace its evidence or sign off other query families. No deployment or production data/index operation was performed. Phases 11 and 12 remain excluded.

## Change and inspection

Inspected the stock-history route, inventory caller and model indexes, catalog search/price/active-variant logic, dashboard/report/sales aggregations, notification and packing queries, tenant authorization, existing tests and the route/role matrix. Product history orders all packs by `createdAt` but the existing product index places `variantId` before that sort field. The paired fixture demonstrated a blocking sort over 20,000 keys for the unfiltered product history.

- `server/src/models/StockLedger.js`: additive named `{ tenantId: 1, productId: 1, createdAt: -1 }` index, `stock_ledger_product_history`. Existing indexes retained.
- `server/src/controllers/inventory.controller.js`: use the measured index for product history without variant or movement filters. An unavailable/hidden index (Mongo code 2 or 27 with an index/hint error) retries the original query once. Other database errors propagate. Filtered queries retain optimizer selection; count, population, sorting, pagination and tenant filters are unchanged.
- `server/test/phase7QueryPlan.test.js`: declaration, page/order/count/empty/deep/filter/tenant equivalence and indexed-plan checks. Reuses an already compiled Mongoose model in the single-fork suite.
- `server/test/api.security.test.js`: real hidden-index fallback, exact pages and combined filters, tenant/role denial, six concurrent POS submissions alongside inventory/report reads and final authoritative stock/money/ledger reconciliation.
- `client/e2e-isolated/phase7-stock-ledger.spec.js`: real production mobile/desktop history, next page, variant/movement filters, empty result and overflow checks.
- `server/scripts/phase7-ledger-benchmark.js`: standalone disposable paired Mongo benchmark, raw samples and correctness assertions. No `.env` or external database URI is loaded.
- This evidence and `ECOMSTORE_IMPLEMENTATION_PROGRESS.md`.

No cursor/API/search-semantic redesign or financial calculation change was made. The measured deep page still scans skipped index keys; this bounds a local improvement rather than eliminating the cost of `skip`.

## Paired measurement protocol

Run from `server`: `node scripts/phase7-ledger-benchmark.js ../docs/performance/phase7/remaining-backend/ledger-benchmark-final.json`.

Node 24.14.1, Mongo 7.0.14/WiredTiger, local Windows host, connection pool 10. Two collections in the same disposable process/database receive identical documents and all existing schema indexes; the after collection alone adds the candidate index. Each tenant has 20,000 target-product entries across 20 variants and 1,000 entries for another product: 42,000 rows total. Unique permuted timestamps keep exact ordering assertions meaningful. Two query warmups, then 30 sequential samples per arm/case; p50/p95 are nearest rank. Read measurements exclude HTTP, Mongoose population and the separate count query. Do not interpret them as API latency or hosted capacity.

The final after arm hints first/deep/empty unfiltered history, matching the controller. Variant and synthetic date cases remain unhinted. Every pair asserts identical ordered IDs and counts. The date case is a supplementary raw-query shape, **not an API date-filter feature**. One process runs before then after per pair; cache/order and host noise remain limitations, and repeated initial runs are retained.

| Query (n=30/arm, ms) | Before p50 / p95 | After p50 / p95 | Keys before → after | Blocking sort before → after |
|---|---:|---:|---:|---|
| First 20 product entries | 56.234 / 65.834 | 2.143 / 6.932 | 20,000 → 20 | yes → no |
| Skip 15,000, take 20 | 95.125 / 118.261 | 31.687 / 37.089 | 20,000 → 15,020 | yes → no |
| Variant page | 1.644 / 2.000 | 1.665 / 2.398 | 20 → 20 | no → no |
| Synthetic date bound | 5.518 / 6.347 | 1.773 / 2.314 | 1,022 → 20 | yes → no |
| Empty product | 1.548 / 1.878 | 1.321 / 1.663 | 0 → 0 | no → no |

Returned document examinations are 20 in each populated case and 0 for empty history. Full winning plans, hints, raw samples and IDs are in [final JSON](ledger-benchmark-final.json). No improvement is claimed for variant queries.

### Rejected index-only prototype

[Initial](ledger-benchmark.json) and [repeat](ledger-benchmark-repeat.json) raw runs leave the candidate unhinted. First-page p95 improved (20.165→2.177 and 65.780→6.104 ms), but deep-page p95 **regressed** (32.093→92.146 and 106.379→248.484 ms). Initial deep reads trialled competing plans after the first-page query populated the plan cache, then settled. The controller's narrow hint plus unavailable-index fallback addresses this observed regression. The final paired run above measures that final query shape. The older runs are retained as failed prototype evidence, not silently excluded favorable samples.

### Storage, writes and concurrent correctness

One local candidate index build: 255.311 ms; additional reported index storage: 450,560 bytes. This is one fixture/sample, not a production build forecast or storage budget acceptance.

Five identical 100-document insert batches per collection: before p50/p95 6.497/9.802 ms; after 6.556/7.434 ms. Twenty mixed read/write samples: before read p50/p95 196.286/313.143 ms and write 9.072/142.380 ms; after read 19.458/30.084 ms and write 19.278/26.388 ms. The mixed write median worsens; the small write samples do not establish acceptable production write overhead or a general write speedup. Raw samples are in the final JSON. Both collections finish with the same 42,520 rows and tenant assertions pass. Synthetic direct inserts do not represent financial submissions.

Separately, the actual API test performs six concurrent POS submissions plus inventory dashboard, ledger, daily sales, overview and profit/loss reads. Each submission returns 201, reads return 200; after quiescence six orders, exact authoritative sales/received totals, stock 100→94, six matching ledger transitions and unchanged foreign-tenant state reconcile. Existing purchase/return/payment/replay/rollback tests also run in the full backend suite.

## Validation and limits

- `index-before.log`: expected red check before adding the index (one missing-declaration failure, existing queue case passes).
- `focused-after.log`: the two selected API cases passed, but combined test collection failed with `OverwriteModelError`. Corrected test model initialization to reuse the existing registry; production model code was not relaxed.
- `focused-verified.log`: three selected API/index tests pass. `fallback-verified.log`: all three selected API cases pass, including an index hidden in the disposable database. Skipped tests in these targeted runs are not counted as passes.
- `backend-final.log`: **PASS**, 5 files / 198 tests.
- `frontend-final.log`: **PASS**, 44 files / 240 tests.
- `build-final.log`: **PASS**, production build with same-origin `/api/v1`, websockets enabled and no explicit WS override.
- `lint-final.log`: **PASS**, zero errors; three pre-existing layout export warnings.
- `browser-final.log`: **PASS**, 20/20 selected production Chromium cases, process exit 0. Uses a disposable Mongo/API fixture, service workers blocked by the established fixture, one worker, 390/1440 px stock-history cases. Coverage includes O13 chronology/page/filters plus selected catalog/category/search, role navigation, inventory/purchase/return recovery, packing/delivery, daily closing and inbox workflows. It is not full matrix coverage. The log includes a Mongo `ECONNRESET` during fixture shutdown after all cases completed; this cleanup diagnostic is retained and was not a failed assertion or in-test request.

**BLOCKED:** no disposable staging URL/accounts, agreed representative cardinalities/device/network/server conditions, hosted read/write/index budgets or operational traces. Full case/diacritic/price/inactive-variant/date/time-zone/report pipeline and complete role/permission matrix acceptance remain open. A repeated local query win is not a release acceptance gate. Existing packing-index write/storage rollout acceptance also remains outside this stock-ledger measurement.

## Checkpoint, rollout and rollback

Pre-edit tag `codex/phase7-remaining-backend-20261129` at `e6a110e518effc4fc8749edbfeadb69788d4be94`; `.git/phase7-remaining-backend-pre-worktree.patch`, `.git/phase7-remaining-backend-pre-untracked.txt` and exact copies in `.git/phase7-remaining-backend-before-source/` preserve the already dirty baseline. The tag alone does not capture that dirty tree. No combined phase commit, reset or cleanup was made.

Index declaration is additive. On installations with automatic index creation disabled, a reviewed migration must create and verify the named index and its representative query/write plan before enabling release acceptance. The fallback preserves availability before index creation or while it is hidden. No existing index should be dropped on the strength of this fixture.

Rollback by reviewably restoring only this phase's controller/model hunks from the exact pre-edit copies, preserving earlier phase and user changes. The additive index may remain while query code is rolled back; hiding/dropping it requires a separately reviewed migration on the intended database. Never reset the complete worktree to the tag.
