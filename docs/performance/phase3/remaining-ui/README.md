# Phase 3 remaining local UI work — 28 November 2026

User scope: resume unfinished Phases 1–10 one at a time; exclude Phases 11/12. Neither excluded phase is an implementation prerequisite for these local fixes. Representative hosted performance/device acceptance still requires a disposable staging environment; excluding hosting optimization and final handover does not waive the earlier phases' own gates.

## Checkpoint and dependency inspection

Checkpoint tag `codex/phase3-remaining-ui-20261128` points to `e6a110e518effc4fc8749edbfeadb69788d4be94`. This tag alone is the committed baseline, **not** the dirty working tree. `.git/phase3-remaining-ui-pre-worktree.patch` preserves existing tracked edits, `.git/phase3-remaining-ui-pre-untracked.txt` inventories existing untracked files, and `.git/phase3-remaining-ui-before-source/` holds exact pre-edit copies of the two browser specs, storefront CSS and progress log. Existing implementation and unrelated files were preserved; no phase commit, reset, clean, deployment or production-data change.

Read AGENTS.md, the master plan, route/role matrix, phase ledger and detailed Phase 1–10 evidence. The old table incorrectly called Phases 7 and 10 not started despite detailed implementation records; corrected their summary metadata without claiming new work or acceptance. Phases 1/2 have no new demonstrated local implementation defect in their recorded outstanding gates; the first actionable recorded failure is Phase 3's UI suite.

Inspected storefront/carousel/category/detail markup, customer account/cart/session flow, CSS cascade, POS receipt disclosure, owner/staff/admin layout/navigation, deferred routes, navigation-intent prefetch and its foreground/network guards, API mocks and both browser fixture configurations before editing.

## Changes and regression coverage

- `client/src/components/layout/customer-storefront.css`: darken only the crossed-out catalog and detail prices, preserving geometry, hierarchy and other design choices. Existing axe checks now reach and enforce their contrast.
- `client/e2e/ui-polish.spec.js`: assert the existing carousel heading and store identity, current Udhar heading, and the product breadcrumb's selected category in the home category navigation. Keep all viewport, axe, keyboard, focus, cart, checkout and error-boundary assertions.
- `client/e2e/responsive-accessibility.spec.js`: expand the real receipt disclosure before inspecting its items and use the existing Bill summary region name. Check retained committed dashboard/navigation while an explicitly observed chunk request is gated, then the destination after release. Exercise focus-intent Products prefetch and assert exactly one read with no navigation duplicate; do not expect the removed unused workspace warmup. Wait for the destination heading before comparing admin page geometry. Use current storefront/category labels and scope duplicate category names to the group under test. Existing overflow, permission, page-error, keyboard and payment assertions remain enforced; no skips or timeout increases.
- `ECOMSTORE_IMPLEMENTATION_PROGRESS.md`: record this bounded Phase 3 resumption and correct stale Phase 7/10 summaries.

## Measurements and conditions

`contrast-samples.json` contains exact checkpoint/final colors, white background, deterministic WCAG sRGB calculation and one raw value per selector per arm. Catalog 3.8722→5.5631; detail 4.3640→5.8572, against 4.5 minimum. These deterministic ratios are not latency samples; p50/p95 do not apply. The existing browser axe checks independently enforce contrast on the rendered pages.

No new performance optimization is claimed. Runtime latency, hosted p75 INP/CLS and staged overhead comparisons remain unavailable; test wall-clock durations, especially runs with concurrent build/test processes, are not performance evidence. Prior Phase 3 timing samples remain in the parent evidence directory.

Browser runs use installed Chromium on Windows, local Vite dev server for mocked API UI checks, and explicit `/api/v1` production build plus temporary single-member WiredTiger Mongo/API fixture for isolated workflows. Fixtures do not use the configured application database or customer records. Fonts/network/device conditions remain local and do not represent physical devices or hosting.

## Commands and results

Commands run from `client` or `server` as indicated; raw logs are in this directory.

| Check | Command | Result |
|---|---|---|
| Frontend baseline | client `npm test -- --reporter=dot` | PASS, exit 0, 42 files/222 tests; `frontend-before.log` |
| Backend baseline | server `npm test -- --reporter=dot` | PASS, exit 0, 5 files/179 tests; `backend-before.log` |
| UI baseline | client `npx playwright test --config playwright.config.js` | FAIL, exit 1, 46 PASS/18 FAIL; `browser-before.log` |
| Frontend after | client `npm test -- --reporter=dot` | PASS, exit 0, 42 files/222 tests; `frontend-after.log` |
| Backend concurrent rerun | server `npm test -- --reporter=dot` | FAIL, exit 1, 175 PASS/4 timeout failures; `backend-after.log`; retained as failed evidence |
| Backend final sequential rerun | server `npm test -- --reporter=dot` | PASS, exit 0, 5 files/179 tests; `backend-final-sequential.log`; no timeout or assertion changes |
| UI final sequential rerun | client `npx playwright test --config playwright.config.js` | PASS, exit 0, 64/64; `browser-final-sequential.log`; final source, no competing build/backend/isolated fixture process |
| Production build | client `VITE_API_URL=/api/v1 VITE_WS_URL='' VITE_DISABLE_WEBSOCKETS=false npm run build` (PowerShell environment assignments) | PASS, exit 0; `build-final.log` |
| Lint | client `npm run lint` | PASS, exit 0, zero errors/three existing export warnings; `lint-final.log` |
| Initial UI rerun | client `npx playwright test --config playwright.config.js` | FAIL, exit 1, 61 PASS/3 FAIL; `browser-after-first.log`; remaining contrast/region fixes applied |
| Intermediate UI rerun | same | FAIL, exit 1, 61 PASS/3 FAIL; `browser-final.log`; two workers used the earlier category assertion while the source was being corrected, one dashboard startup timed out; this is not final-source signoff |
| Production storefront/cart | client `STOREFRONT_PRODUCTION=true npx playwright test --config playwright.storefront.config.js customer-storefront-design.spec.js category-browsning.spec.js cart-payment-regressions.spec.js` | PASS, exit 0, 2 tests; misspelled category argument matched no file and supplies **no** category coverage; correct separate command below |
| Production categories | client `STOREFRONT_PRODUCTION=true npx playwright test --config playwright.storefront.config.js category-browsing.spec.js` | PASS, exit 0, 4 tests; `browser-production-categories.log` |

## Affected matrix coverage and acceptance

Local selected coverage: A01/A02 auth/accessibility; C01 home/store availability; C03 selected category/navigation/filter; C04 detail/quantity/price; C05–C06 cart/checkout/payment; C07 tracking; O01/O02/O03/O11/O24/O29/O33 and selected other owner headings; S01/P01/D01/SA navigation and admin widths. Each spec's named cases and output are the execution record; do not infer every interaction in a matrix row passed from a heading audit. The isolated cart/payment workflow also checks the owner payment queue. Browser spec viewport loops retain their individual widths and keyboard/error conditions.

BLOCKED: representative hosted/device p75 CLS/INP and route performance; full role/permission/tenant/network/offline matrix under agreed staging conditions. No staging URL, disposable staging identities or agreed physical devices are available. These leave hosted tails and less-exercised workflows unverified. Overall Phase 3 stays NOT COMPLETE even if all bounded local regression gates pass. Phases 11/12 remain excluded.

Rollback only this resumption's CSS/spec/progress edits using the exact pre-edit copies, preserving existing work and newer independent changes. Do not apply the entire pre-worktree patch as a reversal. Approval is required before starting another phase under AGENTS.md rule 1.
