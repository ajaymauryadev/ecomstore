# Phase 10 business correctness and durable synchronization — 3 December 2026

## Scope and checkpoint

This resumption addresses SK-05, SK-08 and SK-10 only. Checkpoint tag `codex/phase10-business-sync-pre-20261203` points to `c4d4ddd91604aace1f806ec6e3f371dd5e470bd3`; `.git/phase10-business-sync-pre.patch` records the pre-existing tracked worktree changes and `.git/phase10-business-sync-pre-untracked.txt` records pre-existing untracked paths. These are required together for a faithful rollback; the tag alone does not capture the dirty workspace. No unrelated changes were reset or committed.

## Pricing decision and preserved contracts

`Offer` defines `combo`, `festival_pack`, `ration_pack`, `buy_x_get_y`, `wholesale` and `bulk`. None has an approved contract for checkout/POS eligibility and allocation. The storefront's `offer=true` filter refers to a product variant's `offerPrice`, not an `Offer` document. Current supported customer pricing remains variant retail/offerPrice, with coupon validation and post-discount tax; POS retains variant retail/offerPrice, permission-checked unit overrides and bill discount, and zero tax. Both routes now use the same minor-unit variant price and final money calculation. The existing order snapshot, refund basis, stock reservation, Udhar posting and report inputs remain intact. Coupon expiry is exclusive at the expiry instant and rechecked in the transaction claim filter.

New managed Offer records are inactive drafts. Activation requests return 409. Existing records are not rewritten; owner reads carry `pricingAvailable:false` and the page labels even legacy `isActive:true` rows as pricing unavailable. Public catalog/checkout/POS do not consume managed Offer records. Editing a legacy row saves it inactive. No managed discount is advertised as working.

**Rule decision needed before any managed type can be enabled:** specify per type whether it applies online, POS or both; eligible product/variant and quantity matching; overlapping offer and variant offerPrice priority; whether coupons and manual POS discounts stack and in what order; minimum order threshold basis; start/end timezone and boundary; tax basis and rounding at unit/line/order level; partial fulfillment, cancellation and refund allocation; and stock treatment of free/bundled items. Bundle types need a price and tax allocation across component lines; buy-X-get-Y needs deterministic free-item selection; tier types need overlap and threshold selection. These are product/accounting decisions, not defaults inferred from model fields.

## Synchronization decision

The existing MongoDB transaction wrapper records domain revisions in the same majority-committed transaction as the mutation. Coupon and managed Offer writes now use that wrapper. The platform counter is incremented only for paths feeding the platform's store/user/plan and per-store order/product views; tenant marketing and accounting changes use tenant revisions alone. Response-finish hints, revision polling and reconnect recovery remain. A failed revision write aborts the coupled transaction. The generic response-finish path remains for nontransactional writes; it is still a durability gap for any critical mutation not yet converted.

## Verification and limits

The backend suite covers process interruption after commit, idempotent replay, ambiguous timeout and retry, concurrent last-item sale, coupon limits, refund/tax rounding, foreign-store access, supplier/Udhar/stock/reports reconciliation and revision failure rollback. New tests check managed Offer draft/activation behavior, legacy Offer nonpricing in customer/POS, and tenant-only revision scope for marketing/coupons. Browser matrix coverage here targets O32, C05/C08, O02/O09/O11/O22–O25/O27, and Phase 4 sync/reconnect. See adjacent `business-sync-*.txt` and timing JSON for exact commands/results; failures are not waived.

No production data or hosted environment was changed. Representative staging multi-replica contention, operational recovery and full device/role matrix remain unavailable. No throughput claim follows from the local synthetic workload.

### Comparable local POS samples

The before source is a copy of the pre-edit `server/src` with the seven edited runtime files restored from checkpoint HEAD; all pre-existing dirty/untracked modules are retained. The after source is current `server/src`. Both ran with the same updated benchmark fixture (valid stored refresh sessions), Node v24.14.1, MongoDB 7.0.14, one disposable WiredTiger replica-set member, pool 10, loopback, 200 stock, one warmup, and sequential runs without test/browser overlap. Ten new writes, ten replays, five independent concurrent requests, five same-key requests and ten parallel coupon creations split between two stores per arm. Raw per-request samples, statuses and order IDs are in [before](business-sync-timing-before.json) and [after](business-sync-timing-after.json).

| POS workload | Before p50/p95 ms | After p50/p95 ms |
|---|---:|---:|
| New bills, n=10 | 23.69 / 34.99 | 23.05 / 42.44 |
| Replays, n=10 | 10.51 / 16.15 | 10.34 / 11.71 |
| Independent concurrency, n=5 | 158.22 / 200.65 | 152.43 / 194.58 |
| Duplicate concurrency, n=5 | 74.01 / 77.75 | 73.13 / 77.39 |
| Cross-tenant coupon writes, n=10 | 47.21 / 53.43 | 69.72 / 80.60 |

Both arms reconcile 17 orders, 17 ledger rows, stock 200→183, the ledger chain, one order/key, five coupons and five coupon revisions in each tenant. Coupon writes incremented the shared platform counter 10 times before and zero times after. Cross-tenant coupon latency increased in this small run because coupon and revision now commit together; removing platform contention did not offset the added transaction cost. The samples do not establish capacity, and POS still updates the platform counter because super-admin per-store order and product views depend on it. Representative staging contention remains **BLOCKED**.

### Phase gates

- Backend: `server/npm test -- --reporter=dot` **PASS**, 5 files/236 tests, exit 0 ([log](business-sync-backend-final.txt)). This includes commit interruption/replay, lost response, last-item race, refund/tax, cross-store denial and ledger/report checks. The new managed pricing and revision checks pass.
- Frontend: `client/npm test -- --reporter=dot` **PASS**, 44 files/255 tests, exit 0 ([log](business-sync-frontend-final.txt)).
- Production client build: `VITE_API_URL=/api/v1`, websockets enabled, empty WS override, `npm run build` **PASS**, exit 0 ([log](business-sync-build-final.txt)). Server lint **PASS**, exit 0.
- Production Chromium browser, disposable replica/API, 390px and 1440px where specified, local fonts: O32, customer/payment, POS, supplier/Udhar, closing and sync cases **PASS 22/23**; **FAIL 1/23**, O02 POS direct billing at 1440×900 ([log](business-sync-browser-final.txt)). The final button exists and the bill amount is correct, but `toBeInViewport` fails because the current owner layout pushes it below the screen. The focused rerun also **FAIL** ([log](business-sync-browser-pos1440-rerun.txt)). This page/layout was not edited in this resumption; the gate remains failed rather than weakened.
- Hosted multi-replica interruption/recovery, operational vault restore and complete role/device matrix: **BLOCKED**, because no representative staging URL, identities or operator recovery environment is available. Risk: contention, durable notification delivery and full live coverage remain unverified.

**Decision:** Phase 10 remains open and unapproved. Fix the 1440px POS viewport regression and rerun affected browser cases, then complete staging/recovery gates before declaring the phase complete. No next phase or deployment.

**Rollback:** selectively reverse only this resumption's changes using the checkpoint tag plus the pre-worktree patch/inventory, keeping prior work and user changes. Do not reset/clean the worktree or delete Offer records, receipts, stock/financial data or cache. Restore the shared pricing service together with both callers and restore revision policy together with middleware/transaction changes.


