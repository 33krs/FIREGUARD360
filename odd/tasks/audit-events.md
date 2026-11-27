# Audit events: an immutable record of changes to organization data

Branch: `feat/audit-events` from `main` (`98d9b0c`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration`
T4 of `odd/tasks/phase-1-identity.md`.

## Specs

- S1: "Registro inmutable de eventos de auditoría (`antes` y `después` en formato JSON)."
- S2: Each operation records one event, with these actors and `after` values:
  - `administrator.bootstrapped` (membership): no account, a server operator; account and role.
  - `invitation.issued` (invitation): the inviting account, a new required input; role and expiry.
  - `invitation.accepted` (invitation): the accepting account; consumption time, account and role. `before` shows it was not consumed.
- S3: The event is written in the same transaction as the change: if it cannot be written, the change does not happen.
- S4: The database rejects `UPDATE`, `DELETE` and `TRUNCATE` on the records. Limit: whoever owns the table can disable that.
- S5: Records hold identifiers, roles and times only: never emails, passwords or tokens.
- S6: Out of scope: logins and sessions, reading the records, retention, and writing audit events through the organization-scoped client (it has no transactions yet; required before the first route that changes data).

## Tasks

- T1 [S1, S3-S5] inline — complete — table, append-only trigger and typed `recordAudit`; high-risk items 1 and 2
- T2 [S2, S3, S5] inline — pending — the three operations record their event; high-risk items 1 and 2

## Log

- L1: User: "si, arrancamos" (design the audit records); user: "si" (record explicitly in each operation, not with automatic triggers); user: "si" (implement the proposed scope on a new branch, without publishing).
- Decision: the table has no foreign keys, so it never blocks or cascades with other tables, and an account can still be deleted.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- T1 evidence: the PostgreSQL probe failed first (module missing), then passed: a recorded event keeps exactly its fields, a rolled-back change leaves none, and update, delete and truncate are rejected, also in replica mode. The migrated database matches the schema.
