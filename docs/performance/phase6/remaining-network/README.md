# Phase 6 remaining API/network work — 29 November 2026

User approved Phase 6 after the Phase 5 resumption. Phases 11/12 remain excluded. This resumption fixes demonstrated stale speculative intents and adds selected network/search/timeout evidence. Overall Phase 6 is not signed off by these local results.

## Checkpoint and inspected dependencies

Tag `codex/phase6-remaining-network-20261129` at `e6a110e518effc4fc8749edbfeadb69788d4be94`; `.git/phase6-remaining-network-pre-worktree.patch`, pre-untracked inventory and exact copies in `.git/phase6-remaining-network-before-source/`. The tag alone does not preserve the dirty baseline; use the patch/copies. Existing Phase 1–10 changes and unrelated files were preserved. No unrelated commit, reset/clean, deployment or production-data write.

Inspected master plan/matrix, previous Phase 6 evidence, hover/keyboard/pointer prefetch, adjacent-page scheduling, foreground readiness, public warmup, auth scope epochs, query deduplication, continuous catalog ownership, StoreSearch and owner search, API cooldown/reauth/timeout behavior, POS timeout override, installed RTK fetch implementation, backend shared-IP budgets, and disposable fixture/browser cases.

## Implemented change

Runtime file: `client/src/hooks/useNavigationPrefetch.js`. A delayed hover/focus intent captures the session epoch and target URL, then verifies that the epoch and connected link target still match before prefetching. A stale intent cannot start requests under another account/store or preload a link's previous destination. A fresh focus/pointer intent still runs normally; constrained-network/foreground guards remain.

Before source: two new tests reproduce **2 FAIL/3 PASS** (`intent-before.log`), including one speculative product read after switching accounts during the 75ms dwell. After: zero reads for that stale intent, and one read after a fresh focus; changed-link intent is discarded. This is one controlled request-count scenario per condition, not p50/p95 network latency evidence.

Preserve response fields/projections, pagination totals, list/count semantics, rate limits, session refresh rules, network timeouts, write idempotency, stock/financial correctness and offline capabilities. Do not abort an old RTK request when another subscriber may still need it. No ownership-safe cancellation mechanism or field-removal benefit was established, so shared search requests continue to complete in their own cache keys. Tests prove their old result cannot replace current search results.

Changed/new tests:

- `client/src/hooks/useNavigationPrefetch.test.jsx`: old-scope and changed-href intent rejection, fresh-focus recovery; previous hover/focus/cancel/foreground tests retained.
- `client/src/api/baseApi.test.js`: default write remains pending at 14,999ms, returns TIMEOUT_ERROR after the existing 15s boundary, does not replay for another virtual minute, and keeps session identity. Two identical readers share one request; removing one subscription does not abort the remaining consumer. Default timeout tested here; actual POS's existing 30s override remains.
- `client/e2e-isolated/phase6-search-races.spec.js`: native production Chromium at 390/1440px, controlled network latency/throughput and reported 3g, real disposable API search responses; hold old Rice suggestion response, complete newer Dal search, release old response, assert only Dal remains clickable and opens the correct product. Exactly one request per suggestion/search key.
- `client/e2e-isolated/phase6-network-measurements.spec.js`: reproducible cold/warm guest and owner API waterfalls under normal and controlled constrained profiles. Same protocol in both arms; no test hooks in production UI.

## Network measurements

`network-before.json`, `network-after.json`, `network-comparison.json` contain raw request samples, counts, encoded bytes, response/total durations, useful-content times and p50/p95/p99 summaries. Twelve fresh contexts per arm: 3 × guest/owner × normal/constrained. Both use Chromium 140.0.7339.16, 1365×768, SW blocked, empty external font CSS, one disposable fixture with 61 products, same seed schema/cardinalities, fresh-context cold then same-context Categories detour and warm revisit. Fixture IDs/timestamps are newly generated per arm and can affect compressed response byte counts. No cookies, authorization headers or response bodies are recorded.

Normal: loopback with reported `navigator.connection.effectiveType='4g'`. Constrained: CDP actual transport emulation, 100ms latency, 250,000 download B/s, 125,000 upload B/s, reported 3g. This is a controlled profile, not physical mobile connectivity. No CPU throttling; host scheduling and process load are not a controlled dedicated-device environment.

Baseline uses the prior Phase 5 production build before the hook fix was rebuilt. Final build explicitly uses `/api/v1`, empty WS override and enabled sockets. Commands from `client`:

```powershell
$env:STOREFRONT_PRODUCTION='true'
$env:PHASE6_NETWORK_OUTPUT='../docs/performance/phase6/remaining-network/network-before.json'
npx playwright test --config playwright.storefront.config.js phase6-network-measurements.spec.js
# After the explicitly configured production build:
$env:PHASE6_NETWORK_OUTPUT='../docs/performance/phase6/remaining-network/network-after.json'
npx playwright test --config playwright.storefront.config.js phase6-network-measurements.spec.js
```

| Profile/role | Cold GETs before→after | Cold API encoded-byte p50 before→after | Warm GETs/bytes, both arms | Cold useful-content p50/p95 ms before→after |
|---|---:|---:|---:|---:|
| Normal guest | 3→3 | 4,463→4,496 | 0 / 0 | 534/544→797/1,422 |
| Normal owner | 9→9 | 12,444→12,452 | 0 / 0 | 497/525→1,249/1,293 |
| Constrained guest | 3→3 | 4,463→4,496 | 0 / 0 | 2,888/2,900→3,081/3,112 |
| Constrained owner | 8→8 | 10,786→10,786 | 0 / 0 | 3,011/3,087→2,890/2,934 |

