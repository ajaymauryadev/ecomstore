# Business logic and data integrity

Audit date: 2 December 2026. Repository commit: `f66f7d557c0484f1764a315c2e9da4eac1984bc6`. This is a source audit of the clean working tree, with no production access. Source evidence is distinguished from measured behavior. The [finding register](13-PREVIOUS-FINDINGS-VERIFICATION.md) defines the full finding fields for IDs cited in these reports.

Checkout uses minor-unit arithmetic, validates live stock and coupons and claims coupon usage in a transaction (`server/src/services/checkout.service.js:46-60,71-138,184-284`). Order submission and mutation submission services use idempotency identifiers; stock service uses conditional writes. These are meaningful safeguards, but a code review cannot certify all financial and concurrency behavior.

SK-05 is a visible end-to-end gap: the owner manages Offer documents, but checkout only applies variant offerPrice and coupons. This is distinct from the storefront's `offer=true` filter, which checks variant offerPrice (`storefront.controller.js:152-160`). Before promoting offers, define stacking, effective dates, tax, refunds and POS parity and test the authoritative quote.

Reconcile POS/customer checkout, purchase and supplier payments, Udhar, returns/refunds, daily closing, stock ledger and reports against a disposable fixture. Required fault cases include duplicate submit, timeout after commit, concurrent last-unit sale, transaction abort, partial fulfillment, rounding, negative stock and restart. Current suite execution is blocked; no end-to-end correctness certification is claimed.
