# Over-engineering assessment

Audit date: 2 December 2026. Repository commit: `f66f7d557c0484f1764a315c2e9da4eac1984bc6`. This is a source audit of the clean working tree, with no production access. Source evidence is distinguished from measured behavior. The [finding register](13-PREVIOUS-FINDINGS-VERIFICATION.md) defines the full finding fields for IDs cited in these reports.

| Change or technology | Classification | Actual problem and simpler alternative | Cost / gate |
|---|---|---|---|
| Explicit public DTO and role-scoped socket events | Mandatory now | SK-01/SK-02 exposure; field allowlisting and existing permission logic | Medium code/regression cost; no new service |
| Offer pricing contract | Recommended now | SK-05 incomplete workflow; first clarify stacking and invoice rules | High correctness risk; no infrastructure |
| Instrumentation and matched staging baseline | Mandatory now | Performance magnitude unknown; use existing opt-in diagnostics | Low overhead, privacy validation required |
| Mongo index edits | Benchmark-dependent | SK-09/SK-15 need explain; keep current indexes meanwhile | Write/storage cost uncertain |
| Redis for app read cache | Benchmark-dependent | No proven repeat-read DB hotspot; current RTK/HTTP caches exist | New service/eviction/failure handling |
| Redis for sockets and limiter | Required before horizontal scaling | SK-03; simplest alternative is one replica | New service and two-replica testing |
| Job queue/worker threads | Future growth requirement | No measured queueing or event-loop block; keep current scheduler on one replica | Operational overhead |
| Microservices/Kubernetes/Kafka/sharding | Unnecessary over-engineering | No demonstrated scale or team boundary requires them | High operational and migration risk |
| Blanket memoization/framework migration | Unnecessary over-engineering | Route lazy loading and targeted selectors already exist; profile first | UI regression risk |

For any future cache, document exact endpoint, tenant/user/permission key, TTL, invalidation, stampede control, memory cap, failure fallback and reconciliation tests before implementation. Billing/stock/payment/accounting remain server-authoritative.
