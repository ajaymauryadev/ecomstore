# Phase 03B local authenticated-read comparison

3 December 2026. Before source: checkpoint `19f33a3e5856effcf82f10e067aa7406d4716716`. After source: Phase 03B implementation `5ec2606369f0a2092820fc173ecf2e58c5408555`. Both used the same Node installation, server dependencies, local Windows host, disposable `mongodb-memory-server`, 5,000 products in each of two stores, 200 orders, the same authenticated owner/session fixture, and sequential warm HTTP requests. The benchmark ran before → after → after → before to expose run-order variation. No production data or deployment was used. Each run measured 10 requests at concurrency 1 and 40 at concurrency 4 for each route; raw latency samples and calculated p50/p95/p99 are in the four JSON files here.

| Route | Concurrency | Before p95 ms (runs 1/2) | After p95 ms (runs 1/2) |
| --- | ---: | ---: | ---: |
| `/inventory/list?limit=5` | 1 | 26.99 / 9.65 | 31.94 / 10.89 |
| `/inventory/list?limit=5` | 4 | 63.77 / 17.77 | 90.47 / 20.94 |
| `/inventory/list?limit=5&stockStatus=low_stock` | 1 | 66.56 / 16.71 | 73.12 / 18.68 |
| `/inventory/list?limit=5&stockStatus=low_stock` | 4 | 78.15 / 23.70 | 102.77 / 38.75 |
| `/dashboard` | 1 | 95.13 / 25.11 | 100.20 / 26.20 |
| `/dashboard` | 4 | 129.60 / 42.08 | 129.04 / 41.63 |

The live refresh-session validation adds one MongoDB read per authenticated request: inventory 4 → 5 and dashboard 9 → 10 query commands in this fixture. Response bytes, inventory totals (5,000 and 1,250), and sampled product names match before and after. The p95 cost is visible in some local runs. The large variation between first and second passes prevents a reliable percentage claim. This is a local security-cost measurement, not a hosted latency or capacity result; production-like load and device/network traces remain release gates.
