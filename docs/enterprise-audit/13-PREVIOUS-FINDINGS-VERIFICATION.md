# Prior findings verified against current source

Audit date: 2 December 2026. Repository commit: `f66f7d557c0484f1764a315c2e9da4eac1984bc6`. This is a source audit of the clean working tree, with no production access. Source evidence is distinguished from measured behavior. The [finding register](13-PREVIOUS-FINDINGS-VERIFICATION.md) defines the full finding fields for IDs cited in these reports.

The prior reports were consulted after independent route, runtime, cache, model and deployment inspection. “Confirmed” means the source behavior exists; it does not assert a measured performance penalty or exploit. “Partially confirmed” means only part of the earlier claim is established.

| Previous # | Finding | Verdict | Current evidence |
|---|---|---|---|
| 1 | SK-01 | Confirmed | See finding below; source location and limitation recorded there. |
| 2 | SK-12 | Confirmed | See finding below; source location and limitation recorded there. |
| 3 | SK-02 | Confirmed | See finding below; source location and limitation recorded there. |
| 4 | SK-03 | Confirmed | See finding below; source location and limitation recorded there. |
| 5 | SK-03 | Confirmed | See finding below; source location and limitation recorded there. |
| 6 | SK-04 | Confirmed | See finding below; source location and limitation recorded there. |
| 7 | SK-05 | Confirmed | See finding below; source location and limitation recorded there. |
| 8 | SK-19 | Confirmed | See finding below; source location and limitation recorded there. |
| 9 | SK-18 | Partially confirmed | See finding below; source location and limitation recorded there. |
| 10 | SK-18 | Partially confirmed | See finding below; source location and limitation recorded there. |
| 11 | SK-06 | Confirmed | See finding below; source location and limitation recorded there. |
| 12 | SK-07 | Partially confirmed | See finding below; source location and limitation recorded there. |
| 13 | SK-17 | Partially confirmed | See finding below; source location and limitation recorded there. |
| 14 | SK-13 | Confirmed | See finding below; source location and limitation recorded there. |
| 15 | SK-14 | Confirmed | See finding below; source location and limitation recorded there. |
| 16 | SK-10 | Confirmed | See finding below; source location and limitation recorded there. |
| 17 | SK-11 | Requires runtime verification | See finding below; source location and limitation recorded there. |
| 18 | SK-03 | Confirmed | See finding below; source location and limitation recorded there. |
| 19 | SK-09 | Requires runtime verification | See finding below; source location and limitation recorded there. |
| 20 | SK-09 | Requires runtime verification | See finding below; source location and limitation recorded there. |
| 21 | SK-15 | Requires runtime verification | See finding below; source location and limitation recorded there. |
| 22 | SK-20 | Confirmed | See finding below; source location and limitation recorded there. |
| 23 | SK-16 | Confirmed | See finding below; source location and limitation recorded there. |

## Finding register

### SK-01 — Public catalog exposes internal product costs

- **Severity / confidence / prior-candidate status:** P1 / High / Confirmed.
- **File and line / function:** `server/src/controllers/storefront.controller.js:114-192,195-215; server/src/models/Product.js:30-32,78-83,140-145`.
- **Evidence and current behavior:** getStorefrontProducts/getStorefrontProduct return Product documents with only tenantId excluded; variants retain purchasePrice and wholesalePrice and the margin virtual can be serialized. Routes are public at server/src/routes/storefront.routes.js:63-64.
- **Impact:** A visitor can read internal unit costs and wholesale pricing, affecting supplier negotiations and margins.
- **Recommended solution:** Use a single explicit public product DTO/projection for list, detail, related products and cart lookup; assert forbidden keys recursively.
- **Alternative:** Schema-level select:false plus explicit privileged selects; this has broader compatibility risk.
- **Regression risk:** Medium: POS and owner catalog require the fields.
- **Required tests:** Public list/detail/cart response tests and owner edit/POS regressions.
- **Implementation complexity:** Medium. **Dependencies:** Public DTO and caller inventory. **Runtime verification required:** No.
### SK-02 — Customer details enter a common tenant socket room

