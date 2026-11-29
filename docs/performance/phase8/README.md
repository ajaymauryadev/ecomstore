# Phase 8 — frontend bundle, service worker and assets

28 November 2026. Phase 8 only. **Local implementation and validation are delivered. Full production acceptance remains BLOCKED** on the representative hosted/device and full route/role workflow matrix; this record does not mark the phase complete or authorize deployment/Phase 9.

## Checkpoint and scope

Checkpoint tag `codex/phase8-pre-assets-20261128-v2` points to `e6a110e518effc4fc8749edbfeadb69788d4be94`. The numerous tracked changes already present are preserved in `.git/phase8-pre-assets-v2.patch`; the original untracked inventory is `.git/phase8-pre-assets-v2-untracked.txt`. Existing Phase 8 raw artifacts, the metrics script and upgrade test were present before this run. They are not treated as this run's baseline. New evidence uses the `v2-` prefix. The production baseline was rebuilt from the actual pre-edit worktree into `client/.cache/phase8-v2-before` with the same build environment as the final build.

The pre-existing untracked plugin test and upgrade test have scoped rollback copies at `.git/phase8-v2-pre-offlineShellPlugin.test.js` and `.git/phase8-v2-pre-sw-upgrade.spec.js`. No unrelated work was committed, reset or cleaned. No production data or deployment was changed.

Inspected App lazy loaders, route/pointer prefetch, workspace/storefront warmups and callers, saved identity/view state, SocketProvider/LiveUpdates subscriptions and tests, reports/sales/profit-loss chart imports, customer media, the generated worker, Vite, Caddy, and the route-role matrix. `useWorkspaceWarmup` has no current caller, so it was not an active startup download to remove. Storefront warmup prepares the existing public catalog; removing it would risk offline data availability. Pointer/focus prefetch remains intent-driven. SalesOverview already has no Recharts dependency.

## Changes

| Files | Behavior and reason |
|---|---|
| `client/vite.config.js` | Consolidate used Lucide glyphs into a shared tree-shaken chunk; remove dozens of tiny requests and repeated compressed module wrappers. React/Redux splitting stays intact. |
| `client/src/components/shared/SocketProvider.jsx` and its test | Import the transport only after authentication; retain early event subscriptions, token rotation, logout cleanup and reconnection. Cancel initialization when credentials change while the import is pending; retry a failed import on online. |
| `client/src/pages/store-owner/reports/{ReportsPage,ReportChart}.jsx` | Lazy-load actual chart rendering after data is available and a chart tab is selected. Keep chart markup, colors, formatting and dimensions. Table-only tabs do not execute Recharts. The reserved Suspense fallback preserves chart geometry. Profit/loss remains route-lazy. |
| `client/offlineShellPlugin.js` and `client/src/test/offlineShellPlugin.test.js` | Preserve every emitted runtime asset; omit only source maps/build metadata. Reuse immutable HTTP responses and older cached chunks. Reload mutable shell files. Reject non-success, opaque, or HTML-as-JS/CSS responses; remove incomplete installs after any failure. Version the worker policy. Keep current shell plus one predecessor for rollback, remove older generations, and never force `skipWaiting`. Exclude ImageKit signing parameters and signed public-upload URLs; honor private/no-store image responses. |
| `ProductDetail.jsx`, `CartPage.jsx`, `Checkout.jsx`, `OrderTracking.jsx`, `components/layout/CustomerLayout.jsx` | Explicit image dimensions, asynchronous decoding and lazy loading for thumbnails/rows. Keep the main product image eager. Existing image URLs, formats, public ImageKit behavior, private proof components and responsive CSS are preserved. Upload processing already emits WebP at quality 82 with a 4096px bound; server public max-age=86400 and sensitive API private/no-store rules were inspected and retained. |
| `client/e2e-isolated/phase8-*-v2.spec.js`, existing `phase8-sw-upgrade.spec.js`, `client/scripts/phase8-cpu-trace-v2.js` | Add reproducible transfer, CPU, media, fault, route-coverage and real build-transition checks. Upgrade assertion now requires a readable predecessor, and the unit test proves a third generation removes the oldest cache. |

Caddy already uses gzip/zstd, one-year immutable caching only for real fingerprinted files, and no-cache for the shell/worker. Those rules were retained. The test transfer server reproduces gzip and immutable asset caching; it does **not** claim to validate hosted Caddy/ingress behavior.

## Offline contract

**No offline route coverage was reduced.** Every current route's emitted runtime dependencies remain installed, including never-visited workspace/customer routes and chart chunks. A smaller entry shell plus visited-only route cache would reduce never-visited coverage; it was not enabled without product approval. Savings come from bundling and safe response reuse, not dropping offline screens.

