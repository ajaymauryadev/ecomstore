# Phase 11 — measured frontend and cache work (3 December 2026)

This record follows the user's requested SK-06/SK-07/SK-17 scope. The repository master plan's Phase 11 heading describes hosting work; that work was outside this request.

## Checkpoint and scope

`codex/phase11-prechange-20261203` points to `c35dbb1748d046ed7cf3f7df5c61d984f365163e`, a `git stash create` snapshot of the already dirty tracked worktree before Phase 11 edits. `HEAD` was `c4d4ddd91604aace1f806ec6e3f371dd5e470bd3`. Pre-existing untracked files were left in place; no reset, clean, commit, deployment, production-data write, or next-phase work occurred. Revert only the Phase 11 files listed below, keeping prior-phase work.

Changed runtime files: `client/offlineShellPlugin.js`, `client/src/offline/shell.js`. Changed tests/measurement tools: `client/src/test/offlineShellPlugin.test.js`, `client/e2e-isolated/phase8-assets-v2.spec.js`, `client/e2e-isolated/phase8-sw-upgrade.spec.js`, `client/e2e-isolated/phase11-route-metrics.spec.js`. This evidence and `ECOMSTORE_IMPLEMENTATION_PROGRESS.md` are also Phase 11 files.

## Decision and correctness

The public install now precaches the entry and public route dependency graph, including public CSS and fonts. The remaining emitted runtime assets are cached in the same versioned shell when an owner, staff, packer, delivery, or super-admin session appears. A waiting replacement worker is prepared while an authorized tab remains online, before it takes over after tabs close. The worker leaves API/authenticated traffic and private/signed images outside its cache. It does not call `skipWaiting`; the old complete shell remains for rollback. No UI, search, selector, image, prefetch, API, or server behavior changed.

The initial RTK Query 300-second retention experiment was reverted. Matched route heap was nearly unchanged and the existing `savedDataMiddleware` already bounds eligible dormant queries to 240 entries after business reads, while IndexedDB snapshots are separately bounded. A shorter default did not demonstrate a meaningful benefit and could affect saved offline revisit. SK-07 and SK-17 therefore have measurement and a no-change decision, not a new performance claim.

Owner, staff, packer, delivery, and super-admin first-install/visited offline shells, POS draft and two-tab waiting-worker upgrade, saved data, role navigation, catalog search, category browsing, and loading cases passed on the final build. The first staff offline denial assertion failed in an early run and reproduced on the untouched prechange build; the final full run passed without weakening its assertion. The final service-worker upgrade test checks workspace cache completion before switching offline.

## Matched measurements

Both static builds used explicit `VITE_API_URL=/api/v1` and `VITE_DISABLE_WEBSOCKETS=true`. The prechange source was copied into `client/.cache/phase11-source-before` with the four runtime files restored from the checkpoint; the final source used the same build settings. Chromium, 1365×768 viewport, loopback static gzip server, empty external font CSS, disposable API/Mongo and fresh context cache state matched. The first invalid route run used the local `.env` API address and is excluded. Exact final-source samples are `install-after-upgrade-final.json` and `routes-after-exact-final.json`; `install-before-final.json` and `routes-before.json` are the corresponding prechange arms. Earlier after files measured intermediate variants and are excluded from final comparisons. p95 is the 19th ordered value of 20 contexts, not a field latency estimate.

| First public install, n=20 per arm | Before p50/p95 | After p50/p95 |
|---|---:|---:|
| Encoded response bytes | 555,317 / 556,936 | 278,520 / 279,298 |
| Requests | 102 / 103 | 45 / 46 |
| Worker install handler, ms | 363.1 / 426.9 | 63.3 / 79.2 |
| Heading visible, ms | 408.0 / 547.8 | 187.0 / 280.4 |
| Warm reload, ms | 169.6 / 204.4 | 78.1 / 99.9 |

The public install saved 49.8% of encoded bytes at p50 and 57 requests at p50. Worker installation was faster in this local fixture, but the large change between successive final-build runs shows host scheduling sensitivity; no general install-latency or navigation-speed claim follows. Public initial JS gzip stayed effectively flat (175,234→175,506 B); this change defers administrative downloads, rather than shrinking public route code.

The route fixture used 20 equivalent disposable stores/owners per arm, 61 products each, service workers blocked, fresh context cold navigation then same-page warm reload. CDP recorded encoded request bytes and post-GC `JSHeapUsedSize`. The same route code and API setting were used on both builds. Cold useful-content p50/p95 ms: public 753/834→723/830, dashboard 726/778→720/770, POS 694/1301→554/1229, products 677/835→526/578. Warm p50/p95 ms: public 494/595→476/514, dashboard 639/682→666/683, POS 668/722→246/716, products 660/728→224/252. Cold API GET p50 remained 3, 7, 7, and 8 respectively; cold transfer p50 changed by only 266, 277, 268, and 267 B. Post-GC cold heap p50 changed by -1,064, 5,232, 700, and -7,068 B respectively. The source change affects the worker, which this route fixture blocks; timing swings between intermediate final-source runs show uncontrolled host scheduling. They do not support a route, request, or heap optimization claim. Full per-request samples are in `routes-before.json` and `routes-after-exact-final.json`.

The existing 240-filter IndexedDB benchmark used identical `storage.js` source hashes, five Chromium contexts, seven measured operations each (n=35 per arm), 100 rows per key. Offline hits were 240/240 in every sample and drafts/outbox survived. Snapshot preparation p50/p95 was 0.3/1.5→0.3/0.9 ms; IDB write 21.1/28.9→23.7/36.8 ms; read 16.9/33.9→20.6/31.6 ms. No storage improvement is claimed. Raw data: `idb-{before,after}.json`.

Production React does not emit this app's development-only Profiler callbacks. Earlier development profiling cannot be compared with these production builds; matched route-level React commit/duration data remain **BLOCKED**. The CDP ScriptDuration and TaskDuration raw install samples are recorded, but do not establish a render improvement. No rendering change was made. Physical devices, hosted network/cache/worker upgrades and the complete matrix remain **BLOCKED** without a representative staging fixture.

## Gates and rollback

Final frontend `npm test -- --reporter=dot`: **PASS 44 files/257 tests** (`frontend-final.log`). Backend same: **PASS 5 files/236 tests** (`backend-final.log`). Production frontend build with explicit same-origin API: **PASS** (`build-final.log`). Client lint: **PASS**, zero errors/four existing export warnings (`lint-final.log`). Affected production Chromium browser gate: **PASS 30/30** (`browser-final.log`). `git diff --check` on Phase 11 files: **PASS**. The two 20-sample route fixtures and two 20-sample install fixtures: **PASS**. No general load, render, or hosted acceptance is claimed.

For rollback, restore the prior `offlineShellPlugin.js` and `offline/shell.js` together from the checkpoint, rebuild and deploy the prior compatible index/chunks/worker together only after review. Keep previous immutable assets and both CacheStorage generations available while active tabs finish. Do not clear IndexedDB, carts, drafts or packing outbox.