- **Severity / confidence / prior-candidate status:** P1 / High / Confirmed.
- **File and line / function:** `server/src/controllers/storefront.controller.js:552-560; server/src/config/socket.js:46-50,79-80`.
- **Evidence and current behavior:** createOrder emits order:new with customerName, amount and paymentMethod via safeEmitTenant; every authenticated tenant role joins tenant:<id>.
- **Impact:** A staff user without order access can receive customer and payment metadata.
- **Recommended solution:** Emit a minimal opaque change signal to permission-scoped rooms; fetch details through authorized endpoints.
- **Alternative:** Per-user notifications; more fan-out work.
- **Regression risk:** Medium: live order workflows depend on event shape.
- **Required tests:** Socket test with restricted staff, owner and customer; verify no customer fields cross roles.
- **Implementation complexity:** Medium. **Dependencies:** Permission mapping and client event listeners. **Runtime verification required:** No.
### SK-03 — Replica-local state prevents safe horizontal scaling

- **Severity / confidence / prior-candidate status:** P1 / High / Confirmed.
- **File and line / function:** `server/src/config/socket.js:8-24,79-96; server/src/middleware/rateLimiter.js:1-65; server/server.js:25; server/src/services/uploadCleanup.service.js:118-123`.
- **Evidence and current behavior:** Socket.IO uses its default in-process adapter; rate limits use default store; each server starts the upload cleanup interval.
- **Impact:** With two replicas, events can miss clients, budgets multiply, and cleanup runs twice.
- **Recommended solution:** Keep one replica until cross-instance pub/sub, a shared limiter, and coordinated cleanup are designed and tested.
- **Alternative:** One dedicated worker and sticky sessions for a limited interim design.
- **Regression risk:** High: changes availability and infrastructure.
- **Required tests:** Two-replica event, limiter and cleanup fault tests.
- **Implementation complexity:** High. **Dependencies:** Staging and shared infrastructure. **Runtime verification required:** Yes.
### SK-04 — Connected sockets are not revalidated after permission changes

- **Severity / confidence / prior-candidate status:** P1 / High / Confirmed.
- **File and line / function:** `server/src/config/socket.js:26-69; server/src/controllers/user.controller.js:82`.
- **Evidence and current behavior:** Socket authentication checks tokenVersion and role only at connection. An update notification is sent, but no server disconnect or periodic authorization check appears in connection handlers.
- **Impact:** A live socket can remain in old rooms until disconnect or token expiry; revocation latency is unbounded by this code.
- **Recommended solution:** Disconnect affected user sockets when role/session changes and re-authorize room membership on reconnect.
- **Alternative:** Short socket lifetime with forced reauthentication.
- **Regression risk:** Medium: reconnect behavior and offline sync.
- **Required tests:** Change role/password/revoke session while socket stays connected; assert room delivery stops.
- **Implementation complexity:** Medium. **Dependencies:** Session mutation inventory. **Runtime verification required:** Yes.
### SK-05 — Managed offers do not enter checkout pricing

- **Severity / confidence / prior-candidate status:** P2 / High / Confirmed.
- **File and line / function:** `server/src/controllers/offer.controller.js:16-92; server/src/services/checkout.service.js:46-60,184-284; client/src/pages/store-owner/offers/OffersPage.jsx:39-44`.
- **Evidence and current behavior:** Offer CRUD persists separate Offer documents; checkout computes wholesale, variant offerPrice and coupons, with no Offer query or offer ID.
- **Impact:** An owner can create an offer that has no effect on the billed price, risking misleading promotions.
- **Recommended solution:** Define intended offer semantics, then apply them in the authoritative quote and order transaction with conflict tests.
- **Alternative:** Label management as campaign metadata until pricing integration is approved.
- **Regression risk:** High: discounts, tax and reconciliation.
- **Required tests:** Quote/POS/checkout, overlap, expiry, rounding and refund tests.
- **Implementation complexity:** High. **Dependencies:** Business rule decision. **Runtime verification required:** No.
### SK-06 — Public shell precaches every emitted route chunk

