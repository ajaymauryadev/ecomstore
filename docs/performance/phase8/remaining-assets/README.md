# Phase 8 resumption — public shell versioning and cached-chunk recovery

29 November 2026. Phase 8 only; Phases 11/12 excluded. **Overall Phase 8 remains BLOCKED / NOT COMPLETE** for representative hosted/device and complete workflow acceptance. This supplements the earlier bundle/chart/socket/media work. No production data, deployment or offline route contract changed.

## Findings and implementation

Inspected the existing Vite plugin/config, generated worker, precache and activation lifecycle, application worker registration, public assets, lazy routes/charts/socket boundary, customer media, upgrade/fault tests, earlier Phase 8 evidence and route/role matrix. Two demonstrated gaps remained:

1. Vite copies `public/` assets outside the Rollup bundle. The worker hash included bundle content only, so a release changing only startup CSS, manifest or an icon could leave the worker byte-identical and the previous offline assets indefinitely installed.
2. An immutable chunk found in CacheStorage was copied into a candidate shell without the status/MIME/opaque checks already applied to network responses. A failed old deployment cached as HTML could contaminate a new shell.

`client/offlineShellPlugin.js` now includes each designated public file's actual bytes in the worker version, along with sorted, length-delimited emitted filenames/content. Public paths remain exactly the existing startup CSS, manifest and three icons. Policy version becomes v5. Response validation is shared by network and cached asset paths; an invalid saved chunk is fetched again and validated before it is installed. If that fetch fails, existing partial-install cleanup still rejects the candidate and preserves the active shell.

No route dependency was removed. Valid immutable response reuse, current plus one predecessor cache, privacy exclusions and waiting activation remain intact. No `skipWaiting`, storage clearing, UI, API or financial change was introduced.

## Regression evidence

- `client/src/test/offlineShellPlugin.test.js`: a public-only edit to each of the five files must change the generated worker, while restoring identical input must restore identical output; invalid HTML, unsuccessful and opaque cached chunks must be fetched and replaced with valid JavaScript.
- [Before tests](regression-before.log): **4 FAIL / 11 PASS** against the pre-edit plugin, reproducing both gaps. [After tests](regression-after.log): **15/15 PASS**.
- `client/e2e-isolated/phase8-shell-recovery.spec.js`: generates two workers using the complete production manifest and identical application chunks, changing only a public CSS file. With two open tabs and an old cache deliberately containing an HTML Register chunk, the candidate must install updated CSS and valid JavaScript, wait until both tabs close, retain the predecessor, then serve registration offline. Generated worker/CSS artifacts are restored in `finally`.
- `browser-recovery.log`: initial new test failed because its chunk locator expected `RegisterPage-` instead of the actual `Register-` filename. Corrected the fixture locator, retaining the assertion that a real production registration chunk exists. `browser-recovery-verified.log`: **1/1 PASS**. This was a test setup correction, not a relaxed recovery assertion.

## Matched build and install measurements

Before build: actual pre-edit worktree, `client/.cache/phase8-remaining-before`. After: `client/dist`. Same dependencies and production build environment: `VITE_API_URL=/api/v1`, `VITE_WS_URL=''`, `VITE_DISABLE_WEBSOCKETS=false`; no performance diagnostics flag added. Logs: `build-before.log`, `build-final.log`.

[Bundle comparison](bundle-comparison.json) contains every file's bytes/gzip estimate (level 9) and both manifests. Both builds have exactly the same runtime asset names/coverage and application JS. One build inventory per arm; these are deterministic sizes, not statistical latency samples.

| Build measurement | Before | After |
|---|---:|---:|
| Application JavaScript, raw bytes (excluding worker) | 1,601,949 | 1,601,949 |
| Application JavaScript, gzip bytes | 506,031 | 506,031 |
| Precachable assets | 111 | 111 |
| Precache raw bytes | 1,767,184 | 1,767,184 |
| Worker raw / gzip bytes | 8,498 / 3,511 | 8,584 / 3,539 |

Reused `phase8-assets-v2.spec.js` with `STOREFRONT_PRODUCTION=true`, `PHASE2_PREVIEW_DIST` selecting before or default `dist` for after, and `PHASE8_METRICS` selecting a new output path. Both arms use five fresh Chromium contexts, 1365×768, loopback gzip response server, immutable asset caching, no CPU/network throttling, empty external-font CSS and disposable Mongo/API. Encoded response bodies exclude headers/TLS. Worker install duration uses the identical benchmark-only observer in both workers; page CPU counters exclude worker CPU. Each sample verifies the exact full precache manifest and a never-visited registration screen offline. Percentiles use nearest rank; with five samples p95 is the maximum.

The initial [before run](browser-before.json) is retained; frontend tests overlapped that run. For the comparison below, a [fresh before repeat](browser-before-repeat.json) and [after run](browser-after.json) were run sequentially after the full suites finished, with no other benchmark in flight. All three measurement tests pass. Host load and browser scheduling remain uncontrolled limitations.

