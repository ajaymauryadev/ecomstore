# Phase 12 backend and MongoDB measurements — 3 December 2026

## Scope and checkpoint

SK-09, SK-11, SK-13, SK-14 and SK-15 were investigated. The only runtime optimization is a tenant-scoped batch product read inside the POS transaction. The request still uses the same server price calculation, per-line stock reservation, idempotency handling and ledger writes. Sampled diagnostics now give distinct route templates to catalog, owner product list, POS and customer order submission without logging slugs or request bodies.

The prechange tracked working tree is `refs/codex/phase12-prechange-20261203` (`9ab1d66377f7ffe869a553f380aaa23bb60c11da`). The pre-existing tracked patch and untracked inventory are under `.git/phase12-prechange-*`. This checkpoint predates Phase 12 changes and includes the dirty tracked Phase 01–11 workspace; it does not include pre-existing untracked files. Roll back only the Phase 12 edits to `server/src/controllers/pos.controller.js`, `server/src/middleware/performanceDiagnostics.js`, their tests, and the new Phase 12 benchmark/config/evidence files.

## Workloads and measurements

All benchmark data is disposable. Node 24.14.1, MongoDB 7.0.14, one WiredTiger replica-set member, loopback, two synthetic stores, pool 10 (except the explicit pool 20 trial), the same scripts and fixture sizes, and sequential benchmark runs. No hosted capacity claim follows from these data. Raw results: [query/explain and index usage](query-comparator.json), [API before](api-before.json), [API after](api-after.json), [pool 20 trial](api-pool20.json), [POS before](pos-before.json), [POS after](pos-after.json), [POS repeat and checkout](pos-checkout-after.json). `phase12-query-benchmark.js`, `phase12-api-benchmark.js`, and `phase12-pos-benchmark.js` are reproducible commands from repository root: `node server/scripts/<name>.js <output.json>`. The query fixture approximates catalog shapes; it is not an API response-equivalence comparator. The API script uses real HTTP, auth and response serialization; its 2 sequential and 8 four-concurrent samples per route make p99 only an exploratory maximum.

| Four-concurrent API request | p95 before→after ms | p99 before→after ms | Throughput before→after req/s | Decision |
| --- | ---: | ---: | ---: | --- |
| Catalog search | 68.02→56.30 | 68.02→56.30 | 63.36→74.01 | Unchanged; small run, no supported speedup claim |
| Catalog price sort | 58.31→83.29 | 58.31→83.29 | 70.44→58.58 | Unchanged; variable and still expensive |
| Catalog page 150 | 34.35→31.22 | 34.35→31.22 | 118.35→127.60 | Unchanged |
| Owner POS catalog | 19.02→18.70 | 19.02→18.70 | 208.69→218.99 | Unchanged |
| Dashboard | 75.97→73.40 | 75.97→73.40 | 57.03→54.31 | Unchanged |
| Daily sales | 17.23→17.96 | 17.23→17.96 | 251.79→236.62 | Unchanged |
| Profit/loss | 24.63→22.77 | 24.63→22.77 | 175.42→185.10 | Unchanged |
| Inventory list | 19.35→17.61 | 19.35→17.61 | 218.81→230.28 | Unchanged |

The API JSON also records each latency sample, query command count, response size, CPU/request, RSS before/after, event-loop lag p99, checkout-wait samples and errors (zero successful-request errors). Query `executionStats` for the 5k-products-per-tenant fixture: search 944 keys/docs; price sort 3,857 keys/docs with blocking sort; page 150 4,024 keys/24 docs; inventory 4,500 keys/docs; daily sales aggregation 2,160 keys/docs. The narrow price-sort projection/lookup candidate returned identical IDs but had p50 12.94→16.10 ms and p95 13.60→23.88 ms in the repeated query run, so it was not applied. The 20-connection trial improved dashboard p95 75.97→57.81 ms while worsening price sort 58.31→80.36 and daily sales 17.23→25.43 ms; no pool change was applied. These runs do not demonstrate a stable dashboard or report calculation change. Search matching, sort order, counts and page semantics remain intact.

The 12-item POS bill showed 59→48 MongoDB commands/request in all ten samples after batching the product read, with 10 orders, 120 ledger rows, stock 100→90 per product, and zero cross-tenant orders in both arms. p50/p95/p99 were 75.79/218.11/218.11→66.30/179.43/179.43 ms; throughput 10.33→12.57 bills/s and errors 0→0. A second after run was 60.51/159.20/159.20 ms. The first sample in each fresh-process run dominated p95, so the latency values are exploratory; the deterministic 11-command reduction is the supported improvement. Checkout was measured separately with unchanged code: 10 single-item self-pickup orders, 17 commands each, p50/p95/p99 24.77/29.15/29.15 ms, 1,142-byte responses, zero errors, ten orders and stock 90→80. Checkout remains database authoritative.

The fixture's `$indexStats` and explain results are in the query JSON. They cannot prove an index is unused in production; no indexes were removed or added. Auth still checks the user, live refresh session, store membership and store policy on protected requests. The tested workloads did not justify a revocation cache, Redis, denormalization, or a larger pool.

## Gates and decision

Backend suite: **PASS**, 5 files/237 tests ([log](backend-test.log)); frontend suite: **PASS**, 44 files/257 tests ([log](frontend-test.log)); explicit `/api/v1` production build: **PASS** ([log](frontend-build.log)); backend lint: **PASS** ([log](backend-lint.log)). Production Chromium selected C01/C06, O01/O02/O03/O28/O29 and role navigation: **FAIL**, 16/17 passed; O02 at 1440×900 again failed the existing Collect Payment button `toBeInViewport` assertion ([log](browser.log)). This same issue was documented in Phase 10 before the Phase 12 change. It is still a required failed gate. Full hosted multi-role/device load and field data, checkout before/after under a changed code arm, and representative production index usage are **BLOCKED** by the absence of a suitable staging environment and workload. Phase 12 is **not complete**.

