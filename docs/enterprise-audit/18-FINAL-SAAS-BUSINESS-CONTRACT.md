# Final Smart Kirana SaaS business contract

**Decision, 2 December 2026.** This is the accepted target architecture, subject to the migration gates below. The platform remains one React application, Express modular monolith, MongoDB database architecture and Northflank deployment. The platform origin is environment configured; `smartkirana.in` is illustrative.

```mermaid
flowchart TD
  P[Platform Super Admin] --> O[Business Organization]
  O --> I[Owner identity and memberships]
  O --> A[Primary Store: public storefront + workspace]
  O --> B[Additional Store: public storefront + workspace]
```

Stores are siblings. Primary is a designation, never a parent. Each approved Store retains its immutable `_id` as the operational `tenantId`, global unique public slug, and independently owns branding, catalog, categories, offers, prices, inventory, customers, orders, checkout/payment settings, POS, billing, staff, suppliers, purchases, accounting, reports and operational audit data. One owner login obtains explicit memberships in multiple approved stores. Deleting or archiving one store must not cascade to its organization, owner identity or siblings.

## Control precedence

Effective access requires an active identity and membership or exact support grant, active organization, approved non-archived administratively active store, valid store subscription or explicit lifetime-free grant, module entitlement and operation-specific storefront/ordering switch. A subscription renewal or lifetime-free grant cannot clear an administrative suspension. Suspending one store affects only that store; suspending its organization affects all siblings. Storefront-off leaves entitled POS usable; ordering-off leaves public browsing usable where the storefront remains on.

The initial commercial model is **independent store-level subscriptions**, managed manually by Super Admin: trial, monthly, yearly, custom term, temporary free, lifetime free with explicit no-expiry semantics, and custom price. Organization-level subscription bundles and automatic gateway collection are deferred. Organization controls include active/suspended, maximum stores including an explicit unlimited value, permission to request, and manual approval. Store controls include activation/suspension, public storefront, online ordering, module entitlements, subscription, archive/restore and guarded permanent deletion. Active, suspended and archived stores consume quota unless an explicit audited slot-release policy applies. Pending requests create no Store and consume no permanent slot. Approval conditionally reserves quota in the same transaction as unique-slug Store creation, membership and request completion; retries return the same Store ID. Restoration rechecks quota if its slot was released.

## Customer identity and support

Target customer identity is a common login with independent store-scoped customer profiles/relationships, carts, addresses, favorites, orders, payment history, credit and Udhar records. Owner/staff membership is a separate authorization system. The current `User` model has a globally unique email and one `tenantId`; current customer login is store-specific. A dry-run identity map and explicit consent/conflict policy must precede any merge or schema migration. Never merge histories by matching email or phone. Store operators can only read their own store's customer relationship.

Super Admin console selects an organization and exact store. Store support access needs a short-lived, auditable grant; read-only is the default, and write scopes require explicit authorization and immutable actor/target/reason/outcome records. Current `tenantIsolation` super-admin bypass cannot authorize arbitrary business-data access. Platform metadata management and scoped support data access are distinct.

## Preservation and acceptance

Keep existing Store IDs, slugs and operational tenant references. Existing owners and stores retain access during an additive, reversible backfill. Public/store/ordering/entitlement decisions need one policy evaluator shared across REST, sockets and offline sync. Every API object filter, socket room, RTK cache key, IndexedDB snapshot, cart, draft, outbox and revision cursor must bind to the authorized Store ID and identity/session epoch. Store switching remains disabled until membership checks, cancellation of pending requests, stale-response rejection, offline expiry and multi-tab isolation pass. An old tab/request/event/snapshot/outbox item cannot render or write under another active store. Multiple tabs may select different stores only if each tab has independently scoped server context and client storage.

See [URL compatibility](19-URL-ROUTING-AND-COMPATIBILITY.md) and [implementation gates](22-ENTERPRISE-IMPLEMENTATION-MASTER-PLAN.md). No organization/customer schema or route migration is part of Phase 1.
