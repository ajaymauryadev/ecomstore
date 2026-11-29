# Phase 10 — Reliability, security and financial integrity

Date: 28 November 2026. **Implemented and locally validated; overall release gate BLOCKED** pending representative staging concurrency/fault workload and an operational backup drill. No deployment or production data change.

## Checkpoint and scope

Pre-edit tracked worktree: `codex/checkpoint-phase10-tracked-20261128`, commit `00daedf16a37135b4ed72de0173e2a8181adefaa` (created with non-mutating `git stash create` and a tag). This preserves the earlier tracked phases, including the existing hook, sync middleware and progress changes. Existing untracked work was left in place. No phase commit includes unrelated work, and no reset/clean was used.

Inspected controller callers, POST/PATCH routes, permission/tenant/order-access middleware, model indexes, order submission, stock reservations, supplier and Udhar allocation, accounting-day/finalization logic, audit/notification services, the manual financial outbox, packing replay receipts, RTK base query, backup capture/encryption/reconciliation/restore and disposable browser fixtures.

## Confirmed defects and changes

- Protected transactions previously committed before the response `finish` handler incremented most revisions. `runInTransaction(work, { req, tenantId })` now commits tenant and platform revisions with the mutation; the finish handler skips scopes already recorded. Transaction callbacks, revision increments and deferred socket hints reset on each driver retry. GET transactions do not publish mutation revisions. Existing polling/reconnect recovery remains enabled.
- Packing accept/start/missing/complete/verify, delivery settlement, assignment, POS packing assignment, customer cancellation and payment proof/verification now persist their existing notifications inside their authoritative transactions. Inbox failures abort the mutation. Socket hints execute only after commit; missed hints recover through the persisted inbox and revision poll. Checkout already persisted its inbox atomically; its platform revision now shares that commit too. This guarantees durable state discovery, not exactly-once socket delivery.
- Purchase creation, return creation and stock adjustment lacked durable submission receipts. A shared submission service adds optional `Idempotency-Key` handling with tenant-scoped unique indexes on each authoritative record. Same actor/key/body replays the record; changed actor/body returns 409; legacy callers without a key retain their API behavior. The receipt commits with stock, allocation and audit writes. Fingerprints are excluded from normal responses and owner exports, and retained in encrypted recovery archives.
- Customer order tracking now waits for session initialization before requesting a customer-only order; guest-token requests and offline saved access remain available. A real browser trace demonstrated an unauthenticated order read racing refresh and returning 404. Four new unit cases cover the gate.
- Their client forms now persist the original payload and key before sending, and offer manual retry after an uncertain result. No financial intent posts automatically on reconnect. Validation rejection releases a corrected draft; 409/429/network failures retain the original intent.
- The shared hook now separates pending intents when the account, permission scope or form scope changes; stale completions cannot replace a different scope's pending intent. A second click rejects as pending instead of returning an unconfirmed success. The initial in-flight request does not display a retry state.
- Expense create/edit/archive and salary setup now use transactions. Salary setup's update and status calculation serialize with salary payments. Existing financial audit rows for checkout/POS, purchases, returns, stock adjustments, expense operations, salary payments, Udhar collection, payment verification, delivery and packing completion are written in the relevant transaction, so failed audit writes abort those postings. Existing embedded timelines, allocation receipts and audited closing corrections remain authoritative.
- A confirmed pre-existing error path allowed a low-stock purchase or stock adjustment to commit and then return 500 if Socket.IO was unavailable. These post-commit hints are now best effort, with durable revision/inbox recovery.

## Mutation invariants and regression evidence