- **Severity / confidence / prior-candidate status:** P2 / High / Confirmed.
- **File and line / function:** `client/offlineShellPlugin.js:11-15,39-64`.
- **Evidence and current behavior:** generateBundle puts every emitted asset in PRECACHE; install fetches all assets. Role-specific chunks are included.
- **Impact:** First install transfers admin/POS/reporting code even for storefront-only devices; exact transfer cost is unmeasured.
- **Recommended solution:** Measure install bytes and keep required offline role coverage while scoping or deferring optional chunks.
- **Alternative:** Retain all-chunk cache where full offline role access is contractual.
- **Regression risk:** High: removing a chunk can break offline views.
- **Required tests:** Cold/install/update/offline route matrix for every role.
- **Implementation complexity:** Medium. **Dependencies:** Offline requirements and matched browser trace. **Runtime verification required:** Yes.
### SK-07 — Unbounded RTK query retention is partially bounded by persistence

- **Severity / confidence / prior-candidate status:** P2 / High / Confirmed.
- **File and line / function:** `client/src/api/baseApi.js:181; client/src/offline/storage.js:71-72,97-129`.
- **Evidence and current behavior:** keepUnusedDataFor is Infinity in memory; saved snapshots are capped at 240 queries and 20 MiB, which does not cap live Redux memory.
- **Impact:** Long-lived tabs with many filter keys can accumulate responses and serialization work.
- **Recommended solution:** Profile heap and retained keys; set endpoint-specific retention only after offline revisit behavior is proven.
- **Alternative:** Explicit eviction of dormant keys at a safe threshold.
- **Regression risk:** Medium: saved offline views may regress.
- **Required tests:** Long-session heap, 240-filter, offline and account-switch tests.
- **Implementation complexity:** Medium. **Dependencies:** Representative browser fixture. **Runtime verification required:** Yes.
### SK-08 — Post-response revision publishing can lose changes

- **Severity / confidence / prior-candidate status:** P2 / High / Confirmed.
- **File and line / function:** `server/src/middleware/savedDataSync.js:32-72; server/src/utils/transaction.js:20-36`.
- **Evidence and current behavior:** Generic revisions are written after response finish; transactional paths can record revisions in-session, but this is not universal.
- **Impact:** A process death after commit/response can leave another client stale until a different change occurs.
- **Recommended solution:** Inventory mutations and move critical revision/outbox records into their transactions; preserve polling until proven complete.
- **Alternative:** Periodic full revalidation as a bounded fallback.
- **Regression risk:** High: multi-client freshness and transaction coupling.
- **Required tests:** Kill process at commit/finish boundary and reconcile reads.
- **Implementation complexity:** High. **Dependencies:** Mutation-by-mutation audit. **Runtime verification required:** Yes.
### SK-09 — Catalog search and price sort have potentially expensive query shapes

- **Severity / confidence / prior-candidate status:** P2 / High / Confirmed.
- **File and line / function:** `server/src/controllers/storefront.controller.js:127-129,169-190`.
- **Evidence and current behavior:** Unanchored case-insensitive regex spans five fields; price sorting computes a field, sorts and counts matches.
- **Impact:** Catalog latency may rise with tenant size; no current execution plan proves the magnitude.
- **Recommended solution:** Measure explain executionStats for search, price sort and deep page on representative isolated data before choosing indexes or search design.
- **Alternative:** Restrict search scope or introduce normalized prefix search after product requirements review.
- **Regression risk:** Medium: result order and matching behavior.
- **Required tests:** Search equivalence, pagination and explain before/after.
- **Implementation complexity:** Medium. **Dependencies:** Representative safe database. **Runtime verification required:** Yes.
### SK-10 — Platform revision is updated for tenant mutations

- **Severity / confidence / prior-candidate status:** P2 / High / Confirmed.
- **File and line / function:** `server/src/middleware/savedDataSync.js:50-56; server/src/services/syncRevision.service.js:3-8`.
- **Evidence and current behavior:** Generic non-personal changes increment tenant scope and the single platform document.
- **Impact:** The platform document may become a shared write hotspot at scale; throughput is not measured.
- **Recommended solution:** Benchmark write latency/contention and narrow platform invalidations to changes that affect platform views.
- **Alternative:** Keep current counter if throughput remains below contention threshold.
- **Regression risk:** Medium: super-admin freshness.
- **Required tests:** Cross-tenant concurrent write benchmark and revision correctness.
- **Implementation complexity:** Medium. **Dependencies:** Isolated replica set. **Runtime verification required:** Yes.
### SK-11 — Dashboard fan-out and report aggregates need measured plans

