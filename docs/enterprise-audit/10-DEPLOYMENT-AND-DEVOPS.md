# Deployment and DevOps

Audit date: 2 December 2026. Repository commit: `f66f7d557c0484f1764a315c2e9da4eac1984bc6`. This is a source audit of the clean working tree, with no production access. Source evidence is distinguished from measured behavior. The [finding register](13-PREVIOUS-FINDINGS-VERIFICATION.md) defines the full finding fields for IDs cited in these reports.

`deploy/northflank/Dockerfile:1-29` uses multi-stage client build, `npm ci --omit=dev` for server, non-root `USER node`, and separate Caddy binary. `deploy/northflank/start.sh:9-30` checks configuration, starts both processes and exits the container if one stops. `deploy/northflank/Caddyfile:9-37` handles reverse proxy, compression, hashed asset caching and SPA fallback. Express exposes `/health` and `/ready` (`server/src/app.js:107-118`). These are source-visible strengths.

The live Northflank service, instance count, resources, regions, environment bindings, backups, restart history and rollback were not accessed. Container image size, build reproducibility and vulnerability status were not measured. SK-12 and SK-20 require source-only archive packaging; the local `.env` files are ignored but present. Confirm Northflank's actual ingress/proxy headers, health probes, secrets, backup restore and client/database regions read-only before delivery.
