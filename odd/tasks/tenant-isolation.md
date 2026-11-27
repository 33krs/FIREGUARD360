# Tenant isolation: organization-scoped data access

Branch: `feat/tenant-isolation` from `main` (`aac1fa8`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration`
T3 of `odd/tasks/phase-1-identity.md`.

## Specs

- S1: "Filtro automático de aislamiento multi-inquilino mediante extensión de Prisma (`I-01`)."
- S2: "I-01: Aislamiento estricto multi-tenant (Tenant A recibe 404 al consultar IDs de Tenant B)."
- S3: `forOrganization(db, organizationId)` exposes only `asset`, `invitation` and `user`. Routes use the identifier verified by the permission guard.
- S4: Reads, updates and deletes are limited to the organization; creations are fixed to it; a row cannot be moved to another organization.
- S5: Relations (include, select, filters, nested writes, fluent access) and raw SQL are not available through it.
- S6: Fail closed: an operation, argument or field that is not allowed is rejected, and so is a missing or invalid identifier.
- S7: Tested against PostgreSQL with two organizations and isolated probe routes.
- S8: Out of scope: row-level security (a later delivery, required before a second client), invitation acceptance and mail delivery (they cross organizations by nature) and the first real organization route.
- Limit: this protects against badly written queries, not against code that uses the unrestricted client.

## Tasks

- T1 [S1, S3-S6] inline — complete (7dff68f, 79e7e6c) — organization-scoped client, unit and PostgreSQL tests; high-risk items 1 and 2
- T2 [S2, S3, S7] inline — complete (47f5bc6) — guard exposes the verified organization, HTTP isolation probe; high-risk items 2 and 3

## Log

- L1: User: "si, hazlo" (start the isolation design); user: "si" (only the Prisma filter now, row-level security as a later delivery). Taken as approval to implement on a branch, without publishing.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- T1 evidence: unit test failed first (module missing), then passed. Observed on the real client: fluent relation access reaches the extension as a relation `select`, and every delegate exposes `$parent` (the whole client), so only the operations are exposed. The PostgreSQL probe with two organizations fails when the added filter or that wrapper is removed. No transaction spans scoped operations yet.
- Independent verification of `7dff68f` and T2: one blocker. A pagination `cursor` was looked up without the organization filter, so counts and ordering revealed another organization's values. Fixed: the cursor is limited too (unit and PostgreSQL tests failed first).
- Known limits from verification: concurrent `upsert` on one key can fail with a unique violation, because the added filter stops Prisma using a native upsert; `create` types still require `organizationId` (pass the verified one); creating with a globally unique value of another organization fails and so reveals that it exists; a malformed identifier fails the whole batch of concurrent `findUnique` calls, so routes must validate identifiers.
- Recheck of the cursor fix: resolved. New advisory, not fixed: a cursor field given as an operator (for example `{ equals: "x" }`) makes Prisma panic, with or without the scope, and repeated panics stop the whole process from querying. It must be rejected before any route accepts a cursor from a client.
- T1 native review (`7dff68f`, `79e7e6c`): `granted`; risk, resilience and reliability approved with no blocking findings, acknowledged. R3-001 (rejection cases not exercised) added with T2. Left for later: R4-001, the scoped `upsert` needs a retry or a caller contract before a route relies on it; R3-002, the unit test compiles the whole API.
- T2 evidence: guard assertions failed first, then passed; the HTTP probe answers 404 for another organization's asset and fails when the route uses the unrestricted client.
- T2 native review (`47f5bc6`): `granted`; risk and reliability approved with no blocking findings, acknowledged. R3-002 (a malformed identifier answers 404) is already covered by `test/access-control.test.cjs`. Left for later: R3-001, the HTTP probe leaves an account and sessions in the disposable database.
- Closing checks at `47f5bc6`: typecheck, architecture, eslint on changed paths and integration passed; `corepack pnpm test` 57 passed, 1 skipped.
- Not published. Next step: the user decides about publishing; `7dff68f` and `79e7e6c` together exceed the 400-line budget.
- L2: User: "si" (publish as a tracker plus two chained pull requests, with a size exception for the first).
- Delivery: feature-branch-chain from `feat/tenant-isolation-tracker`. Slice 1 `feat/tenant-isolation-scope`: `7dff68f`, `79e7e6c` (752 changed lines, `size:exception`). Slice 2 `feat/tenant-isolation`: `47f5bc6`, `6cf90ec` and this record.