- **Severity / confidence / prior-candidate status:** P2 / High / Confirmed.
- **File and line / function:** `server/src/controllers/dashboard.controller.js:37-91,125-193; server/src/controllers/reports.controller.js:66-139,219-499`.
- **Evidence and current behavior:** Owner dashboard performs multiple aggregate/count/find operations; reports scan several collections.
- **Impact:** Possible connection-pool and CPU cost; hosted p95 is unknown.
- **Recommended solution:** Instrument stage timings and explain representative filters; then simplify the dominant stage without changing financial rules.
- **Alternative:** Short-lived non-authoritative read cache only for a measured repeat hotspot.
- **Regression risk:** High: totals and date boundaries.
- **Required tests:** Ledger-to-report reconciliation and matched p95.
- **Implementation complexity:** Medium. **Dependencies:** Representative anonymized fixture. **Runtime verification required:** Yes.
### SK-12 — Local populated environment files need archive controls

- **Severity / confidence / prior-candidate status:** P2 / High / Confirmed.
- **File and line / function:** `client/.env; server/.env; .gitignore`.
- **Evidence and current behavior:** Local populated env files exist and are ignored by Git; values were deliberately not read. The deliverable archive workflow was not verified.
- **Impact:** An unfiltered workspace archive could include credentials or business configuration.
- **Recommended solution:** Package only tracked/source allowlisted files and scan archive names and secrets before delivery; rotate if exposure is confirmed.
- **Alternative:** Build clean archive from a fresh checkout.
- **Regression risk:** Low: packaging only.
- **Required tests:** Archive listing and automated secret scan without publishing values.
- **Implementation complexity:** Low. **Dependencies:** Delivery pipeline access. **Runtime verification required:** Yes.
### SK-13 — Authentication and tenant checks each add database reads

- **Severity / confidence / prior-candidate status:** P2 / High / Confirmed.
- **File and line / function:** `server/src/middleware/auth.js:22-44; server/src/middleware/tenantIsolation.js:18-30; server/src/config/socket.js:26-39`.
- **Evidence and current behavior:** Protected tenant requests read User and Store; socket handshake reads User.
- **Impact:** Adds at least two database reads on common protected API paths; latency contribution is unknown.
- **Recommended solution:** Measure per-route query timings and pool wait, then consider short bounded authorization cache with revocation guarantee if warranted.
- **Alternative:** Keep reads for strongest immediate revocation.
- **Regression risk:** High: stale permissions and tenant boundaries.
- **Required tests:** Revocation, suspension, tenant switch and latency tests.
- **Implementation complexity:** Medium. **Dependencies:** Timing evidence and revocation contract. **Runtime verification required:** Yes.
### SK-14 — Mongo pool is fixed at ten connections

- **Severity / confidence / prior-candidate status:** P2 / High / Confirmed.
- **File and line / function:** `server/src/config/db.js:10-17`.
- **Evidence and current behavior:** maxPoolSize is hardcoded to 10.
- **Impact:** May queue concurrent dashboard and report queries under small CPU allocation; current pool wait not measured.
- **Recommended solution:** Observe pool wait and concurrency, then make pool size environment-configurable with validated limits if justified.
- **Alternative:** Retain 10 if measurements show no wait.
- **Regression risk:** Medium: DB connection pressure.
- **Required tests:** Load and pool metrics at candidate sizes.
- **Implementation complexity:** Low. **Dependencies:** Hosting allocation and load fixture. **Runtime verification required:** Yes.
### SK-15 — Several indexes may overlap

- **Severity / confidence / prior-candidate status:** P2 / Medium / Requires runtime verification.
- **File and line / function:** `server/src/models/Product.js:148-164; server/src/models/Notification.js:24-31; server/src/models/Order.js:217-234`.
- **Evidence and current behavior:** Prefix-similar indexes exist, including catalog recent/page and notification tenant scopes. Static shape alone cannot establish redundant indexes.
- **Impact:** Extra write/storage cost is plausible.
- **Recommended solution:** Collect $indexStats and explain for all supported query shapes before any index change.
- **Alternative:** Leave index set intact.
- **Regression risk:** High: removing an index may hurt a route.
- **Required tests:** Before/after executionStats and write workload.
- **Implementation complexity:** Medium. **Dependencies:** Representative safe database. **Runtime verification required:** Yes.
### SK-16 — No backend lint script or visible CI definition

