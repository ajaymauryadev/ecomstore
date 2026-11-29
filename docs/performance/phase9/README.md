# Phase 9 — verified dead code and duplicate cleanup

28 November 2026. **COMPLETE for the verified cleanup scope — required local gates PASS.** Phase 9 only; no deployment, production-data write, dependency upgrade or Phase 10 work.

## Checkpoint and review scope

Checkpoint tag `codex/phase9-pre-cleanup-20261128` points to `e6a110e518effc4fc8749edbfeadb69788d4be94`. `.git/phase9-pre-worktree.patch` preserves the tracked pre-existing worktree; `.git/phase9-pre-untracked.txt` records its untracked inventory. All targeted pre-edit source files, including the maintained browser test, have exact copies in `.git/phase9-before-source/`. Earlier phases' changes and evidence were preserved; no phase commit stages or includes them.

`scoped-source.diff` shows only Phase 9 source/test/tool edits. It is a **review-only** diff between snapshot folders, not a patch to apply blindly: its paths include `.git/phase9-before-source` and `.git/phase9-after-source`. Use the checkpoint, pre-worktree patch and exact per-file copies for scoped rollback.

## Inventory and deletion evidence

The Babel-based inventory covers JS/JSX/MJS/CJS application code, tests, config and operational scripts. It resolves extension/index imports, Vite `@/` aliases, static imports, literal dynamic imports, re-exports, require calls and the eager API glob. There were 439 parsed files before cleanup, 187 RTK endpoint definitions, 254 server router registrations (including middleware/mounts), and 27 eager API-glob targets. There were zero parse errors. The sole non-literal module import is the model-name loop in `server/audit/readiness-probe.mjs`; its models and all server code were retained. Unreachable status was treated as a candidate, then checked against symbol/path searches, entry roots, routes, config and actual callers before deletion.

| Deleted unit | Explicit unused proof | Preserved owner/behavior |
|---|---|---|
| `client/src/app/workspaceWarmup.js` | Zero static/dynamic/re-export/require/glob consumers; unreachable from `main.jsx`; no `useWorkspaceWarmup`, `loadPOS`, `loadProducts`, `loadOwnerOrders` or `loadStaffOrders` callers. The hook was never mounted. | Lazy page loaders in `App.jsx`/`routePrefetch.js`, intent-driven prefetch, storefront warmup and permission-scoped read plans remain. Deleting this file removes no running timer or request. |
| `client/src/components/shared/RoleGuard.jsx` | Zero incoming module edges, no component references, no matching glob or entry. | Actual routes use `ProtectedRoute`; server authorization and tenant isolation source remain byte-identical. |
| `client/src/components/ui/index.js` | Zero barrel/namespace/directory-index consumers. All live UI imports address individual modules. | Button, Input, Modal, Badge, Spinner and KPICard remain directly imported. |
| `Card.jsx` default Card, CardHeader and CardTitle exports | Only the unreachable barrel re-exported these names. The only live Card-module import is **named KPICard** in super-admin Dashboard; no wildcard/dynamic consumer exists. | The KPICard implementation and its named export remain unchanged. CSS `.card-hover` was **retained** because staff Dashboard uses it directly. |

`deletion-evidence.json` records paths, original hashes/bytes, incoming references and the exact removed image functions. `inventory-{before,after}.json`, their compact summaries, `comparison.json` and `contract-check.log` provide the machine-readable graph and contract checks. No module reachable from the application entry was removed. The only new reachable module is the shared image resolver. Unreachable production client modules fall from three to zero.

## Duplicate logic consolidation

Ten local API-base/image URL resolvers now import `client/src/utils/imageSrc.js`: CustomerLayout; customer StoreFront, ProductDetail, Cart, Checkout, OrderTracking, Account; owner InventoryDashboard, LowStockPage and OrdersManagement. One URL-construction function replaces ten copies. A separate empty-value adapter preserves the five callers that explicitly returned null for missing/falsy input; the other five retain pass-through or existing TypeError behavior. Existing leading-slash rules, remote/signed ImageKit URLs, query strings, data/blob URLs and the configured API prefix remain unchanged. No image transformations, authentication headers, proof access, caching rules or UI dimensions changed.