First installation checks compare every actual cache key to the complete generated manifest. Browser checks visit 47 authorized workspace paths across five roles in first-install offline, online, and visited-offline conditions (141 visits), plus an explicit staff permission-denial check. Unavailable business data on a never-downloaded screen is expected and must remain labelled unavailable; cached screen code does not grant an offline write or manufacture a saved result. These checks prove shell/module availability, not every financial workflow or every parameterized detail state. Customer saved catalog/cart, unauthenticated login/register shells, account/cart isolation, and selected customer purchase/detail workflows are covered by the additional suites.

Waiting updates keep two tabs and a populated POS draft usable. A separate test starts with the **actual before build**, merges the final build into a dedicated preview copy while retaining old immutable assets, waits for both tabs to close, then checks activation, persisted draft restoration and offline reports/supplier-payments/sales/products/POS. Both current and predecessor caches remain readable. A third-generation unit check proves bounded cleanup. Bad CSS/JS MIME, HTTP failure and actual `Cache.put` quota rejection leave the active shell/tabs usable; partial candidate caches disappear. Signed/private proofs are excluded, and successful public image responses marked private/no-store are not cached.

## Comparable measurements

Builds use `VITE_API_URL=/api/v1`, `VITE_WS_URL=''`, `VITE_DISABLE_WEBSOCKETS=false`, `VITE_PERF_DIAGNOSTICS=true`, the same installed dependencies and production Vite build. Bundle samples are deterministic single-build inventories; gzip estimates use level 9. Browser samples are five fresh Chromium contexts per build at 1365×768, unthrottled loopback, a disposable API/Mongo fixture, empty external font CSS, gzip static responses and immutable fingerprinted assets. Browser response-body bytes use actual encoded server bodies, excluding HTTP headers/TLS. Do not call these hosted wire bytes.

The benchmark applies an identical local-only observer to both served workers to measure the install handler's own promise. This observer is not in production output; its small compressed payload is included in both transfer arms. `installMs` in the raw JSON is navigation-to-worker-ready; `workerInstallMs` is the observed install handler duration. CPU ScriptDuration is the page's CDP counter and excludes worker CPU. Timings are local observations, with no CPU/network throttle or field percentile claim.

<!-- METRICS_START -->
| Measurement | Before | After |
|---|---:|---:|
| Total JavaScript bytes | 1,617,603 | 1,600,801 |
| Total JavaScript gzip bytes | 532,428 | 505,636 |
| Precache entries (same route coverage) | 176 | 110 |
| Precache bytes | 1,782,762 | 1,766,036 |
| Precache gzip bytes | 578,557 | 551,780 |
| Initial page JS gzip bytes, p50/p95 | 159,114 / 159,114 | 149,595 / 149,595 |
| First-install encoded body bytes, p50/p95 | 589,652 / 591,522 | 560,845 / 562,464 |
| First-install HTTP requests, p50/p95 | 180 / 182 | 113 / 114 |
| Worker install handler ms, p50/p95 | 169 / 211.4 | 130.5 / 164.9 |
| Navigation to worker ready ms, p50/p95 | 239.4 / 313.1 | 196.2 / 258.3 |
| Sign-in visible ms, p50/p95 | 136.5 / 178.9 | 138.9 / 171.6 |
| Warm revisit visible ms, p50/p95 | 63 / 69.1 | 60.8 / 73.7 |
| Warm revisit encoded body bytes, p50/p95 | 0 / 0 | 0 / 0 |
| Page ScriptDuration ms, p50/p95 | 49.5 / 51.1 | 50.7 / 52.8 |
| Page TaskDuration ms, p50/p95 | 117.4 / 125.1 | 121.3 / 123.1 |
| Separate V8 parse/compile spans ms, p50/p95 | 61.3 / 65.8 | 55.1 / 62.8 |
| Separate module/script evaluation spans ms, p50/p95 | 23.7 / 24.4 | 22.6 / 24.6 |

Bundle gzip falls 5.0%; initial page JS gzip falls 6.0%; first-install body-byte p50 falls 4.9%; request p50 falls 37.2%. Observed worker install-handler p50/p95 falls 169.0/211.4→130.5/164.9 ms. Foreground latency and page CPU do not establish a general improvement; page ScriptDuration p95 is higher after. Do not promote the install saving into a general performance claim. Media CLS is 0 in both tested viewports.
<!-- METRICS_END -->

