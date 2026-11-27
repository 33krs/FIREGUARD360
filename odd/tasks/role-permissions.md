# Role permissions per organization

Branch: `feat/role-permissions` from `main` (`6ce541e`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration`
Completes the pending permission enforcement of T1 in `odd/tasks/phase-1-identity.md`.

## Specs

- S1: The organization of a request comes from the URL: `/api/v1/organizations/:organizationId/...`.
- S2: "Guardia global de permisos que exige decorador explícito por endpoint (`I-02`, `U-07`)." Each route declares its permission with `@RequirePermission(...)`, read from the handler only; an undeclared route is denied.
- S3: No session: 403. Not a member of the organization, or invalid identifier: 404, so the organization is not revealed. Member without the permission: 403.
- S4: Fail closed: a missing organization in the URL or a database failure denies the request.
- S5: The role is read on every request, so a change applies immediately. Roles: Consulta reads; Operador records movements and inspections; EncargadoMaterial manages inventory and maintenance; Administrador also manages users and organization.
- S6: "I-02: Barrido reflexivo de rutas protegidas (ninguna ruta queda sin guardia de autenticación/rol)." The sweep fails on a public route outside an allowlist, or on an undeclared route not deliberately listed as closed (like login).
- S7: "U-07: Matriz RBAC completa (verificación estricta de permisos por rol)." Four roles against every permission, on PostgreSQL.
- S8: Out of scope: data isolation (Prisma extension and RLS), audit records and the first real organization route. The guard is exercised with isolated probe routes.
- Assumptions: a declared permission wins over a public or authenticated marker on the same handler. The sweep also fails a permission route outside `/api/v1/organizations/:organizationId`, an authenticated route with `:organizationId`, class-level markers and a permission declared twice.

## Tasks

- T1 [S1-S5, S7, S8] inline — complete (f1ffd28) — permission guard, unit and PostgreSQL matrix tests; high-risk items 2 and 3
- T2 [S6] inline — complete (fcd702e) — route sweep test

## Log

- L1: User: "si, hazlo" (start the role permission design); user: "si" (organization identifier in the URL); user: "si" (implement the proposed first delivery: permission guard first, tenant isolation later).
- Engram mirror pending: memory writes are blocked by the auto mode check.
- T1 evidence: unit test failed first (`RequirePermission` missing), then passed. The PostgreSQL probe covers the 4x7 matrix and fails when `Consulta` gains `users:manage`. For routes without a permission the guard behaves as on `main` (72 cases). Full suite 56 passed, 1 skipped; typecheck, architecture, lint on changed files and isolated PostgreSQL integration passed.
- Independent verification: no blockers; its own differential run found no difference with `main`. Fixed from its findings: uppercase identifiers are lowercased before the lookup (test failed first), the probe covers a failing lookup, and the sweep (T2) no longer depends on exports or import names and rejects the cases listed in the assumptions.
- Known limits: a malformed percent escape in the identifier returns 400 from the router, without revealing anything; handlers receive the identifier as sent; the guard does not check the request origin, so mutating routes must.
- T1 native review (`f1ffd28`): `granted`; risk, resilience and reliability approved with no blocking findings, acknowledged. R3-001 (the uppercase case did not assert its outcome) fixed with T2; R3-002 (the log described the sweep before it was committed) resolved by T2; R4-001 left for later: the membership failure log has no error discriminator.
- T2 evidence: failed first (unexported controller), then passed. A temporary controller imported under an alias and not exported made the sweep fail with an unlisted public route.
- T2 assessment (`fcd702e`, base `f1ffd28`): medium, under the review budget, so not reviewed; it stays pending. Full suite 56 passed, 1 skipped and isolated PostgreSQL integration passed. Not published.
- User: "si, hazlo y permite la excepcion esta vez" — publish by feature-branch-chain and accept `size:exception` for slice 1 (458 changed lines). Draft tracker `feat/role-permissions-tracker` from `main` (do not merge until the chain is complete); slice 1 `feat/role-permissions-guard` holds `f1ffd28` (alone: 55 passed, 1 skipped, typecheck and isolated PostgreSQL integration passed); slice 2 `feat/role-permissions` holds `fcd702e`, `0e88c1d` and the commit adding this entry.
