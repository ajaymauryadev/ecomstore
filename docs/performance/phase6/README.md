# Phase 6 network scheduling — 28 November 2026

Scope: constrained-network speculative reads and hover contention. Overall Phase 6 remains incomplete pending full matched endpoint/network measurements.

Checkpoint: `codex/phase6-pre-network-20261128` at `e6a110e`, plus `.git/phase6-pre-worktree.patch` containing tracked pre-existing changes. Untracked Phase 3–5 artifacts preserved in place. No user changes reset or committed.

## Measured trace

`npx vitest run src/app/networkScheduling.test.js --reporter=dot`: one deterministic local jsdom/RTK fixture before/after, visible document, connection reports `3g`, three queued distinct pages, 350 ms scheduling delay, advance virtual clock 2000 ms. Each simulated response is JSON `{rows: 'x'.repeat(4096)}` (4107 UTF-8 bytes). Before: requests=3, response body bytes=12321. After: requests=0, bytes=0. These are synthetic payload bytes, not HTTP transfer bytes, compression or server latency. No p50/p95/p99 inference from a single trace. Foreground pagination remains allowed; two identical foreground subscribers produce one request. Connection recovery from 3g to 4g resumes queued work once.

Waterfall classification: visible page reads essential; layout inbox/payment/packing queues secondary but needed for live workflows; adjacent-page, hover target and route warmup speculative. `backgroundAllowed` now defers speculative work on 3g as well as existing 2g/save-data/offline/hidden cases. Hover prefetch also yields to pending foreground queries/mutations through `queriesSettled`. On browsers without Network Information API, existing behavior is retained. Deferred hover does not automatically rerun until another intent event; visible navigation still initiates its own read.

Inspected next-page/hover/query/storefront/workspace warmup, ProductList search and pagination, infinite public catalog subscriptions, notification list/count and recipient filter, base query cooldown tests, Express compression. The notification count is needed for exact total pagination and is not a redundant HTTP call. No measured payload field was proven unused across all callers, so response fields/projections, count queries, limiters, timeouts and write retry behavior were retained. Obsolete search cancellation remains unimplemented: shared RTK subscriptions must not be aborted without ownership evidence.

Changed: `client/src/app/backgroundTasks.js`, `client/src/hooks/useNavigationPrefetch.js`, related tests and new `networkScheduling.test.js`. Browser saved-data assertions updated for Phase 5's requested removal of aggregate age and retained offline warning.

## Validation and limits

- Client `npm test -- --reporter=dot`: PASS, 39 files/196 tests. Covers scheduling, foreground dedup, 429 cooldowns, search arguments, pagination, packing replay and no automatic financial retry changes.
- Server `npm test -- --reporter=dot`: PASS, 4 files/166 tests, including shared-IP account/public budgets, live-read budgets, concurrent order idempotency, restart replay and accurate financial/stock checks.
- Build: PASS with `VITE_API_URL=/api/v1`, `VITE_WS_URL=''`, `VITE_DISABLE_WEBSOCKETS=false`. Earlier Phase 4/5 builds inherited local `.env` localhost:5000, causing invalid fixture routing. Rebuilt explicitly for disposable proxy. This does not retroactively pass earlier phases.
- Browser command: `STOREFRONT_PRODUCTION=true npx playwright test e2e-isolated/saved-data.spec.js e2e-isolated/role-navigation.spec.js --config playwright.storefront.config.js --project chromium --max-failures=1 --reporter=dot`. Initial attempts reached stale `Last synced` assertions; updated them to assert absent aggregate age online and explicit offline warning. Final result PASS 16/16 in 51.6 s on local Chromium production preview. Selected owner/staff/packer/delivery/customer/super-admin route, offline and revisit coverage only; not a full phase performance gate.

Unmeasured: matched cold/warm route request/transfer bytes, real 3g throttled browser latency, endpoint p50/p95/p99, 429 rates before/after, full search/filter race and timeout matrix, image redirect cost. No server latency, whole-route byte reduction or successful-workflow 429 improvement claim. These gates remain BLOCKED/unverified; phase cannot be marked complete. Roll back the two scheduling changes independently against checkpoint plus patch; no API or storage migration needed.
