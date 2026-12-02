# Multi-store SaaS architecture decision draft

> **Accepted direction with refinements, 2 December 2026:** [Final business contract](18-FINAL-SAAS-BUSINESS-CONTRACT.md), [URL compatibility](19-URL-ROUTING-AND-COMPATIBILITY.md) and [master plan](22-ENTERPRISE-IMPLEMENTATION-MASTER-PLAN.md) supersede this earlier draft where it suggests `/s` as canonical, optional organization-wide subscription, or permanently store-specific customer identity. Current authorization covers Phase 0/1 security only; no organization schema, route or customer migration is approved.

**Status:** Proposed architecture for review, 2 December 2026. No source code, schema, data, or deployment changes are authorized by this document. Pre-edit checkpoint: `codex/checkpoint-multistore-architecture-20261202` at `f66f7d557c0484f1764a315c2e9da4eac1984bc6`; copies of the prior untracked reports are under ignored `tmp/multistore-architecture-preedit/`.

## Business boundary

```mermaid
flowchart TD
  P[Platform Super Admin] --> O[Business Organization]
  O --> I[Owner identity and memberships]
  O --> S1[Store A: storefront + workspace]
  O --> S2[Store B: storefront + workspace]
  S1 --> D1[Catalog, customers, orders, inventory, finance]
  S2 --> D2[Catalog, customers, orders, inventory, finance]
```

Store A and Store B are **siblings**. An organization is a commercial and access-control parent, never an operational tenant. Every approved store is an independent operational tenant whose existing `Store._id` remains the `tenantId` on products, categories, offers, users where applicable, orders, inventory, POS, purchases, suppliers, accounting, audit records, notifications, revisions and backups. A store must never be represented as a child of another store. One React build, one API service and one deployment serve all stores.

The primary store is a designation on an organization or membership, not a parent store. Deleting or archiving one store does not remove the organization, owner login or siblings. Organization-wide analytics, if introduced, aggregate explicitly authorized store IDs and never relax individual write scope.

## Evidence in the current repository

| Area | Current behavior | Consequence for this design |
|---|---|
| Store model | `server/src/models/Store.js:11-25,89-128,145-147` has a globally unique slug, one `ownerId`, store-level subscription/modules/active status, and no organization ID | Keep IDs/slugs; add explicit sibling membership and distinct control dimensions in a later approved phase |
| Identity | `server/src/models/User.js:31-43,84-85`, `server/src/utils/jwt.js:16-29` bind a user/access token to one tenant | One owner login needs an organization membership and an explicit active-store context |
| Provisioning | `server/src/controllers/superAdmin.controller.js:73-117` creates a new Store and new owner User in one transaction | Additional-store approval needs a separate path that reuses the owner identity and enforces quota/idempotency |
| Public URL | `client/src/App.jsx:173-185`, `client/src/constants/routes.js:57-66`, `server/src/routes/storefront.routes.js:61-64` already resolve `/s/:storeSlug` | Preserve the path and reuse its UI for every approved store |
| Store gating | `server/src/middleware/tenantIsolation.js:6-31`, `server/src/controllers/storefront.controller.js:56-63`, `server/src/middleware/customerStore.js:6-14` couple availability to store/subscription checks | Introduce one explicit policy evaluator for each operation type; storefront-off must not disable eligible POS |
| Support | `server/src/controllers/superAdmin.controller.js:184-216` logs a support visit; `tenantIsolation.js:7` bypasses the middleware for super admin | A log entry is not an access grant. Replace broad bypass for store data with scoped, audited support authorization |
| Offline/realtime | `client/src/offline/storage.js:86-96` scopes snapshots by user/role/tenant/store; `server/src/config/socket.js:26-63` joins token tenant rooms | Switch must rotate active context, clear in-memory data, isolate saved data/outbox and rejoin only authorized store rooms |

## Proposed entities and identity contract

