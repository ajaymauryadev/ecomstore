# Phase 9 cleanup recheck — 29 November 2026

**COMPLETE for this bounded cleanup recheck; required local gates PASS.** The earlier verified cleanup remains in place. This resumption found **no additional deletion or consolidation justified by the current evidence**. Application code, tests, build configuration, dependencies, routes and API contracts are unchanged. Only this evidence and the implementation tracker are added/updated. No deployment or production-data operation; Phases 11/12 excluded.

## Inspection and retained behavior

Re-ran the existing Babel import/export/require/glob inventory across client/server/deployment code, tests and operational scripts. Inspected current route loaders, shared image URL resolver and its ten callers, workspace invalidation tags, scheduling/countdown/saved-data cleanup, package scripts/config and dynamic import consumers. Earlier dead warmup/RoleGuard/UI barrel and unused Card exports remain removed. The shared image resolver and its legacy empty/signed/external URL contracts remain covered by existing tests.

- **455 parsed files**, no parse errors, **zero unreachable client production modules**. This is not proof that every individual export or externally reachable endpoint is unnecessary or used.
- **188 RTK endpoint definitions**, **254 router registrations**, **27 eager API-glob targets** retained.
- Two non-literal imports are operational consumers: the readiness probe's explicit model-name list, and the reliability benchmark's source-root module loader. Their model/server paths are retained.
- Every direct runtime dependency has source consumers. Import-free dev packages retain actual CLI/config consumers: ESLint and React plugins, Vite/PostCSS/autoprefixer, Vitest's jsdom environment, and nodemon's server development command. `npm ls --depth=0 --json` succeeds for client and server; raw outputs are retained. No manifest, lockfile, dependency upgrade or security/license claim is introduced.
- LiveUpdates, revision probes, workspace tags/mutation invalidations, generic events and minute recovery checks remain. Earlier Phase 4 durability/freshness acceptance is still open; overlapping mechanisms are not proof of redundant behavior. Packing outbox, drafts, saved reads and permission/tenant isolation remain untouched.
- Inspected scheduler cancellation, countdown interval expiry/unmount cleanup and saved-data stop lifecycle. No further active listener/timer deletion was proven safe. No global leak-free or heap-reduction claim.

## Before/after proof and measurement

[Before inventory](inventory-before.json), [after inventory](inventory-after.json), compact logs and [comparison](comparison.json) cover the same code roots. All **455 code-file hashes**, **174 contract fingerprints**, router/API declarations and required reachable offline modules agree. Package/lockfile hashes in `package-fingerprints-before.json` are verified unchanged. Source bytes across the complete inventory (including tests/tools, not production bundle size) are **2,776,459 → 2,776,459**, one deterministic scan per arm. No source file was removed or edited in this resumption.

[Bundle verification](bundle-verification.json) compares the fresh production rebuild to the preceding accepted Phase 8 final-build inventory, under the same dependencies/environment (`VITE_API_URL=/api/v1`, empty WS override, websockets enabled). Every filename/raw-byte/gzip-byte entry matches, with no missing asset. Application JS is **1,601,949 raw / 506,031 gzip bytes**, precache **111 entries / 1,767,184 raw bytes**, worker **8,584 raw / 3,539 gzip bytes**. These are static single-build inventories; no new runtime latency samples/p50/p95 were collected because there is no runtime change, and no performance improvement is claimed. Earlier cleanup savings are not counted again.

The historic `phase9-compare.js` remains evidence tooling for its original deletion fixture/counts; it was not repurposed against today's expanded contract set or used to overwrite earlier evidence.

## Validation

- `frontend-final.log`: **PASS**, 44 files / 244 tests.
- `backend-final.log`: **PASS**, 5 files / 198 tests.
- `build-final.log`: production frontend build **PASS**.
- `lint-final.log`: **PASS**, zero errors and three pre-existing layout export warnings.
- `browser-final.log`: **PASS28/28**, exit0, production Chromium/one worker/disposable API-Mongo/offline font fixture. Specs: role-navigation, account-favorites, customer-storefront-design, product-card-layout, cart-payment-regressions, storefront-pickup, saved-data and owner-fulfillment. Connection-reset diagnostics remain in the fixture log; no failed assertion is waived.

Existing regressions are retained without adding tests that merely mirror an unchanged implementation. Browser selection covers the prior image resolver's customer catalog/detail/cart/account/checkout/order paths, product media, owner/employee fulfillment, role navigation and saved/offline behavior. This is selected matrix coverage, not a complete hosted release QA claim.

No additional blocker exists for this bounded cleanup recheck once local gates pass. Earlier hosted/device/full-matrix acceptance blockers remain in their original phases and are not turned into passes by an unchanged source graph. External clients were not contacted; unchanged server declarations/hashes provide contract-preservation evidence only.

## Checkpoint and decision

Tag `codex/phase9-remaining-cleanup-20261129` at `e6a110e518effc4fc8749edbfeadb69788d4be94`; `.git/phase9-remaining-cleanup-pre-worktree.patch`, pre-untracked inventory and exact tracker copy in `.git/phase9-remaining-cleanup-before-source/`. Tag alone does not capture the dirty baseline. Earlier user/phase work was preserved; no combined commit, reset or cleanup.

There is no application rollback or database migration for this resumption. Restore only the tracker copy/remove only this resumption's new evidence if reverting the audit. For earlier actual source deletions/consolidation, retain the separate original Phase 9 rollback instructions and checkpoint. Stop before Phase 10 under AGENTS.md rule 1; next-phase approval pending.
