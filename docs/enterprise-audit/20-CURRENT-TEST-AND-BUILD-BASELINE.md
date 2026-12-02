# Phase 0 isolated test and build baseline

**2 December 2026.** Main branch and source HEAD: `f66f7d557c0484f1764a315c2e9da4eac1984bc6`. Main had pre-existing untracked `docs/enterprise-audit/` only; it was preserved. Safe tags: `codex/checkpoint-v2-phase0-20261202` and `codex/checkpoint-v2-phase1-20261202`. Isolated worktree: `tmp/phase0-v2-checkout`, branch `codex/v2-security-phase1`. Existing lockfiles unchanged; `npm ci --no-audit --no-fund` installed pinned client/server dependencies. No local `.env` was copied into the checkout, no production DB/credentials used. Tests used synthetic fixtures and a disposable MongoDB replica set.

Runtime: Node `v24.14.1`, npm `11.11.0`; server declares Node `>=20.9.0`, client has no package-level `engines` declaration. Manifest lifecycle scripts were inspected before install. No dependency upgrade or lockfile rewrite occurred.

| Baseline gate, before source edits | Result |
|---|---|
| `client: npm test -- --reporter=dot` | PASS 44 files, 244 tests; about 45 s |
| `server: npm test -- --reporter=dot` | PASS 5 files, 203 tests, including 185 API security cases; 154.64 s |
| `client: npm run lint` | PASS, 0 errors, 3 existing React refresh warnings |
| `client: npm run build` | PASS, Vite 5.4.21, 2655 modules, 15.83 s build (18.7 s wall) |
| `client: npx playwright test --config playwright.storefront.config.js e2e-isolated/role-navigation.spec.js e2e-isolated/customer-storefront-design.spec.js e2e-isolated/realtime-work.spec.js` | PASS 11/11, about 2.4 min, disposable local fixture |

Initial build artifact inventory: 114 files/1,779,854 raw bytes; JS 101 files/1,613,495 bytes; CSS 8 files/143,504 bytes. Initial index JS about 206.88 kB, redux preload 45.10 kB, vendor 173.00 kB, icons 44.72 kB; `index.html` 2.31 kB. These are one build sample. Route navigation printed one local timing sample per route; no matched p50/p95 or speed improvement is claimed. Browser fixture teardown logged connection-reset diagnostics after passing assertions. Production hardware, network and multi-replica behavior remain unmeasured.

Lockfile SHA-256: client `77668CBFEB08EBD56DF611E11F3668CFFBD9939989A78094867B7544ED9298F2`; server `CAF4DC53A0F881D7CDB776EB4139020354B6ECE0F0141C74B8960F787587AF0A`.
