# Phase 0 foundations

Branch: `chore/quality-ci` | Delivery: `ask-on-risk` | Runner: pnpm | Forecast: over 400 authored lines

## Specs

- S1: "Configuración de `.nvmrc` en Node.js 24 LTS y gestor de paquetes `pnpm`."
- S2: "Construcción del `docker-compose.yml` local" con PostgreSQL 17, MinIO y Mailpit.
- S3: "Configuración de hooks locales con **Husky**, **lint-staged** y **commitlint**."
- S4: "Configuración del pipeline de GitHub Actions (`ci.yml`)" con instalación congelada, lint, tipos, límites arquitectónicos, pruebas y auditoría.
- S5: "Creación de `packages/shared`" con suites `U-01`, `U-02` y `U-03`.
- S6: "Inicialización de `apps/api` con NestJS, endpoint de salud `/api/v1/salud` y Prisma ORM con la migración base (`I-13`)."

## Tasks

- T1 [S1] inline — complete — commit: `86f9d01` — RED: missing workspace files; GREEN: frozen offline installation with pnpm 10.34.9
- T2 [S2] inline — complete — commit: `a66d71f`; native review approved and acknowledged
- T3 [S3, S4] inline — in progress: initial CI published; behavioral architecture tests and remote CI proof pending — commit: `2e65c59`
- T4 [S5] inline — pending — commit: pending
- T5 [S6] inline — pending — commit: pending

## Log

- L1: "listo, continuemos con el plan, quiero unos cimientos reforzados y seguros"
- Existing baseline: Node 24 selected; initial repository configuration reviewed and published. No application source or pnpm executable is present.
- Test runner and exact dependency versions require validation before implementation. No writer delegation reason is established.
- T1: Selected pnpm 10.34.9 and generated a dependency-free lockfile. Frozen offline installation succeeded with Node 24.21.0. Independent structural verification found no blockers. Native risk and reliability review approved and acknowledged; commit `86f9d01`.
- T2: Compose configuration parses with test-only environment values and credentials remain required. Anonymous Docker Hub pull failed for the MinIO image; runtime startup and image verification remain pending. No real credentials were created.
- T2 follow-up: PostgreSQL and Mailpit images downloaded anonymously. Anonymous pull of the official MinIO image from quay.io returned HTTP 401; upstream MinIO community server is archived. Product decision pending on a maintained S3-compatible replacement.
- T2 decision: User authorized Silo as the local S3-compatible replacement. All three images downloaded; a test deployment using alternate loopback ports passed PostgreSQL SQL, Silo health and Mailpit API checks. Host port 5432 was already occupied. Test containers were removed; their two test volumes remain. Independent static verification found no blockers; native review pending.
- T3: Resumed from merged `main` on `chore/quality-ci`; implementation route remains inline. Install only from the previously authorized public npm registry.
- T3: Installed pinned Husky, lint-staged, commitlint and Prettier. Frozen offline install passed; the actual Husky commit-message dispatcher accepted a conventional message and rejected an invalid one. Independent verification identified a missing default Corepack cache; preparing that cache resolved the dispatcher failure. CI and native review remain pending.
- T3 continuation: Added initial CI, ESLint, TypeScript, dependency-cruiser and a configuration smoke test. Local lint, format, typecheck, architecture, test and frozen offline install passed. `pnpm audit` reports GHSA-g3hv-75wg-m249 (moderate) through eslint 10.14.0 -> minimatch 10.2.6; the patched major is outside ESLint's declared dependency range. CI and tool configuration are not yet reviewed or committed; integration tests do not exist yet. The setup-node action is not SHA-pinned yet.
- T3 risk remediation: Pinned setup-node to its v7.0.0 commit, extended TypeScript and architecture discovery to application/package paths, enabled TypeScript linting, and constrained minimatch overrides to affected parent packages. TypeScript 6.0.3 was selected to satisfy typescript-eslint's peer range. Audit and local checks passed; the override is a temporary compatibility risk and integration tests remain pending. Review, commit and remote CI proof remain pending.
- T3 review: Native risk, resilience and reliability review approved and acknowledged. A non-blocking advisory calls for behavioral tests proving that the architecture command accepts acyclic graphs and rejects cycles. Commit `2e65c59` was pushed to `origin/chore/quality-ci`; remote CI proof remains pending.
