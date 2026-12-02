# Backend performance

Audit date: 2 December 2026. Repository commit: `f66f7d557c0484f1764a315c2e9da4eac1984bc6`. This is a source audit of the clean working tree, with no production access. Source evidence is distinguished from measured behavior. The [finding register](13-PREVIOUS-FINDINGS-VERIFICATION.md) defines the full finding fields for IDs cited in these reports.

Protected tenant routes read User then Store (`server/src/middleware/auth.js:22-44`, `tenantIsolation.js:18-30`, SK-13). Dashboard and report handlers issue multiple aggregations/counts (SK-11). Mongo's max pool is fixed at ten (`server/src/config/db.js:10-17`, SK-14). `server/src/app.js:20-61` configures compression, request limits, sanitizer, headers, CORS and a traffic limiter. `server/server.js:37-54` handles SIGTERM and unhandled failures. Upload cleanup runs in-process (`uploadCleanup.service.js:118-123`).

These are source-identified costs, not measured bottlenecks. Record per-template p50/p95/p99, DB command count/time, pool wait, response bytes, CPU, RSS, event-loop lag and errors at representative concurrency before changing pools, queues, workers, streams or auth caching. Backup/export workloads and report memory need separate bounded-fixture tests. No evidence currently justifies a queue or worker thread.