| Browser measure, n=5/arm | Before p50 / p95 | After p50 / p95 |
|---|---:|---:|
| Sign-in visible, ms | 157.845 / 197.807 | 143.056 / 178.431 |
| Navigation to worker ready, ms | 219.394 / 284.407 | 228.052 / 253.583 |
| Install handler, ms | 138.900 / 179.000 | 142.500 / 164.400 |
| Warm revisit visible, ms | 62.383 / 78.439 | 64.228 / 79.720 |
| Page ScriptDuration, ms | 51.634 / 54.970 | 49.267 / 54.666 |
| Page TaskDuration, ms | 130.389 / 140.131 | 122.518 / 133.010 |
| Initial page JS gzip body bytes | 149,755 / 149,755 | 149,755 / 149,755 |
| First-install response body bytes | 561,251 / 562,870 | 561,282 / 561,282 |
| First-install HTTP requests | 114 / 115 | 114 / 114 |
| Warm revisit body bytes | 0 / 0 | 0 / 0 |

The worker grows 86 raw / 28 gzip bytes for the validation function; first-install body-byte median grows 31 bytes with the benchmark observer included. No bundle reduction, general speedup, install improvement or CPU improvement is claimed from these small noisy runs. The delivered benefit is correct public-file updates and rejection/recovery of invalid cached chunks, while preserving offline coverage.

## Required gates

- `frontend-final.log`: **PASS**, 44 files / 244 tests.
- `backend-final.log`: **PASS**, 5 files / 198 tests, including tenant, stock, financial, replay and rollback tests; no backend runtime change in this resumption.
- `build-final.log`: **PASS**, production frontend build.
- `lint-final.log`: **PASS**, zero errors, three pre-existing layout export warnings.
- `browser-final.log`: **PASS**, 33/33 selected production Chromium offline/upgrade/fault/media/role and workflow cases, exit 0. One worker prevents tests that temporarily replace build worker/CSS files from overlapping. The five-role offline inventory verifies 47 paths in first-install offline, online and visited-offline conditions (141 visits), plus a staff permission-denial case. New `v2-offline-*.json` and `v2-media.json` outputs are copied here; original earlier evidence is restored and hash-verified afterward.
- `browser-transition.log`: **PASS**, 1/1 actual before-build → final-build POS draft/two-tab transition, exit 0. Dedicated `.cache/phase8-remaining-transition` preview copy retains old immutable assets. Open tabs retain the sale draft, activation waits for closure, and reopened POS plus reports/supplier-payments/sales/products work offline with both current/predecessor caches readable.

Browser logs retain a Mongo `ECONNRESET` diagnostic during disposable fixture shutdown after cases completed. Assertions and processes pass; this is not counted as an in-test endpoint failure. Final build CSS/public files are hash-verified against their original sources after temporary fault/upgrade tests.

The selected route cases supplement O02/O13/O29, customer saved catalog/cart and auth shells, role navigation and cross-route PWA upgrade behavior. First-install and visited-offline route tests cover the established owner/staff/packer/delivery/super-admin route inventory, not every financial workflow or parameterized state. Media geometry tests retain mobile/desktop checks. Private/signed image exclusions and failed HTTP/MIME/quota installs retain coverage.

**BLOCKED:** no disposable staging URL/accounts, agreed physical-device/storage/network workload or hosted ingress traces. Hosted content negotiation/scheduling, real storage pressure, every historical deployed worker version and complete role/permission/tenant/financial/offline matrix remain unverified. No visited-only shell reduction is authorized or implemented. Existing offline route availability is preserved.

## Checkpoint and rollback

Tag `codex/phase8-remaining-assets-20261129` at `e6a110e518effc4fc8749edbfeadb69788d4be94`, `.git/phase8-remaining-assets-pre-worktree.patch`, pre-untracked inventory and exact copies in `.git/phase8-remaining-assets-before-source/`. The tag alone does not capture the dirty baseline. No unrelated commit, reset or cleanup.

Changed files: `client/offlineShellPlugin.js`, `client/src/test/offlineShellPlugin.test.js`, new `client/e2e-isolated/phase8-shell-recovery.spec.js`, this evidence and `ECOMSTORE_IMPLEMENTATION_PROGRESS.md`. Earlier Phase 8 source and evidence are retained.

Roll back only this resumption's plugin/test hunks using the exact pre-edit copies, preserving earlier changes. A deployed rollback must restore the matching index/assets/worker together while retaining immutable old chunks and allowing active tabs/drafts to close normally. Do not clear caches, IndexedDB, cart, drafts or packing outbox; do not force worker activation. No database migration is needed. Stop before further Phase 9 work under AGENTS.md rule 1.
