# Code quality and cleanup

Audit date: 2 December 2026. Repository commit: `f66f7d557c0484f1764a315c2e9da4eac1984bc6`. This is a source audit of the clean working tree, with no production access. Source evidence is distinguished from measured behavior. The [finding register](13-PREVIOUS-FINDINGS-VERIFICATION.md) defines the full finding fields for IDs cited in these reports.

SK-19 confirms a high-responsibility storefront module; length alone does not establish a speed bottleneck. SK-18 records role-specific packing and audit pages as **manual verification**, not proven dead code. `App.jsx:20-76` references these screens through lazy loaders; role differences prevent a safe removal claim. SK-20 covers ignored generated and historical artifacts. The current investigation did not prove any production file, export, endpoint, CSS rule or dependency unused after checking route entry points, scripts, workers and tests.

The client has an ESLint script (`client/package.json:6-16`); the server has none (`server/package.json:6-20`, SK-16). Lint execution is **BLOCKED** by absent local dependencies. A full import graph, unused CSS analysis and dependency audit remain manual/runtime work; do not delete files based on text matches alone. Cleanup candidates: SK-19 **confirmed complexity**, SK-18 **requires manual verification**, SK-20 **confirmed packaging hygiene**.
