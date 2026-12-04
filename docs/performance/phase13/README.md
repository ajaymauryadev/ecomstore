# Phase 13 — Conditional distributed scaling decision (3 December 2026)

## Workload and availability evidence

Phase 12 used a disposable two-store MongoDB replica set and a single local API process on loopback. The API comparison sampled two sequential and eight four-concurrent requests per route. Its four-concurrent p95 was 56.30 ms for catalog search, 83.29 ms for price sort, and 73.40 ms for dashboard; these are small local samples, not hosted capacity or availability measurements. The twelve-line POS run had ten bills, 48 MongoDB commands per bill after its batch-read change, p50/p95 66.30/179.43 ms, no errors, and reconciled stock and ledger rows. Checkout had ten single-item requests, p50/p95 24.77/29.15 ms, no errors, and reconciled stock. Raw samples, exact fixture, and limits are in [Phase 12](../phase12/README.md) and its linked JSON files.

SK-03 [source audit](../../enterprise-audit/13-PREVIOUS-FINDINGS-VERIFICATION.md) confirms process-local Socket.IO delivery, default in-memory rate-limit state, and a cleanup interval per process. It identifies correctness work required *before* a second replica, but contains no evidence of demand for a second replica. The [scalability audit](../../enterprise-audit/09-SCALABILITY-AND-SYSTEM-DESIGN.md) recommends keeping one replica until a two-replica fault test proves correctness.

No agreed request/user concurrency and mix, availability target, hosted single-replica CPU/heap/event-loop/throttling/restart trace, Northflank allocation, or representative staged load/failure run is recorded. Therefore neither “one replica meets agreed requirements” nor “horizontal scaling is required” can be established. Do not infer hosted headroom from loopback latency. The Phase 12 p95 samples are not a matched baseline for a distributed architecture change.

## Decision

**DEFERRED, evidence gate open.** Keep the current architecture and do not alter the actual Northflank replica count, which this source-only review cannot verify. Do not install Redis, a Socket.IO adapter, distributed limiter, cleanup lease, or transport/session-affinity changes; do not alter production data. Revisit the conditional branch only after an agreed workload and availability target, representative single-replica staging/host trace, and demonstrated capacity or availability gap. If justified, require the two-replica cross-instance event, revocation, rate-limit, cleanup, process-failure, drain/readiness, and financial/stock tests specified in the request before deployment. Northflank-managed load balancing remains the intended load balancer.

Application read caching is separately **DEFERRED**. Phase 12 found no measured repeat-read DB bottleneck or safe cache benefit. In particular, price-sort and pool-size candidates had mixed or worse matched results. Existing client and HTTP caching remains; checkout, stock, balances, and accounting continue to use authoritative database state. If a repeat-read bottleneck is later demonstrated, measure the proposed cache against the same fixture and require tenant-safe keys, bounded TTL and memory, invalidation, failure handling, and stampede protection.

## Verification boundary

There is no runtime implementation in this phase, so there is no before/after runtime measurement or changed behavior requiring a new regression test. The existing Phase 12 raw samples remain the evidence. Local backend/frontend/build and selected browser smoke results are recorded in `ECOMSTORE_IMPLEMENTATION_PROGRESS.md`. Representative hosted load, two-replica fault tests, and the complete route/role/device matrix are **BLOCKED** until a justified scaling branch and approved disposable environment exist; they are not marked PASS.