Four regression cases exercise the URL and empty-value contract with undefined, empty, same-origin and external API bases. They explicitly preserve signed URLs and the legacy behavior of protocol-relative strings and invalid non-string input.

## Retained mechanisms and dependencies

- All direct runtime dependencies have source consumers. Apparently import-free development packages are used by CLI/config/runtime discovery: ESLint and its three React plugins in `.eslintrc.cjs`, autoprefixer/postcss through Vite/PostCSS config, jsdom through the Vitest environment, and nodemon through the server dev script. `npm ls --depth=0 --json` passes for both packages. Manifests and lockfiles are unchanged; no license/security/version update is claimed or mixed into this cleanup.
- All 27 API modules remain registered by the eager glob. A dormant query or exported endpoint with no obvious hook call is not evidence that saved data, background reconciliation or an external client never consumes it.
- All server controllers, HTTP routes, backup exports, models and deployment scripts remain. Current free/staging/Northflank files have docs/compose/Dockerfile callers. The reverted 26 November changes were not treated as current source.
- LiveUpdates, workspace tags, mutation invalidations, revision probes and the 60 s fallback remain. Phase 4's durable-publication gate is still open, so event overlap is not proof that a recovery path is redundant. No freshness map was consolidated without that proof.
- Packing outbox, legacy conflict recovery, saved query/view state and account isolation remain. Scope-indexed draft/revision retention was not cleared based on an assumption of a leak.

## Listener, timer and memory audit

`dynamic-listener-inventory.txt` captures the pre-edit event/timer/import sites. Reviewed cleanup includes:

| Owner | Lifecycle evidence / decision |
|---|---|
| Background scheduler | Cancels timeout/idle work and removes visibility/online/connection listeners; existing tests cover cancellation, session changes, constrained network and resumption. Retained for active storefront/next-page prefetch. |
| Navigation prefetch | Unmount clears pending dwell timer; tests cover cancellation/focus and foreground-query gating. Retained. |
| Saved-data sync | Its stop function clears interval/retry timer, unsubscribes store, removes seven event listeners and closes its BroadcastChannel. Main creates it once for the document lifetime. Minute counters/outbox retry remain operationally required. |
| SocketProvider / LiveUpdates | Token rotation/logout disconnect and remove handlers; pending transport import is cancelled; LiveUpdates clears coalescing timers and subscriptions. Notification dedup is bounded to 1,000 IDs. Existing lifecycle/domain tests pass. |
| Infinite catalog / carousel | Query subscriptions unsubscribe, observers disconnect, scroll listeners and animation frames are removed/cancelled on cleanup. Carousel has no automatic rotation timer. |
| Modals / notification bell / layout / retry countdown | Close/unmount removes keyboard, pointer and media listeners; countdown clears expired/unmounted intervals. |
| Storage / diagnostics / server | IDB closes on versionchange; diagnostic samples are capped. Packing sync uses a WeakSet and finally removes active stores. Server upload cleanup is a required process-lifetime scheduler with unref'ed timers; Socket.IO and Mongo timing listeners have process/client lifetimes. Retained. |

No additional active listener, timer or memory leak was proven safe to remove in this bounded phase. No heap reduction or global leak-free claim is made. The dead workspace hook's scheduling code was removed because it has no consumers, not because it was consuming runtime resources.

## Measurements and tradeoffs