Counts unchanged by the new rare-intent guard during steady normal navigation. The existing 3g scheduler avoids the owner's adjacent page read while foreground page 1 still loads; this resumption does not claim to have newly implemented that prior behavior. List/count data and secondary live inbox/queue reads are retained for current workflows. Every recorded GET finished; no 429 or 5xx in either sampled arm. This is not a shared-IP load/rate-limit improvement claim.

Three contexts/profile means route p95/p99 are maxima, not stable tail estimates. Client-observed API duration samples are n=9 guest or n=27/n=24 owner per profile/arm; they include browser/network/response transfer, not isolated server query latency. Values and warm useful times are in the raw comparison. Normal-route timings worsened in this pair and vary with host conditions; no general speedup, route-byte reduction or staging capacity/latency acceptance is established. The new correctness/request-volume result is confined to the stale-intent trace (1 unwanted read→0), not these steady-state routes.

## Validation ledger

| Check | Command / log | Result |
|---|---|---|
| Baseline prior phase | Phase 5 `remaining-offline/frontend-final.log`, `backend-final.log` | PASS, 236 frontend / 194 backend tests on prior source |
| Intent red | `npx vitest run src/hooks/useNavigationPrefetch.test.jsx --reporter=dot`; `intent-before.log` | FAIL, exit 1, 2 new failures reproduced |
| Focused final | `npx vitest run src/hooks/useNavigationPrefetch.test.jsx src/api/baseApi.test.js --reporter=dot`; `focused-verified.log` | PASS, exit 0, 23 tests |
| Frontend full | `npm test -- --reporter=dot`; `frontend-final.log` | PASS, exit 0, 44 files/240 tests |
| Production build | explicit API `/api/v1`, WS `''`, sockets enabled; `npm run build`; `build-final.log` | PASS, exit 0 |
| Lint | `npm run lint`; `lint-final.log` | PASS, exit 0, zero errors/three pre-existing layout-export warnings |
| Baseline/final network fixtures | commands above; `network-before-verified.log`, `network-after.log` | PASS, exit 0, one measurement case each, 12 contexts per arm |
| Affected production regressions | `STOREFRONT_PRODUCTION=true npx playwright test --config playwright.storefront.config.js phase6-search-races.spec.js search-buy-assignment.spec.js category-browsing.spec.js saved-data.spec.js performance-loading.spec.js phase10-reliability.spec.js role-navigation.spec.js`; `browser-final.log` | PASS, exit 0, 28/28 production Chromium cases |
| Actual intent navigation browser | `npx playwright test --config playwright.config.js --grep 'owner navigation intent prefetches Products'`; `browser-intent-final.log` | PASS, exit 0, 1 existing mocked API responsive case; one prefetch and no navigation duplicate |
| Backend full | server `npm test -- --reporter=dot`; `backend-final.log` | PASS, exit 0, 5 files/194 tests, including existing shared-IP budgets, public/signed/refresh separation and financial/stock/tenant/replay cases |
| Scoped whitespace | `git diff --check` on source/tests | PASS |

Initial new timeout test used AbortError for a timeout, then assumed native AbortSignal.timeout was the installed RTK mechanism. Inspected the installed `fetchBaseQuery`/timeoutSignal helper, preserved the timeout assertion, and corrected the fetch mock to reject with the abort signal's actual reason. Final test observes pending at 14,999ms and TIMEOUT_ERROR after 15s; no production timeout/error normalization was changed. Earlier failed new-test logs are retained.

Initial network fixture expected the older seeded rice on the first page after adding 60 newer products. Corrected its assertion to actual first-page measured products without changing data, timing or request protocol; initial failed `network-before.log` is retained and excluded from comparisons. Fixture teardown can log Mongo ECONNRESET after case completion; no endpoint error/timeout was waived inside the recorded measured samples.

## Coverage, open gates and rollback

Selected affected matrix scope: C01/C02/C03/C04 customer catalog/search/filter/product and keyboard selection; O03 owner Products hover/pagination; A03/A04 and O01/S01/P01/D01/SA01 foreground navigation; common slow/error/offline/reconnect cases, packing replay and purchase/stock/return unknown-response reconciliation. Browser results are selected interactions, not full matrix-cell acceptance. Existing backend shared-IP budgets, signed/public separation and order/idempotency/tenant/integrity cases remain required in the final full backend run.

BLOCKED/open: representative staged endpoint p50/p95/p99 and bytes under agreed workload/cache/device/server conditions, stable normal-route p95 improvement, all report/dashboard/queue endpoints, successful-workflow 429 comparison under load, full search/filter/permission/tenant/timeout matrix, physical mobile profiles and image redirect costs. No disposable staging URL/accounts or agreed hosting fixture supplied. No full Phase 6 completion claim. Excluding Phases 11/12 does not waive these earlier-phase gates.

Rollback only this resumption's hook and tests/evidence using scoped exact pre-edit copies and checkpoint/patch. Preserve prior Phase 6 scheduling, Phase 5 storage and other existing work. No API/schema migration. Keep no-automatic-financial-retry behavior and shared-query ownership. Stop before Phase 7 and obtain approval under AGENTS.md rule 1.
