# Security audit

Audit date: 2 December 2026. Repository commit: `f66f7d557c0484f1764a315c2e9da4eac1984bc6`. This is a source audit of the clean working tree, with no production access. Source evidence is distinguished from measured behavior. The [finding register](13-PREVIOUS-FINDINGS-VERIFICATION.md) defines the full finding fields for IDs cited in these reports.

SK-01 (public internal pricing) and SK-02 (shared socket order details) are the principal disclosure findings. SK-04 covers revocation of already-connected sockets; SK-12 covers local secret-file packaging. Authentication validates token version and current role on HTTP requests (`server/src/middleware/auth.js:22-44`); protected tenant routes use Store checks (`tenantIsolation.js:18-30`), and sensitive reports require explicit permission (`reports.routes.js:15`). `app.js:25-61` enables Helmet, CORS allowlisting, body limits and NoSQL sanitizer. These controls do not eliminate endpoint-specific IDOR or mass-assignment risk.

## Permission matrix (server policy)

| Surface | Anonymous/customer | Staff/packer/delivery | Owner | Super admin | Source |
|---|---|---|---|---|---|
| Public storefront catalog | Public | Public | Public | Public | `storefront.routes.js:61-65` |
| Customer profile/orders | Customer within store or order-access token where specified | Denied | Denied | Denied | `storefront.routes.js:102-146` |
| POS | Denied | Role plus `POS_ACCESS` | Role plus `POS_ACCESS` | Denied by role gate | `pos.routes.js:14-18` |
| Packing work | Denied | Role plus packing permission | Role plus packing permission | Denied | `packing.routes.js:28-40` |
| Packing admin | Denied | Any listed worker role with `PACKING_VERIFY` or `PACKING_REPORTS` | Same permission checks | Denied by role gate | `packing.routes.js:31-32,61-73` |
| Reports/backup | Denied | Sensitive permission dependent | Sensitive permission dependent | Tenant context dependent | `reports.routes.js:15`, `backup.routes.js:12` |
| Platform plans/stores | Denied | Denied | Denied | Super admin | `plan.routes.js:18`, `store.routes.js:27-29` |

Permissions are also configurable per user, so role names alone are insufficient. Missing proof: a complete endpoint-by-role denial matrix, cross-tenant object IDs, live socket role changes, public response recursive field assertions, upload/path abuse, CSRF/session flows and dependency/container scans. Existing `server/test/api.security.test.js` contains extensive cases but could not run here. Never place secret values or customer records in test reports.

## Organization, store and support boundary

The proposed one-login/many-store model requires a verified active-store membership for every owner request. An organization grant alone must never authorize a sibling store's data. The current Super Admin branch in `tenantIsolation` returns early (`server/src/middleware/tenantIsolation.js:7`), and `logSupportAccess` records a visit without creating a scoped authorization grant (`server/src/controllers/superAdmin.controller.js:184-216`). The future support flow must select a specific Store, default to server-enforced read-only access, require explicit short-lived write scopes, and audit outcomes. Suspension, permission changes, store switching and support-grant expiry must revoke REST and socket access. Full policy precedence and test cases are in [17-MULTI-STORE-SAAS-ARCHITECTURE](17-MULTI-STORE-SAAS-ARCHITECTURE.md). These are architecture requirements, not claims that controls already exist.
