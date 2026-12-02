# Testing and quality assurance

Audit date: 2 December 2026. Repository commit: `f66f7d557c0484f1764a315c2e9da4eac1984bc6`. This is a source audit of the clean working tree, with no production access. Source evidence is distinguished from measured behavior. The [finding register](13-PREVIOUS-FINDINGS-VERIFICATION.md) defines the full finding fields for IDs cited in these reports.

The repository has Vitest client unit tests, server API/security tests and Playwright browser suites (`client/package.json:6-16`, `server/package.json:6-20`, `client/e2e-isolated/`, `server/test/`). Existing security tests include socket and stock/finance cases. The route-role matrix at repository root is a useful coverage registry. Backend lint and visible CI gates are absent (SK-16).

## Frontend tests

`npm test -- --reporter=dot` in `client/`: **BLOCKED**, exit 1, `vitest` not recognized. No tests were bypassed.

## Backend tests

`npm test -- --reporter=dot` in `server/`: **BLOCKED**, exit 1, `vitest` not recognized. No isolated Mongo fixture was started.

## Production frontend build

`npm run build` in `client/`: **BLOCKED**, exit 1, `vite` not recognized. The client and server manifests were inspected before these commands. No `npm ci` or new dependency installation was performed.

## Browser regression cases

**BLOCKED**: there is no current build, running disposable API, isolated Mongo fixture or authenticated test browser session. The full route-role matrix, offline/role denial, mobile and accessibility gates remain unexecuted. Prior `docs/performance/` logs cannot be marked as current PASS.

Quality gate for next phase: restore pinned dependencies in an isolated checkout, run both suites, lint, build and the full affected matrix; capture the exact commit and fixture. Add recursive public-response assertions and unauthorized socket tests for SK-01/SK-02.
