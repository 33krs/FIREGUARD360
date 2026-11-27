# Audit events: an immutable record of changes to organization data

Branch: `feat/audit-events` from `main` (`98d9b0c`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration`
T4 of `odd/tasks/phase-1-identity.md`.

## Specs

- S1: "Registro inmutable de eventos de auditoría (`antes` y `después` en formato JSON)."
- S2: Each operation records one event, with these actors and `after` values:
  - `administrator.bootstrapped` (membership, the `User` table): no account, a server operator; account and role.
  - `invitation.issued` (invitation): the inviting account, a new required input; role and expiry.
  - `invitation.accepted` (invitation): the accepting account; consumption time, account and role. `before` shows it was not consumed.
- S3: The event is written in the same transaction as the change: if it cannot be written, the change does not happen.
- S4: The database rejects `UPDATE`, `DELETE` and `TRUNCATE` on the records. Limit: whoever owns the table can disable that.
- S5: Records hold identifiers, roles and times only: never emails, passwords or tokens.
- S6: Out of scope: logins and sessions, reading the records, retention, and writing audit events through the organization-scoped client (it has no transactions yet; required before the first route that changes data).

## Tasks

- T1 [S1, S3-S5] inline — complete (9eda4f7) — table, append-only trigger and typed `recordAudit`; high-risk items 1 and 2
- T2 [S2, S3, S5] inline — complete (3419095) — the three operations record their event; high-risk items 1 and 2

## Log

- L1: User: "si, arrancamos" (design the audit records); user: "si" (record explicitly in each operation, not with automatic triggers); user: "si" (implement the proposed scope on a new branch, without publishing).
- Decision: the table has no foreign keys, so it never blocks or cascades with other tables, and an account can still be deleted.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- T1 evidence: the PostgreSQL probe failed first (module missing), then passed: a recorded event keeps exactly its fields, a rolled-back change leaves none, and update, delete and truncate are rejected, also in replica mode. The migrated database matches the schema.
- Independent verification of `9eda4f7` and T2: no blockers; S1-S6 met. Its extra statement forms (upsert, `ON CONFLICT`, `MERGE`) were added to the probe.
- Known limits: the application connects as the table owner, so it could disable the trigger (a non-owner role belongs with row-level security); migrate before deploying, since new code on an old database fails closed; authorizing the inviter is the caller's job.
- Pre-existing, not fixed: `@prisma/adapter-pg` replaces the offset of `timestamptz` values with `+00:00`, so `SELECT clock_timestamp()` is shifted when the database time zone is not UTC. It affects invitation expiry and `consumedAt`, and therefore the accepted record. Login lockout compares database time with database time, so only its stored values are shifted.
- T1 native review (`9eda4f7`): `granted`; risk and reliability approved with no blocking findings, acknowledged. R3-001 and R3-002 (entity types and the other two events untested) are covered by the T2 probe.
- T2 evidence: the unit test and the probe failed first (no events), then passed: the three operations record exactly their event once, also under concurrent acceptance, and roll back whole when the event cannot be written.
- T2 native review (`3419095`): `granted`; risk, resilience and reliability approved with no blocking findings, acknowledged. Left for later: R3-001, the unit rejection of a missing inviter has no error matcher; R4-002, the probe creates its rejecting trigger before `try`. R3-002 (any non-empty inviter is recorded) and R4-001 (migrate before deploying) are the known limits above.
- Closing checks at `3419095`: typecheck, architecture, eslint on changed paths, format and integration passed; `corepack pnpm test` 57 passed, 1 skipped.
- Not published. Next step: the user decides about publishing; together the commits exceed the 400-line budget, and each task is under it.
- L2: User: "si" (publish as a tracker plus two chained pull requests).
- Delivery: feature-branch-chain from `feat/audit-events-tracker`. Slice 1 `feat/audit-events-schema`: `9eda4f7` (206 changed lines). Slice 2 `feat/audit-events`: `3419095`, `9fced12` and this record.
- Time zone follow-up, fixed on `fix/database-utc` (user: "si"): `createDatabaseClient` sets the session time zone to UTC. The probe first accepted an expired invitation with a UTC-12 database. Independent verification: one blocker, `PGOPTIONS` became ignored; fixed and rechecked. Limits: `options` in the database URL replace the setting; a connection pooler must accept startup options; rows written earlier by a non-UTC session stay shifted, and audit records cannot be corrected.
- Time zone fix `06a26c7`: typecheck, architecture, eslint on changed paths, format and integration passed; `corepack pnpm test` 57 passed, 1 skipped. Native review `granted`; risk, resilience and reliability approved with no blocking findings, acknowledged. Left for later: the probe resets the database zone only if it is not killed (R3-001, R4-002), the URL-options limit has no test (R3-002), and R4-001 is the pooler limit above.
