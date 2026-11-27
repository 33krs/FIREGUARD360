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

- T1 [S1, S3-S6] inline — complete — organization-scoped client, unit and PostgreSQL tests; high-risk items 1 and 2
- T2 [S2, S3, S7] inline — pending — guard exposes the verified organization, HTTP isolation probe; high-risk items 2 and 3

## Log

- L1: User: "si, hazlo" (start the isolation design); user: "si" (only the Prisma filter now, row-level security as a later delivery). Taken as approval to implement on a branch, without publishing.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- T1 evidence: unit test failed first (module missing), then passed. Observed on the real client: fluent relation access reaches the extension as a relation `select`, and every delegate exposes `$parent` (the whole client), so only the operations are exposed. The PostgreSQL probe with two organizations fails when the added filter or that wrapper is removed. No transaction spans scoped operations yet.
- Independent verification of `7dff68f` and T2: one blocker. A pagination `cursor` was looked up without the organization filter, so counts and ordering revealed another organization's values. Fixed: the cursor is limited too (unit and PostgreSQL tests failed first).
- Known limits from verification: concurrent `upsert` on one key can fail with a unique violation, because the added filter stops Prisma using a native upsert; `create` types still require `organizationId` (pass the verified one); creating with a globally unique value of another organization fails and so reveals that it exists; a malformed identifier fails the whole batch of concurrent `findUnique` calls, so routes must validate identifiers.
