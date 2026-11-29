# Phase 3 local evidence — 28 November 2026

## Scope and baseline

The pre-edit tracked checkpoint is `codex/checkpoint-phase3-tracked-20261128` (`d58c0e09dbf126d2f46747ad47b798ae2a5c03f0`). It preserves the existing uncommitted Phase 1/2 work without resetting the worktree. The [loading branch inventory](loading-branch-inventory.csv) covers 54 page modules. The [role navigation baseline](role-navigation-before.json) reached owner, staff, packer, delivery, and super-admin foreground routes on a disposable API/Mongo fixture. Each route has only one timing sample, so it cannot support a p50/p95 speedup claim.

The matched [before](vitals-before.json) and [after](vitals-after.json) runs use a Windows Chromium production preview, the same disposable Mongo/API fixture, and five fresh contexts each at 1365×768 and 390×844. Service workers were blocked in this pair. Each context opened the owner notifications route and selected Unread, then All. Raw samples include heading time, first fresh result, filter transition, layout shift, event durations, API requests/bytes, and document navigation count. `build-before.log`, `vitals-before.log`, `build-fixture-final.log`, and `vitals-after.log` retain the commands' output.

| Viewport | Metric | Before p50 / p75 / p95 | After p50 / p75 / p95 |
| --- | --- | --- | --- |
| 390px | Heading ms | 222 / 233 / 248 | 219 / 222 / 245 |
| 390px | Fresh inbox ms | 250 / 274 / 274 | 256 / 256 / 271 |
| 390px | Unread filter ms | 186 / 198 / 201 | 182 / 189 / 196 |
| 1365px | Heading ms | 236 / 240 / 281 | 255 / 263 / 288 |
| 1365px | Fresh inbox ms | 279 / 280 / 329 | 272 / 295 / 308 |
| 1365px | Unread filter ms | 175 / 202 / 214 | 182 / 186 / 187 |

Measured CLS was 0 in all ten samples for each build. The p75 of the largest observed interaction event per context was 16 ms at 390px before/after, and 24→16 ms at 1365px. This event sample is a local interaction proxy, not a field INP result. API request p50/p75/p95 was 14/14/14 before at both widths, 14/14/14 after at 390px, and 13/14/14 after at 1365px. Each context had exactly one document navigation. The timing differences are small and noisy; no speedup claim is made.

## Correctness checks

The production-browser tests exercise cached-to-fresh inbox data, an uncached slow inbox, exact-key Unread/All filters, injected read error and retry, back/forward filter restoration, responsive layouts, and one document navigation. The Udhar bill test exercises expanded payment history through a confirmed repayment refresh at 390px and 1440px, and a delayed first stats read cannot present a fabricated zero. Other isolated browser cases exercise offline saved reads, draft persistence, stock and payment workflows, and role routes. `browser-isolated-complete.log` records **88/88 PASS**; [role navigation after](role-navigation-after.json) has 44 foreground route visits across five roles, with one timing sample per route.

The separate mocked responsive/accessibility suite is **FAIL**, 47/64 passed and 17 failed. The same command against the pre-edit checkpoint also produced 47/64 and the identical 17 failing test names (`browser-e2e-before.log` versus `browser-e2e-complete.log`). These include an outdated Udhar heading assertion, a color-contrast failure, a warmup timeout, and several mobile/POS expectations. The matched baseline means no new failure was observed in that suite, but the 17 failures are not waived.

## Limits

No disposable staging URL or test accounts are available. Hosted devices, representative network conditions, load, and p75 field CLS/INP are **BLOCKED**. The local smoke and workflow suites do not cover every role/route/permission/tenant combination in the matrix; those cells remain **BLOCKED**, with regression risk especially on rarely visited detail routes and hosted offline/PWA behavior. Local Chromium samples cannot substitute for agreed-device or field gates. Phase 3 must not be marked complete on this evidence.