- **Organization:** immutable ID, display name, primary owner identity, lifecycle status (`active`/`suspended`), `maxStores`, `mayRequestStores`, subscription policy if organization-wide, version for optimistic/conditional updates, audit metadata. It has no product/order/stock ledger.
- **Store:** retain `_id`, `slug` and current tenant data; add `organizationId`, lifecycle state (`pending`/`active`/`suspended`/`archived`), explicit `publicStorefrontEnabled`, `onlineOrderingEnabled`, store subscription validity or `lifetimeFree`, and per-module entitlements. Keep display branding, payment, checkout, staff and settings on the store. Clarify defaults for migrated stores to preserve current access.
- **Membership:** unique `(userId, organizationId, storeId or organization-wide scope)` grant with role/permissions and status. The existing owner User record remains the login identity for the primary store and gains ownership of its organization. Additional approved stores grant that identity store-owner membership. Staff grants remain store-specific. Customers remain store-specific, including their cart/history and personal data.
- **Store request:** immutable request ID, organization ID, requester, proposed slug/name, status, review actor/reason/time, idempotency key and approved store ID. A rejected request cannot become an operational tenant without a new authorized approval.
- **Support grant:** super-admin identity, exact organization/store, allowed read operations by default, optional explicit write scopes, justification, approver where required, expiry, revocation/version and immutable audit trail. It does not impersonate the owner or inherit owner credentials.

An owner signs in once, lists only approved memberships, selects a store, and receives an active-store context. A short-lived store-scoped access token (or an equivalently checked server session) names the selected `storeId`, organization ID, membership version and permissions. The server rechecks current organization/store status and membership for privileged requests; token contents alone cannot authorize a switched store. Refresh must preserve or reselect only a still-authorized store. Existing single-store `/store` and `/staff` paths can remain as compatibility views for the selected store; the UI must show the active store clearly. Keep current API response contracts until an approved migration plan names additions.

The global unique email on `User` (`server/src/models/User.js:14-20`) is also a customer-identity design constraint: two independent stores may encounter the same customer email. Before changing it, decide whether a customer has one global login with store-scoped customer profiles or separate store credentials, then test existing login, recovery, order ownership and privacy. The owner membership design does not silently merge customer histories.

## Policy precedence and independent controls

An operation is allowed only after all applicable checks pass: authenticated active identity → valid current membership or scoped support grant → active organization → active, approved, non-archived store → applicable subscription (`lifetimeFree` or active entitlement within term) → module permission → operation-specific switches. A renewal updates subscription state only; it never changes organization/store administrative suspension. Default-deny unknown/missing state during migration, with an explicit compatibility mapping for existing stores.

| Super Admin control | Public browse | Online checkout | POS and workspace | Sibling store |
|---|---|---|---|---|
| Organization suspended | Block or show unavailable state | Block | Block | Also blocked |
| One store suspended or archived | Block | Block | Block | Unaffected |
| Public storefront disabled | Block public browse | Block | Continue if entitled | Unaffected |
| Online ordering disabled | Browse stays available | Block new checkout/payment submission; preserve authorized existing-order servicing as policy requires | Continue | Unaffected |
| POS entitlement disabled | Browse per storefront switch | Checkout per ordering switch | POS blocked; other entitled modules continue | Unaffected |
| Subscription expired, not lifetime-free | Policy-defined restricted public state | Block new orders | Block paid modules, retaining safe read/export/admin recovery paths | Unaffected unless organization-level subscription governs both |
| Subscription renewed while administratively suspended | Still blocked | Still blocked | Still blocked | No change to siblings |

Keep `Store.isActive`, subscription fields and module settings readable for old clients during transition, but introduce explicit policy state as authority. Storefront, order access token, customer auth, payment proof, upload, revision, and all business routes must apply the same effective organization/store state. Do not let a public-storefront toggle leak into POS availability. Provide explicit, audited Super Admin actions for organization and individual store suspension, storefront/ordering switches, entitlements, subscription, lifetime-free status, quota/request permission, archive/restore and deletion.

## Provisioning, lifecycle and preservation

