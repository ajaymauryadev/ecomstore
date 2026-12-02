# Frontend performance

Audit date: 2 December 2026. Repository commit: `f66f7d557c0484f1764a315c2e9da4eac1984bc6`. This is a source audit of the clean working tree, with no production access. Source evidence is distinguished from measured behavior. The [finding register](13-PREVIOUS-FINDINGS-VERIFICATION.md) defines the full finding fields for IDs cited in these reports.

Route-level `React.lazy` is already present (`client/src/App.jsx:20-76`). Recharts is isolated behind `ReportChart.jsx:1-4`. The service worker still downloads every emitted chunk on install (SK-06), so route splitting does not reduce first-install bytes. `useInfiniteProducts.js:20` builds a memoized selector for paged catalog results; `backgroundTasks.js:1-47` schedules reads serially and yields on hidden/slow connections (SK-17). This code does not prove excessive renders or useful prefetch gains.

The current bundle cannot be built because `vite` is absent. Prior `docs/performance/phase8/` and `phase9/` artifacts are historical, with different commits and conditions; they are not a current before/after comparison. Measure route transfer, LCP/INP/CLS, React commits and heap in cold/warm/mobile sessions before changing memoization, virtualization, debounce or prefetch policies. Test images/font and accessibility in the same browser matrix.