Before and after builds use the same checkout/dependencies, Vite production build and environment: `VITE_API_URL=/api/v1`, `VITE_WS_URL=''`, `VITE_DISABLE_WEBSOCKETS=false`, `VITE_PERF_DIAGNOSTICS=true`. Before output is preserved at `client/.cache/phase9-before`. Single-build byte inventories are deterministic; gzip estimates use level 9. The ten shared resolvers reduce ownership and code duplication; their separate shared chunk costs one request.

<!-- METRICS_START -->
| Measurement | Before | After |
|---|---:|---:|
| Scoped production source bytes (excludes tools/tests/docs) | 183,813 | 179,819 |
| Scoped production source files | 14 | 12 |
| Unreachable production client modules | 3 | 0 |
| Unused Card exports | 3 | 0 |
| URL-construction owners | 10 | 1 |
| Total JS bytes | 1,600,801 | 1,600,388 |
| Total JS gzip bytes | 505,636 | 505,525 |
| Precache entries, same route coverage | 110 | 111 |
| Precache bytes | 1,766,036 | 1,765,623 |
| Precache gzip bytes | 551,780 | 551,668 |
| Initial page JS gzip bytes, p50/p95 | 149,595 / 149,595 | 149,640 / 149,640 |
| First-install encoded body bytes, p50/p95 | 560,845 / 562,464 | 560,743 / 562,362 |
| First-install requests, p50/p95 | 113 / 114 | 114 / 115 |
| Worker install handler ms, p50/p95 | 127.1 / 163 | 132.5 / 168.8 |
| Navigation to offline-ready ms, p50/p95 | 204.2 / 264.6 | 204 / 270.6 |
| Cold sign-in visible ms, p50/p95 | 149.3 / 183.5 | 140 / 178.2 |
| Warm revisit visible ms, p50/p95 | 66.4 / 75.7 | 61.4 / 69.3 |
| Warm revisit encoded body bytes, p50/p95 | 0 / 0 | 0 / 0 |
| Page ScriptDuration ms, p50/p95 | 51.4 / 52.7 | 51.7 / 55.4 |

Production source falls **3,994 bytes**, with three dead modules and three unused Card exports removed. The compiled JS saving is **413 bytes raw / 111 bytes gzip** (about 0.02% gzip), with **one extra shared-chunk request** and **45 extra initial JS gzip bytes**. These are small tradeoffs, not evidence of a meaningful speedup. The simpler URL ownership and verified dead-code deletion are the acceptance benefit.
<!-- METRICS_END -->

Runtime measurements use the same `phase8-assets-v2` harness in separate before/after runs: five fresh Chromium contexts per build, 1365×768, unthrottled loopback gzip server, immutable assets, empty external font CSS and the same disposable API fixture. An identical test-only worker observer measures the install promise. Encoded body bytes exclude headers/TLS; **the extra request's header overhead can exceed the tiny body saving**. Page CPU excludes worker CPU. `transfer-{before,after}.json` contain every sample and p50/p95; no general latency/CPU improvement is claimed. Warm revisit body bytes stay zero. Bundle/source changes are small and this is an ownership cleanup, not a substantial performance optimization.

## Validation

| Gate | Result / evidence |
|---|---|
| Static/dynamic inventory | PASS — zero parse errors, zero new broken local imports, zero removed reachable modules; `inventory-*.json` |
| Route, endpoint, permission, external API compatibility | PASS for unchanged-source contract: 172 critical source hashes, all 187 API definitions and all 254 router registrations unchanged; `contract-check.log`. No externally reachable route/controller/export deleted. Backend HTTP/security/backup tests and production role workflows provide exercised runtime coverage; no claim to execute unknown external clients. |
| Manifests, locks and installed dependencies | PASS — no dependency/script/version change; both npm dependency trees valid; `dependency-lock-check.log`, `*-dependencies.json` |
| Frontend suite | PASS — 41 files / 212 tests; `client-tests.log` |
| Backend suite | PASS — 5 files / 167 tests; `server-tests.log` |
| Production frontend build | PASS — `build-after.log` |
| Lint | PASS — zero errors, three pre-existing layout export warnings; `lint.log` |
| Broad production Chromium regression suite | PASS — 91/91; `browser-final.log` |
| Before→after actual build / SW transition | PASS — two tabs, POS draft, activation, predecessor cache and offline routes; `worker-transition.log` |
| Matched first-install / warm / offline shell benchmark | PASS — five contexts per arm, exact manifest cache coverage and never-visited offline auth route; `transfer-{before,after}.log` |

