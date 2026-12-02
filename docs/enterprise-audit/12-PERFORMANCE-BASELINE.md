# Performance baseline

Audit date: 2 December 2026. Repository commit: `f66f7d557c0484f1764a315c2e9da4eac1984bc6`. This is a source audit of the clean working tree, with no production access. Source evidence is distinguished from measured behavior. The [finding register](13-PREVIOUS-FINDINGS-VERIFICATION.md) defines the full finding fields for IDs cited in these reports.

## Current measured samples

None. Sample count **0** for current-commit browser load, API p50/p95/p99, Mongo query time, payload bytes, CPU/RSS/event-loop lag, concurrent errors, IndexedDB cost and socket lag. No percentile is reported. The requested test/build commands failed before producing a current bundle (see [11](11-TESTING-AND-QUALITY-ASSURANCE.md)). `client/dist/` exists as an ignored artifact, but its source commit/build flags were not verified, so it is not a current bundle baseline. Previous JSON samples under `docs/performance/` are historical and incomparable to this checkout.

## Reproducible measurement protocol

Use a disposable staging tenant/replica set, fixed commit/lockfiles, fixture cardinality, allocation, browser/device/network, cache/SW/IndexedDB state and role. Run at least five cold and five warm samples per priority route; record raw samples, count, p50/p95/p99, request count/bytes, LCP/INP/CLS and errors. For API/catalog/report paths, capture correlated response and Mongo command timings plus `explain('executionStats')`; use the same filters and index set. Measure heap, event-loop lag and CPU at fixed concurrency, and offline install/cache bytes and reconnect lag by role. Repeat after each change under matched conditions and reconcile stock/ledger/order totals. A single synthetic query or build wall time cannot establish hosted speed.
