# Phase 7 backend/MongoDB evidence — 28 November 2026

**Status: partial; Phase 7 gate is not complete.** The only retained production query change is a partial index for completed packing sessions. No production database, deployment, pool size, API contract, search semantics, stock or financial mutation code changed.

Checkpoint: `codex/phase7-pre-backend-20261128` at `e6a110e518effc4fc8749edbfeadb69788d4be94`. The pre-existing tracked worktree diff is preserved in `.git/phase7-pre-worktree.patch`; the pre-existing untracked path list is `.git/phase7-pre-untracked.txt`. These are local rollback references, not commits. The index is additive; existing indexes are retained.

## Disposable query fixture

Run `node server/scripts/phase7-query-benchmark.js docs/performance/phase7/query-benchmark.json` from the repository root with output path adjusted for the working directory. The command used was `node scripts/phase7-query-benchmark.js ../docs/performance/phase7/query-benchmark.json` from `server`. It creates its own `mongodb-memory-server`, never reads `.env`, and inserts 5,000 products, 10,000 orders, 10,000 notifications, and 10,000 packing sessions **per tenant** for two tenants. The fixture is synthetic and has one variant per product. Each query has 30 warm sequential samples; [raw samples and `executionStats`](query-benchmark.json) include keys/documents examined and p50/p95. This is Mongo query time, not HTTP or staging latency. The price and inventory benchmark pipelines reproduce their costly shape, but omit some production fields and therefore do not prove full response equivalence.

| Query | Before keys/docs | Blocking sort | Before p50/p95 ms | Candidate p50/p95 ms | Decision |
|---|---:|---|---:|---:|---|
| Catalog regex `café` | 944/944 | no | 2.712/3.390 | — | Retain exact regex behavior. |
| Storefront price | 3,857/3,857 | yes | 10.795/12.067 | 12.696/14.749 | Narrow projection plus self lookup was slower; rejected. |
| Deep catalog page 4,000 | 4,024/24 | no | 2.412/2.766 | — | No cursor migration without a demonstrated route latency issue. |
| Completed packing queue | 9,000/9,000 | yes | 9.384/9.923 | **0.552/0.677**, 20/20 keys/docs, no sort | Add partial index. Same 20 IDs and count. |
| Inventory summary shape | 4,500/4,500 | no | 13.123/14.693 | 13.413/15.114 | Narrow projection was slower; rejected. Group totals and sorted product IDs reconciled. |
| Delivered sales aggregate | 2,160/2,160 | no | 2.725/3.210 | — | Existing date/status index sufficient in this fixture. |
| Owner notification inbox | 117/117 | no | 0.681/0.818 | — | Existing index sufficient in this fixture. |

The partial packing index is `{ tenantId: 1, completedAt: -1 }` with `partialFilterExpression: { status: 'completed' }`. It is tenant scoped and matches the unchanged queue filter/sort. Creating it increased index bytes by 200,704 in this disposable fixture. Five sequential 500-document *rejected* write batches (ms) were before `[8.117,6.864,6.361,6.704,7.019]`, after `[6.707,6.530,6.545,7.699,7.075]`; this is too small and noisy to infer a write speedup. A concurrent mix of 40 queue reads and 40 rejected writes gave read p50/p95 46.759/74.328 ms before and 9.145/15.521 after; write p50/p95 19.490/45.508 before and 9.734/13.505 after. These are local single-process samples, with a growing collection, not a staging capacity claim. Completed-session write overhead and build time on staging remain unmeasured.

## Validation

- Backend `npm test -- --reporter=dot`: **PASS**, 5 files/167 tests after adding `phase7QueryPlan.test.js`. The new test creates the index without dropping the old one and checks tenant scope, deep page/order/count equality, and no blocking sort.
- Frontend `npm test -- --reporter=dot`: **PASS**, 39 files/196 tests.
- Production frontend `VITE_API_URL=/api/v1 VITE_WS_URL='' VITE_DISABLE_WEBSOCKETS=false npm run build`: **PASS**.
- Chromium disposable API/production preview: **PASS**, 11/11 `category-browsing`, `role-navigation`, `owner-fulfillment`; **PASS**, 7/7 `performance-loading`, `phase3-notifications`, `daily-closing-expenses`, `search-buy-assignment`. These cover selected C01/C02, O01/O03/O11/O14/O34, packing, reports, staff and super-admin navigation. They do not constitute every affected matrix case or load condition.
- Existing backend tests cover stock, order, payment and backup reconciliation. The new concurrent benchmark only mixes packing queue reads with rejected-session writes; **concurrent stock/financial mutations alongside report reads are unverified**.

## Remaining gates and rollout

**BLOCKED:** representative staging/production per-tenant cardinalities, real workload mix, cache/network/server conditions, p95 budget agreement, write/index build cost, full report pipelines and timezone boundaries, 5k+ search equivalence across Unicode/case/diacritics/inactive variants, category descendants, empty/deep pages, and concurrent stock/finance report reconciliation. No staging credentials or read-only traces are available in this workspace. The local benchmark cannot certify the overall Phase 7 acceptance gate. In particular, price and inventory remain expensive on the local fixture; no safe candidate measured faster.

On an authorized disposable staging tenant, create the additive index and verify `explain('executionStats')` plus application page/count equivalence before rollout. Mongoose `autoIndex` may create the declared index where enabled; where disabled, use a controlled index migration. Do not drop an existing index. To roll back the code, revert the `PackingSession` index declaration against the checkpoint while preserving unrelated work. Drop `packing_completed_queue` only in a separately reviewed migration after confirming no deployed reader relies on it. No production data was touched here.