The first broad run was **90 PASS / 1 FAIL** (`browser-complete.log`). The failed sync-icon test also failed against the untouched before build (`continuous-baseline.log`): it assumed a routine healthy-state indicator removed in Phase 5. The application was not changed to restore it. The test now requires healthy-state absence, offline warning/details with the original 44px header geometry and server-confirmation warning, online recovery, and the original customer account assertions. The complete continuous-catalog file passes all three cases on both builds (`continuous-{before,after}-corrected.log`). No test was skipped, removed, or given a weaker business assertion to conceal a regression. The final broad rerun passes 91/91 without application changes for that stale assertion.

The broad suite covers real disposable API/Mongo workflows: catalog/search/categories, product cards/images/imports, cart/favorites/account, pickup/checkout, bill/payment/stock/Udhar/supplier/daily-closing paths, owner packing/delivery, realtime across roles, startup/account switching, scoped saved data, packing replay/conflict, lazy routes and worker failures/upgrades. Matrix coverage includes A01–A04, C01–C09, owner route smoke O01/O03–O17/O19–O36, O02/O18 draft/replay and selected financial mutations, S01–S03, P01–P02, D01, SA01–SA05 as exercised by the specs. This is not a blanket pass for every possible matrix permutation. No new financial or authorization behavior was introduced.

Commands from `client` (with `STOREFRONT_PRODUCTION=true`, `STOREFRONT_OFFLINE_FONTS=true` for browser runs):

```powershell
node scripts/phase9-inventory.js ../docs/performance/phase9/inventory-after.json
node scripts/phase9-compare.js
npm test -- --reporter=dot
npm run build
npm run lint
npx playwright test --config playwright.storefront.config.js --grep-invert 'records matched first install|delayed public product media|first-install and visited offline route|old build waits for two tabs' --reporter=line
```

The four special Phase 8 patterns are excluded from that broad command because they either write Phase 8 evidence paths or require a dedicated before-build directory. The first-install benchmark and actual transition were run separately with Phase 9 output paths and a dedicated `.cache/phase9-transition` copy. Media/card and saved/offline/permission cases run in the broad suite. New benchmark outputs are directed through `PHASE1_OUTPUT`, `PHASE3_VITALS_OUTPUT` and `PHASE8_METRICS` into Phase 9; earlier evidence is not overwritten. Backend suite runs from `server` with `npm test -- --reporter=dot`.

The fixture sometimes emits Mongo ECONNRESET during teardown; PASS requires successful assertions and exit codes. Unchanged deployed-client behavior and real-device heap/load characteristics are not claimed from local Chromium. Earlier phases' open acceptance gates remain open; this cleanup does not reclassify them.

## Rollback and decision

Restore only the deleted/edited Phase 9 units from `.git/phase9-before-source/` or review against the checkpoint plus pre-worktree patch. Restore all ten local resolvers before removing the new utility, and restore the original Card exports/barrel/RoleGuard/warmup only as a scoped reversal. Preserve all earlier phase changes, drafts, outbox, IDB, and shell caches. No server/database/dependency migration is required. If rolling back a built deployment, restore index/assets/worker together, keep immutable predecessor assets and wait for tabs/sales to close; never force skipWaiting or clear offline user data.

Phase 9 decision: verified deletions and consolidation accepted by the local gates above; complete for this bounded scope. User approval is pending before starting Phase 10. Earlier phases retain their separately recorded acceptance gates. No deployment was performed.
