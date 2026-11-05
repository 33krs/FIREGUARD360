# Phase 0 foundations

Branch: `chore/fase-0-foundations` | Delivery: `ask-on-risk` | Runner: pending pnpm setup | Forecast: over 400 authored lines

## Specs

- S1: "Configuración de `.nvmrc` en Node.js 24 LTS y gestor de paquetes `pnpm`."
- S2: "Construcción del `docker-compose.yml` local" con PostgreSQL 17, MinIO y Mailpit.
- S3: "Configuración de hooks locales con **Husky**, **lint-staged** y **commitlint**."
- S4: "Configuración del pipeline de GitHub Actions (`ci.yml`)" con instalación congelada, lint, tipos, límites arquitectónicos, pruebas y auditoría.
- S5: "Creación de `packages/shared`" con suites `U-01`, `U-02` y `U-03`.
- S6: "Inicialización de `apps/api` con NestJS, endpoint de salud `/api/v1/salud` y Prisma ORM con la migración base (`I-13`)."

## Tasks

- T1 [S1] inline — implemented; review and commit pending — RED: missing workspace files; GREEN: frozen offline installation with pnpm 10.34.9
- T2 [S2] inline — pending — commit: pending
- T3 [S3, S4] inline — pending — commit: pending
- T4 [S5] inline — pending — commit: pending
- T5 [S6] inline — pending — commit: pending

## Log

- L1: "listo, continuemos con el plan, quiero unos cimientos reforzados y seguros"
- Existing baseline: Node 24 selected; initial repository configuration reviewed and published. No application source or pnpm executable is present.
- Test runner and exact dependency versions require validation before implementation. No writer delegation reason is established.
- T1: Selected pnpm 10.34.9 and generated a dependency-free lockfile. Frozen offline installation succeeded with Node 24.21.0. Independent structural verification found no blockers. Native review and commit remain pending.