| Mutation family | Required invariant | Evidence |
|---|---|---|
| Customer checkout / POS billing | Server price/tax/coupon authority; payment legs plus pending debt equal bill; one order and stock movement per key; failed inbox/Udhar/revision/audit rolls everything back | Existing quote/coupon/oversell/split/rollback tests; new revision fault, real process death after commit and replay; browser lost bill response |
| Purchase / supplier payment | Invoice total = paid + pending + credited; supplier totals equal allocated invoices; one opening/account receipt per request; stock ledger equals purchased quantity | Existing allocation/concurrent-overpayment/rollback/return-credit tests; new parallel purchase replay and receipt recovery; supplier and purchase browser retries |
| Stock adjustment / return | Nonnegative stock; each ledger row satisfies before + change = after; ordered chain ends at authoritative variant stock; return reservation/refund cap consumed once | Existing POS/edit/oversell/refund races; new parallel adjustment and return creation/approval; mobile/desktop lost-response retries |
| Udhar / bill collections | Customer balance matches debit/credit/reversal history; tender sum and remaining bill debt reconcile; one receipt and frozen allocation per key | Existing concurrent bills, split payments, targeted collections, reversals and rollback tests; new revision fault, tenant denial and transactional collection audit |
| Expense / salary | Expense remains a single operation; salary totalPaid equals payment sum; status derives from current salary and payment sum; posting and audit fail together | New expense audit failure and parallel operation replay; salary setup/payment race and duplicate payment assertions; existing Day Close salary legs tests |
| Daily closing | Finalized snapshot stays frozen; stale versions/review keys reject; owner corrections append previous/revised snapshots and audit | Existing finalize/retry/concurrency/version/correction/local-date tests, now with transactional revisions; daily-closing browser workflow |
| Packing / delivery / assignments | Assigned actor/tenant/permission rechecked; operation receipt and activity once; changed assignment conflicts; COD settlement/stock consumption once | Existing packing replay/reassignment/quantity, role and delivery tests; new failed packing inbox rollback; live owner/employee/packer/delivery browser cases |
| Session / tenant access | Current session/token permissions decide access; foreign IDs cannot read or mutate another tenant's data | Existing refresh rotation/reuse/password/permission/revocation tests; expanded financial foreign-owner/customer/anonymous denial with exact before/after collection comparison |
| Recovery | Verified isolated DB/media match captured authoritative reconciliation and preserve idempotency receipts; corrupt/foreign/interrupted archives never become ready | Existing encrypted full export/5,001-row/private-media/isolated app smoke and corruption tests; new mutation receipt/owner-redaction/reconciliation restore drill |

The new driver tests inject a transient transaction error and an unknown commit acknowledgment. An unknown acknowledgment retries commit without re-running the financial callback. The real child process exits immediately after Mongo acknowledges checkout commit, before controller continuation/HTTP success/socket publication; a fresh API process replays one order, one ledger movement and the durable inbox/revisions.

## Comparable local measurements

`server/scripts/phase10-reliability-benchmark.js` creates a fresh disposable single-member WiredTiger replica set, the same 200-unit product and owner, pool size 10, loopback network, one warmup, then 10 sequential new POS writes, 10 explicit replays, five independent concurrent writes and five requests sharing one key. It never loads `.env` or accepts a database URI. Node/Mongo versions and every raw latency/status/record ID are in `timing-{before,after}.json`.

Baseline imports the exact checkpoint source extracted under ignored `.cache/phase10-baseline`, using the same installed dependencies. Final before/after ran sequentially without overlapping test/build/browser workloads. This is an unthrottled local API workload, not a mobile/network/staging benchmark.

| Workload | n per run | Before p50 / p95 ms | After p50 / p95 ms |
|---|---:|---:|---:|
| New POS writes | 10 | 23.85 / 34.42 | 21.98 / 42.51 |
| Confirmed replays | 10 | 11.09 / 15.00 | 9.26 / 14.24 |
| Independent concurrent writes | 5 | 127.12 / 155.71 | 130.31 / 159.84 |
| Concurrent duplicate requests | 5 | 63.27 / 63.90 | 60.42 / 62.07 |

