# Phase 0 foundations

Branch: `feat/api-foundation` | Delivery: `ask-on-risk` | Runner: pnpm | Forecast: over 400 authored lines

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
- T3 [S3, S4] inline — complete — commits: `2e65c59`, `9908ad9`; PR #2 merged, GitHub Actions checks passed
- T4 [S5] inline — complete — commit: `7e299e2`; native review approved and acknowledged
- T5 [S6] inline — in progress — NestJS health endpoint independently verified; Prisma 7 baseline migration pending; commit: pending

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
- T3 closure: Added behavioral cycle-detection tests in `9908ad9`, pushed both commits, and opened PR #2. User confirmed merge; GitHub reports PR #2 merged into `main` and both quality checks succeeded. T3 is complete.
- T4: User authorized fetching `origin/main`; fetched merge commit `0bcae6b` and created `feat/shared-package` from it. CodeGraph sync via mise failed because mise attempted writes in a read-only location; bounded filesystem inspection supplied the needed requirements. Plan confirms U-01 RUT Module 11 validation/formatting, U-02 CLP output including negatives, and U-03 straight-line depreciation with residual value; its valuation formula is `max(residual, cost * (1 - elapsed / usefulLife))`.
- T4 design: Added a private source-first ESM workspace package with no new dependencies. Node 24.21 runs its TypeScript source directly; explicit `.ts` imports are enabled in the root typecheck. The RUT validator accepts only correctly grouped or ungrouped digits followed by a hyphen and valid check digit, normalizes `k` to `K`, and returns false for non-strings. CLP formatting accepts safe integers only. Depreciation validates whole-peso/month inputs and returns the plan's exact formula without rounding; the floor is the residual value.
- T4 RED/GREEN: The new tests first failed because `packages/shared/src/index.ts` did not exist (`ERR_MODULE_NOT_FOUND`). After implementation, focused U-01/U-02/U-03 tests passed. A fractional depreciation example exposed floating-point precision differences in an exact-equality assertion; the test now uses a small numeric tolerance and separately asserts the output is not rounded.
- T4 verification: On Node 24.21.0 / pnpm 10.34.9, the full suite passed (10 tests), typecheck passed, ESLint passed, Prettier passed, dependency-cruiser passed (535 modules / 944 dependencies), frozen offline workspace install passed, and a package self-reference import smoke test passed. The first sandboxed full-suite attempt was blocked when the architecture test spawned a subprocess; the same suite passed when rerun with the required local process permission. No new package dependencies were introduced.
- T4 delivery: Native risk, readability and reliability review approved without findings and was acknowledged; commit `7e299e2` was pushed to `origin/feat/shared-package`. PR creation remains pending user authorization.
- T5: PR #3 merged with successful CI. Fetched `origin/main` at `53205c8` with user authorization and created `feat/api-foundation`. User selected Prisma 7 because the plan requires `prisma migrate diff` and Prisma 8 is a release candidate without `$extends`. No T5 dependencies or source code have been installed or implemented yet.
- T5 health: Added NestJS 12.4.0 with exact dependency versions and a `GET /api/v1/salud` endpoint; default listening address is loopback. RED: the HTTP test failed because the API TypeScript configuration did not exist. GREEN: the test passed against a real ephemeral loopback server. The initial architecture check found third-party NestJS dependency cycles; a regression test reproduced the issue, and dependency-cruiser now stops traversing `node_modules` while retaining the local cycle check.
- T5 health verification: Focused health and architecture tests passed; full suite passed (11 tests), typecheck, lint, formatting, architecture, frozen offline install and npm audit passed. Independent verification of high-risk shared check and dependency changes is pending. Prisma 7 and I-13 remain unimplemented.
- T5 health independent verification: No blockers found for the health slice; HTTP GET, POST and unknown-route behavior checked. Baseline and candidate produced identical results for local acyclic and cyclic architecture probes. Independent focused and full suites passed; the parent repeated the health test successfully. Risk items 3 and 5: the shared architecture check and dependency configuration changed. Prisma 7 and I-13 remain pending.