- **Severity / confidence / prior-candidate status:** P2 / High / Confirmed.
- **File and line / function:** `server/package.json:6-20; client/package.json:6-16`.
- **Evidence and current behavior:** Client has a lint script; server package scripts have no lint. No CI workflow appears in the tracked project inventory.
- **Impact:** Server errors and security regressions rely on manual review and tests.
- **Recommended solution:** Add a narrow backend lint/CI gate after choosing compatible tooling and fixing existing findings.
- **Alternative:** Run existing tests/build in a manually enforced release checklist.
- **Regression risk:** Low: new rules can flag existing code.
- **Required tests:** Run lint on clean baseline and retain existing tests.
- **Implementation complexity:** Low. **Dependencies:** Lint baseline. **Runtime verification required:** No.
### SK-17 — Generic routes and warmup require request-budget measurement

- **Severity / confidence / prior-candidate status:** P2 / Medium / Confirmed.
- **File and line / function:** `client/src/app/backgroundTasks.js:1-47; client/src/app/storefrontWarmup.js:3-23; client/src/app/queryWarmup.js:8-24`.
- **Evidence and current behavior:** Background reads are scheduled serially, suppressed on slow/offline links and use cache checks; they still create requests when eligible.
- **Impact:** Potential duplicate traffic under navigation remains unmeasured.
- **Recommended solution:** Capture initiator/request count per route, then retain only proven useful prefetches.
- **Alternative:** Keep existing guarded scheduling.
- **Regression risk:** Medium: navigation/offline UX.
- **Required tests:** Cold/warm request waterfall and same-key navigation.
- **Implementation complexity:** Low. **Dependencies:** Browser trace. **Runtime verification required:** Yes.
### SK-18 — Duplicated-looking role interfaces serve distinct workflows

- **Severity / confidence / prior-candidate status:** P2 / Medium / Partially confirmed.
- **File and line / function:** `client/src/pages/staff/StaffPackingPage.jsx; client/src/pages/store-owner/orders/PackingVerificationPage.jsx; client/src/pages/store-owner/audit/AuditLogsPage.jsx; client/src/pages/super-admin/AuditLogsPage.jsx`.
- **Evidence and current behavior:** Both pairs exist, but role and permission boundaries differ; no proof of identical implementation or safe deletion was found.
- **Impact:** Maintenance duplication is possible, but deletion could remove role-specific behavior.
- **Recommended solution:** Compare component behavior/callers before extracting shared presentational pieces.
- **Alternative:** Keep separate role screens.
- **Regression risk:** Medium: role regressions.
- **Required tests:** Staff/owner/super-admin matrix cases.
- **Implementation complexity:** Low. **Dependencies:** Detailed diff and UI review. **Runtime verification required:** Yes.
### SK-19 — Large storefront controller mixes many domains

- **Severity / confidence / prior-candidate status:** P2 / High / Confirmed.
- **File and line / function:** `server/src/controllers/storefront.controller.js:114-1090`.
- **Evidence and current behavior:** The module contains catalog, customer auth, checkout, payment proof, order management and fulfillment handlers.
- **Impact:** Raises review and regression cost; no measured runtime penalty follows from file length.
- **Recommended solution:** Split by stable domain only during behavior changes, preserving route contracts.
- **Alternative:** Keep module with focused tests.
- **Regression risk:** High: import and authorization mistakes.
- **Required tests:** All storefront API and role tests.
- **Implementation complexity:** Medium. **Dependencies:** Coverage of exported handlers. **Runtime verification required:** No.
### SK-20 — Generated and historical artifacts complicate delivery

- **Severity / confidence / prior-candidate status:** P3 / High / Confirmed.
- **File and line / function:** `client/dist; client/.cache; .cache; tmp; output; uploads`.
- **Evidence and current behavior:** Ignored build, cache, logs, images and uploads exist outside tracked source. They were excluded from source analysis.
- **Impact:** A workspace-based archive can be large or include sensitive files.
- **Recommended solution:** Use a source allowlist and verify the archive manifest; preserve local artifacts.
- **Alternative:** Clean build checkout for packaging.
- **Regression risk:** Low: packaging allowlist can omit required assets.
- **Required tests:** Run archive manifest and clean-install smoke check.
- **Implementation complexity:** Low. **Dependencies:** Archive packaging process. **Runtime verification required:** No.