Both runs reconcile **17 orders, 17 ledger rows, stock 200 → 183, an unbroken before/change/after chain, and one order per submission key**. No general speedup is claimed. Durability adds writes and shares the platform counter, so contention and tail latency remain a staging release risk. Sample sizes are too small for capacity claims.

Reproduce from `server/`:

```powershell
node scripts/phase10-reliability-benchmark.js ../.cache/phase10-baseline/server/src ../docs/performance/phase10/timing-before.json
node scripts/phase10-reliability-benchmark.js src ../docs/performance/phase10/timing-after.json
npm test -- --reporter=dot
```

## Validation status

- Backend baseline: **PASS**, 5 files / 167 tests (`backend-before.log`). Final backend: **PASS**, 5 files / 179 tests (`backend-final.log`). All fixtures and restore targets use disposable databases/media. Injected failures intentionally produce error log entries.
- Frontend: **PASS**, 42 files / 222 tests (`frontend-final.log`), including retained payload/key on 409/429/timeout, account switch, first pending state and double click.
- Production build: **PASS**, API `/api/v1`, sockets enabled, empty WS override (`build-final.log`). Lint: **PASS**, zero errors / three existing layout fast-refresh warnings (`lint-final.log`).
- Browser final results: **PASS 45/45**, Chromium production preview, disposable API/replica set, fonts stubbed locally (`browser-final-verified.log`); the two new cases cover purchase, stock and return lost responses at 390px and 1440px. Earlier failed iterations are retained in the logs; the first retry-state regression and the ambiguous new test locator were fixed without weakening business assertions. A subsequent expanded run exposed the tracking/refresh race (fixed), an external-font load timeout (fonts stubbed in the final run), and a 600 ms Udhar transient assertion race (replaced with an explicit response gate, retaining both unavailable and confirmed-count assertions).
- Existing regression specs exercise selected C05/C06/C08/C09, O02/O09/O10/O14–O19/O22–O27/O34, S02/S03/P01/P02/D01 and role/saved-data scenarios. An exercised case is not an assertion that every condition in the full route matrix has passed.

Final browser command from `client/` (no concurrent rebuild):

```powershell
$env:STOREFRONT_PRODUCTION='true'
$env:STOREFRONT_OFFLINE_FONTS='true'
npx playwright test --config playwright.storefront.config.js phase10-reliability.spec.js pos-walkin.spec.js udhar-split.spec.js supplier-payments.spec.js bill-settlement.spec.js daily-closing-expenses.spec.js owner-fulfillment.spec.js cart-payment-regressions.spec.js realtime-work.spec.js search-buy-assignment.spec.js saved-data.spec.js role-navigation.spec.js --reporter=list
```

## Blockers and release decision

**BLOCKED:** no configured representative staging URL, disposable staging identities, multi-replica deployment/fault harness, or operational backup-vault/provider credentials were supplied. Local synthetic tests cannot establish concurrent staging invariants, live incident rates, 25/50-user throughput, real device/network tails, backup retention/alert delivery or recovery from provider/host loss. The encrypted local recovery drill is PASS; an operator-controlled production-like vault/host recovery exercise remains BLOCKED.

**Decision:** keep Phase 10 unapproved for release and do not mark it complete until those gates and the remaining route/role/device conditions are evidenced. No sync mechanism was removed and no production migration/deployment ran. Do not begin Phase 11 automatically.

## Rollback

Reviewably reverse only Phase 10 hunks against the checkpoint, preserving prior work and new unrelated user edits. Restore paired controller/helper/model/client changes together. New optional receipt fields can remain as inert data when old code runs; the three partial unique indexes can remain until an operator-reviewed removal is appropriate. Do not erase receipt history. No backfill or destructive migration is needed. Before a release, build/verify the unique indexes on purchases, returns and stock ledgers; duplicates in new key fields must block release rather than be deleted. If a staging invariant fails, stop the optimization and reconcile only affected disposable records before rerunning.