Raw samples: `v2-bundle-{before,after}.json`, `v2-browser-{before,after}.json`, `v2-cpu-trace.json`, `v2-media.json`, `v2-offline-{store_owner,staff,packer,delivery,super_admin}.json`. Old unprefixed reports and the icon experiment are not the final comparison. The separate five-sample trace run blocks service workers in both arms and records raw named V8 parse/compile/evaluation spans. It excludes HTML/CSS and named waiting spans, unions nested spans per thread, and sums across threads; elapsed trace spans are not process CPU counters. No general CPU speedup is claimed from these small, noisy runs.

## Validation and commands

| Required check | Result | Evidence |
|---|---|---|
| Frontend `npm test -- --reporter=dot` | PASS — 40 files, 208 tests | `v2-client-tests.log` |
| Backend `npm test -- --reporter=dot` | PASS — 5 files, 167 tests | `v2-server-tests.log` |
| Production `npm run build` with environment above | PASS | `v2-build-after.log` |
| Frontend `npm run lint` | PASS — zero errors, three pre-existing layout export warnings | `v2-lint.log` |
| Production Chromium affected suites | PASS — 35 cases | `v2-browser-final.log` |
| Actual before→final build transition | PASS — 1 case | `v2-real-upgrade.log` |
| First-install/visited workspace offline matrix | PASS — 5 role cases, 142 checks including permission gate | `v2-offline-matrix.log`, role JSON files |
| Matched instrumented first-install/transfer runs | PASS — 1 benchmark per build, five contexts each | `v2-browser-before.log`, `v2-browser-after-instrumented.log` |
| Parse/compile/evaluation trace | PASS — five samples per build | `v2-cpu-trace.log`, `v2-cpu-trace.json` |
| Delayed product media | PASS — unchanged geometry, CLS 0 at 390px and 1365px | `v2-media.json` |
| Hosted ingress, named slow devices/networks, complete route/role workflow permutations | **BLOCKED** — no disposable hosted fixture/accounts or agreed devices available | Remaining production acceptance risk; not a pass |

Browser command, from `client`, with `STOREFRONT_PRODUCTION=true` and `STOREFRONT_OFFLINE_FONTS=true`:

```powershell
npx playwright test --config playwright.storefront.config.js phase8-assets-v2 phase8-sw-upgrade phase8-faults-v2 phase8-media-v2 saved-data role-navigation customer-storefront-design realtime-work storefront-cart-draft search-buy-assignment category-browsing --reporter=line
npx playwright test --config playwright.storefront.config.js phase8-offline-matrix-v2 --reporter=line
node scripts/phase8-cpu-trace-v2.js
```

For a fresh real-transition run, copy baseline dist into a **new** dedicated `.cache` directory, set `PHASE2_PREVIEW_DIST` to it and `PHASE8_REAL_UPGRADE=true`, then run only `phase8-transition-v2`. The test merges `dist` into that copy. Do not point it at production assets. For matched metrics, run only `phase8-assets-v2` once per build with `PHASE2_PREVIEW_DIST` and a separate `PHASE8_METRICS` output path; do not compare an instrumented arm with an uninstrumented one.

Affected matrix coverage includes A01–A04, C01–C06/C08 media/cart and selected purchase behavior, O01–O17/O19–O36 route shells, O02 draft/upgrade, O18/P02 replay/conflict from saved-data tests, S01–S03, P01, D01, SA01–SA05; exact executed assertions are in the named tests. This is not a blanket PASS for every condition in each matrix cell. The fixture sometimes logs Mongo ECONNRESET during teardown; results above require successful test assertions and process exit, not absence of those log messages. New matrix fixture mistakes (invalid underscore slug and treating default staff as delivery-authorized) were corrected; delivery denial remains explicitly tested.

## Remaining gates and rollback

The structural transfer/bundle/request reductions and tested offline/upgrade invariants are established locally. Hosted gzip/zstd negotiation, HTTP/2 or HTTP/3 scheduling, low-storage physical devices, all old deployed worker generations, and the complete customer/role/tenant financial workflow matrix remain **BLOCKED/unverified**. The local install quota test injects the real cache write failure path; it is not a physical quota-pressure benchmark. No hosted speed, universal CPU gain, field CLS/INP, or production-readiness claim is made. The phase remains open for those acceptance gates; Phase 9 was not started.

Rollback only these Phase 8 hunks against the checkpoint **plus the saved pre-worktree patch**, preserving earlier phases and other user changes. Restore the previous build's index, assets and worker together, retain old immutable files, and allow the worker to wait until tabs/sales are closed. Do not clear CacheStorage, IndexedDB, drafts, cart or packing outbox, and do not send skipWaiting. The final policy retains one predecessor shell for this purpose. Use the saved untracked test copies for their pre-phase versions. No database migration or server change is required.
