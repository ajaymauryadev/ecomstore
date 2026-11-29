# Phase 4 synchronization trace and limits

Date: 28 November 2026. Checkpoint: `codex/phase4-pre-sync-20261128` (`e6a110e518effc4fc8749edbfeadb69788d4be94`). The worktree already contained Phase 3 edits. These measurements are local synthetic test traces, not matched production-browser performance data.

| Domain | Immediate owner | Missed-event owner | Current redundancy / decision |
|---|---|---|---|
| Order, packing, delivery | Mutation RTK tags for actor; domain socket for peers | Durable revision check on reconnect and 60 s interval | Keep both socket and generic `data:changed`: post-response revision can fail. |
| Notification | Mutation tags for reader; persisted `notification:new` for recipient | Personal revision counter and inbox read | Keep persisted notification and socket event; inbox read only changes `Notification`. |
| Inventory, accounting, catalog, public store | Mutation RTK tags for actor; scoped `data:changed` for connected peers | Tenant/platform revision counters | Keep 60 s poll: generic revisions are post-response for most routes. |

Raw deterministic request samples from client tests (one sample per condition, same Vitest/jsdom fixture and RTK cache):

| Reconnect condition | Before active business GETs | After active business GETs | After revision GETs | Correctness |
|---|---:|---:|---:|---|
| Unchanged counters; Order, Packing, CurrentUser subscribed | 3 | 0 | 1 | No business query needs refresh. Before count comes from the pre-edit reconnect test's three tag subscriptions; after count comes from the revised test. |
| Product counter +1; one active and one dormant product key | not measured | 1 | 1 | Active key refreshes; dormant key remains cached and stale. |
| Repeated reconnect, unchanged counters | not measured | 0 additional | 1 additional | No duplicate product read. |

The two tests use different synthetic domains and are **not** a matched latency or overall request-count comparison. Sample count is one per condition, so p50/p95 and freshness lag are unavailable. The 60 s probe test checks six unchanged minutes with zero product reads and six revision reads, followed by one product read after its counter advances. The order/notification burst test checks four affected keys refetched once within its 75 ms window; this does not prove separate windows or real network writes meet the gate.

Commands and results: `client/npm test -- --reporter=dot` 190/190 PASS; `server/npm test -- --reporter=dot` 166/166 PASS; `client/npm run build` PASS. Focused `LiveUpdates`, `revisionChanges`, `savedData`, and packing outbox tests passed within those suites. The server suite covers transaction rollback on notification failure, POS and checkout process restart, tenant revision isolation, notification persistence, and packing 409/idempotent replay.

Affected Chromium command: `STOREFRONT_PRODUCTION=true npx playwright test e2e-isolated/saved-data.spec.js e2e-isolated/phase3-notifications.spec.js e2e-isolated/role-navigation.spec.js --config playwright.storefront.config.js --project chromium --reporter=dot`. Fixture produced repeated Mongo `ECONNRESET` errors, so the run was stopped after repeated failures. A single owner saved-data retry with `--grep 'owner:' --max-failures=1` failed before product view: the page remained on sign-in and the seeded product was absent. Browser cases are **BLOCKED/FAIL**, never PASS. Full affected route/role matrix, hosted matched traces, concurrent users, multi-tab cookie rotation, failed revision write after commit, and every critical-mutation crash window remain unverified.

Server `trackSavedDataChanges` increments many revisions in a `res.finish` callback. A process death between commit and that callback, or a failed revision write, can lose a counter permanently. Checkout records its tenant revision and notifications in the transaction, but this guarantee is not general. Preserve domain events and the 60 s fallback; no overall duplicate-request or freshness improvement is claimed.
