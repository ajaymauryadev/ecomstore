# Phase 08 — protected permanent store deletion

**Status: BLOCKED for production.** The repository contains no approved financial/legal retention expiry or signed recovery/backup disposal policy. The executor therefore rejects every production request unconditionally. In disposable test/development, it additionally requires `STORE_DELETION_ENABLED=true`, `STORE_DELETION_RECOVERY_APPROVED=true`, and a positive integer `STORE_DELETION_RETENTION_DAYS`. These flags are an explicit local policy gate, not proof of production approval. Every financial/legal row below is a hold regardless of age. No production record was accessed or deleted.

## Inventory and cleanup boundary

Inspected Mongoose models, `backupModels.js`, `backupMedia.js`, `uploadCleanup.service.js`, the archive/restore service, auth, store membership, sync revision, sockets and offline cache handling. Exact Store ID predicates only:

| Scope | Collections / references | Decision |
| --- | --- | --- |
| Retained financial/legal | orders, purchases, stock ledger, udhar customers/entries, expenses, salaries, returns, daily closings, suppliers, coupon usage, packing sessions, staff activity logs | Any row blocks execution. Audit logs stay even when deletion is allowed. |
| Eligible business data | categories, products, coupons, offers, notifications, customer profiles | Delete with `tenantId` or profile `storeId` only after holds clear. Legacy favorites remove only IDs of deleted products from shared Users. |
| Access and synchronization | store memberships, support grants, tenant/user-tenant sync revisions; refresh sessions for tenant-bound users, membership users and customer-profile users | Deactivate/revoke first; remove scoped rows later. Store archive and missing Store deny API/offline replay; sockets disconnect. On server denial, existing client `clearCredentials` deletes that account's saved snapshot. A device that remains offline cannot receive instant revocation. |
| Shared identity and quota | User, Organization, Plan, StoreRequest | Preserve identities, plans and request history. Unset only deleted `tenantId` bindings; preserve active shared accounts. Reconcile organization slot by Store count and update `primaryStoreId` to a sibling or null. |
| Media | public, private payment proof and legacy payment proof tenant directories; ImageKit `mediaassets` with exact tenant ID and scoped key | Preview counts paths; block ambiguous ownership, unscoped legacy references and retained/shared references. Delete each key idempotently, then require zero tenant media keys. Sibling media stays. |
| Tombstone | StoreSlug, StoreDeletion, AuditLog | Retain slug reservation, leased status/steps and start/complete audit rows. Job creation with start audit and completion with final audit each commit atomically. In-app recovery restore rejects a completed StoreDeletion tombstone. |

No operation uses `ownerId` or `organizationId` as a cascade predicate. Existing recovery restore targets a separate database. A full infrastructure restore from an old snapshot could omit both StoreDeletion and StoreSlug tombstones; durable external tombstone replay and backup expiry require an approved operational policy before production enablement.

## Gates and measurements

Checkpoint: `codex/checkpoint-phase08-deletion-20261203` at `c4d4ddd91604aace1f806ec6e3f371dd5e470bd3`; dirty baseline in `.git/phase08-deletion-preexisting.diff` and `.git/phase08-deletion-preexisting-untracked.txt`. No reset, clean, phase commit, deployment or production write.

- Backend focused: 3/3 PASS; final full suite 5 files / 233 tests PASS. Tests cover exact preview, default/financial/retention blocks, unauthorized actor, wrong typed ID/password, exact-store deletion, all sibling-scoped collection snapshots, media preservation, user/session preservation, interruption/retry/idempotence and stale recovery archive denial.
- Frontend final full suite: 44 files / 255 tests PASS; production build PASS with `VITE_API_URL=/api/v1` and empty `VITE_WS_URL`; lint 0 errors / 4 existing warnings. Raw logs are `.git/phase08-{server,client,build,lint}-final.log`.
- Chromium production preview: SA03 archived impact and owner denial PASS 1/1; SA01–SA05 Super Admin foreground navigation PASS 1/1. Disposable one-worker Mongo fixture; no hosted/device matrix claim. Initial unmatched build embedded `http://localhost:5000`; those failed browser attempts are invalid as feature evidence. Final same-origin build yielded 2/2 PASS, log `.git/phase08-browser-final.log`, with role-navigation raw visible samples 945, 342, 145, 231 ms (one each, no p50/p95 or speed claim). An earlier valid local run yielded 307, 115, 65, 83 ms under another run window and is not compared.
- Baseline had no deletion endpoint, so there is no comparable before/after deletion latency. No performance improvement is claimed. Correctness is compared by exact before/after store, sibling collection and media snapshots.

**Release blockers:** approved retention/legal and backup expiry/recovery policy, durable tombstone treatment across full database restores, representative hosted/multi-replica/device/offline gates and production recovery drill. Keep permanent deletion disabled until these are resolved and reviewed. Rollback only Phase 08 code and tracker/evidence hunks against the checkpoint plus saved dirty baseline; retain StoreDeletion/StoreSlug/audit tombstones for any deletion already performed in a disposable environment.