1. The owner submits a request only if `mayRequestStores` is true and the organization is active. Requests are pending by default. Validate proposed slug but do not reserve an operational storefront by creating an active Store.
2. Super Admin reviews and explicitly approves or rejects. Approval runs in a MongoDB transaction on a replica set. A conditional organization update reserves one quota slot under `approved + reserved < maxStores`; a unique request/idempotency index prevents duplicate approvals; the Store slug's unique index resolves concurrent slug conflicts. Create the sibling Store and owner membership, mark the request approved with `storeId`, and record an audit event in the same transaction or a durable outbox. On retry, return the same approved Store ID. Roll back the reservation on transaction abort/rejection.
3. On approval, initialize independent store settings, catalog, inventory, checkout/payment configuration and workspace defaults without copying another store's customer, stock or financial records. Granting access to a sibling does not mutate the primary store's identity or tenant references.
4. Archive first: block new operations, preserve ledgers and references, hide normal listings, and provide audited restore. Permanent deletion requires a separate protected workflow with retention/legal/financial and backup checks, dual confirmation, explicit store ID, and proof that the organization, owner and siblings remain. It must not cascade through `organizationId` or `ownerId`. No deletion or migration is performed in this phase.

For existing stores, an approved migration would create one organization per current owner/store grouping, set the primary-store designation, add memberships, and preserve every `Store._id`, slug and operational `tenantId`. Duplicate owner identities, shared contact details, legacy customers and ambiguous ownership require a dry-run report and manual resolution; never merge by email alone. Backfill and cutover must be resumable, reversible before writes, and verified by counts and sample authorization checks. No migration is authorized now.

## URL and tenant resolution

Keep `https://<platform-host>/s/<unique-slug>` as the initial canonical public path and preserve current `/s/:storeSlug/*` links. Resolve the slug to one approved Store ID at the API boundary; every downstream query uses that ID. A future `StoreDomain` mapping can hold normalized host, verified ownership, store ID, canonical preference and status, with a unique host index. A shared resolver would use either an allowlisted platform host plus path slug or a verified host mapping, then apply the same Store policy. Host headers and proxy forwarding are untrusted until validated. A custom-domain request with an inconsistent path/host store ID must fail closed. No wildcard subdomain, DNS or certificate infrastructure is proposed now.

## Support access and isolation

The Super Admin console first selects an organization, then a store. Normal platform list/detail actions can read approved metadata. Entering a store workspace requires a short-lived support grant bound to that exact store. Read-only is the default at server authorization, not a disabled button. Explicit write access is operation-scoped, time-limited, separately approved where sensitive, and logged with actor, target, reason, request ID, before/after identifiers and outcome. Payment, inventory, accounting, deletion and export need their own high-risk scopes. Support reads and writes use the selected store as `req.tenantId` and still pass object-level tenant filters. The current super-admin bypass in `tenantIsolation` must not be carried into store data routes.

REST URLs and bodies may name a store, but the server derives the effective store from the verified session/grant and checks consistency. Socket handshake and every room join check live membership/grant and status; room names include the Store ID, never only the organization. Revoke sockets on suspension, switch, permission change or support-grant expiry. RTK cache, IndexedDB snapshots, drafts, carts, outbox, revision cursors and service-worker-sensitive state must key by identity + active Store ID + permission/session epoch. Cancel in-flight requests on switch, reset in-memory API state, verify epoch before hydration/replay, and never replay offline writes for a different active store. Public storefront cache keys include resolved Store ID/slug and public policy version. No store data is shared merely because stores belong to one organization.

## Acceptance and review questions

Required proof in later implementation phases: same owner switches A↔B with one login and no data flash; two public slugs show independent branding, catalog, pricing, offers, inventory, checkout and payment settings; POS stays usable when only storefront is disabled; store and organization suspension precedence holds; renewal never unsuspends; concurrent approvals cannot exceed quota or duplicate a store; support is read-only unless explicitly granted; cross-store REST/socket/cache/offline/outbox access is denied; existing URLs, IDs and financial reports remain correct. See [roadmap](15-PRIORITIZED-IMPLEMENTATION-ROADMAP.md) for phase gates.

Before implementation, confirm two product rules: (1) whether store subscriptions are billed independently or an organization subscription can cover several stores, and (2) whether a customer uses one cross-store login with isolated profiles or separate store credentials. Both can be decided without changing the sibling-store architecture.
