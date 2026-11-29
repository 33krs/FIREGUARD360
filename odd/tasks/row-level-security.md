# Row-level security for organization data (RLS, stage 2)

Branch: `feat/row-level-security` from `main` (`cb97ea2`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration`

## Specs

- S1: A migration enables row-level security on `Organization`, `User`, `Asset`, `Invitation`, `AuditEvent` and `InvitationOutbox`. A row is visible and writable only when it belongs to the organization the transaction declared (`app.organization_id`, read with `NULLIF`). The table owner is not subject to it (no `FORCE`).
- S2: The migration creates the role `fireguard_app` (no login) when missing, with only the privileges the API uses, by table (`Asset` has no route yet and keeps full row access). Audit events may only be read and inserted. The ids of accounts and organizations cannot change.
- S3: The API connects with `APP_DATABASE_URL`, a user that belongs to `fireguard_app`. `DATABASE_URL` remains the owner for migrations and operator commands. Without `APP_DATABASE_URL` the database features are off, as they are today without `DATABASE_URL`.
- S4: An organization transaction is refused when its database user is a superuser, can bypass row-level security or owns the tables. (Changed from the design, which refused at startup: that would stop the API from starting while the database is down.)
- S5: Two owner functions are the only reads across organizations: `organization_of_invitation_token(hash)` returns the organization of an invitation, and `claim_due_invitation()` claims the next due delivery and returns its invitation, organization and claim time. The sender reads and records the rest inside that organization. Nothing a caller creates runs inside these functions.
- S6: All integration checks run the API, and every call into organization code, as a user restricted by these policies.
- S7: No other change of behaviour: statuses, bodies, rows, audit records and locks as before.
- S8: README documents the two connections, how to create the API user, and how to upgrade and go back.

## Tasks

- T1 [S1-S8] inline — done (`e8053c6`) — migration, entry function, connection, sender and acceptance, test harness and probes; high-risk items 1, 2, 3 and 5
- T2 [S7] inline — done — the result of a send waits for a busy database (review findings R3-001 and R4-001)

## Log

- L1: User: "si, diseñalo" (design stage 2 of row-level security), then "si" (implement it on a new branch, without publishing).
- Spike (disposable PostgreSQL 17.11): a non-superuser owner sees every row without `FORCE`; a user inside `fireguard_app` sees none without an organization and one organization's rows with it; a `SECURITY DEFINER` function owned by the owner reads across organizations; that user cannot disable row-level security.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- RED: with the harness creating the API user inside `fireguard_app`, integration failed with `role "fireguard_app" does not exist`; the warning for an owner-only connection failed in `api-health` before `app.ts` changed.
- Found while running: login locks the account row (`FOR UPDATE`), which needs an UPDATE privilege on some column. The API gets `UPDATE ("id")` on `Account` and `Organization`, never on credentials or names.
- Decision: `docker-compose.yml` runs only the services, not the API, so the API user is documented in the README, not in compose.
- GREEN: API `tsc`, eslint, prettier, architecture, `test` 74 (73 pass, 1 skipped), `test:integration` 27/27, including the schema comparison after the new migration and the upgrade from older databases.
- Verification (independent, 2026-11-29): two blockers. B1: the owner functions searched `pg_temp` first, so the API user could run its own code as the owner and turn row-level security off (S5). B2: the sender claim no longer forced read committed; with a repeatable read default, concurrent senders failed (S7). Also: `UPDATE ("id")` let a changed id cascade across organizations and orphan audit records; the tests missed 9 of 23 mutants; README gaps.
- Corrections: `pg_temp` last in the three search paths; triggers refuse an id change on `Account` and `Organization`; the claim and its read are one read committed transaction again (which also releases the claim when the read fails), and the result is recorded read committed; the verifier's two probes added, with the isolated-database guard; README says who can create the API user, and how to upgrade and go back.
- Known limits accepted: with the owner in `APP_DATABASE_URL`, organization routes answer 403 and the log only says the membership lookup failed; `Asset` and table-wide `UPDATE` grants are broader than today's routes use; two databases migrating at once on a new server could collide creating the role; a blank `APP_DATABASE_URL` is reported as a missing `DATABASE_URL`.
- RED then GREEN: the sender unit test failed before the change; integration failed at the row-level security probe (account id) and then at sender isolation. GREEN: API `tsc`, eslint, prettier, architecture, `test` 74 (73 pass, 1 skipped), `test:integration --browser` 31/31.
- Recheck, limited to the blockers and corrections: no blocker left; B1 and B2 closed, the id triggers hold, README accurate. Noted: the id triggers are not `ENABLE ALWAYS`, so a superuser in replica mode skips them. README now says how to recover when the migration fails for lack of `CREATEROLE` (reproduced on a clean server: `P3018`, then `P3009` until `migrate resolve --rolled-back`).
- Native review (granted; risk, resilience, reliability) over `cb97ea2..e8053c6`: assessed high, approved and acknowledged (`review-184153c5f693fe54`). Four non-blocking warnings, left as later work: R3-001 and R4-001, recording a send is now a transaction with Prisma's default limits, so a busy pool right after sending can leave it unrecorded and send the email again; R3-002, a claim whose read keeps failing stays first in line (the baseline rolled it back too); R4-002, an unrestricted `APP_DATABASE_URL` user is only visible as failed membership lookups.
- Native review (granted; readability) of the record commit `1b1497b`, assessed high by its file name: approved without findings (`review-d76d98661cb43401`).
- Engram mirror resynchronized on 2026-11-29: memory writes work again after allowing the Engram write tools.
- User: "si, continua" (2026-11-29), to the proposed fix: recording a send waits up to 60 s, as the reads do, with a test that fails first on a busy database.
- T2: RED, `test:integration` failed in invitation delivery with `P2028`. GREEN: `READ_LIMITS` is now `WAIT_LIMITS` and the record uses it; `tsc`, eslint, prettier, architecture, `test` 74 (73 pass, 1 skipped), `test:integration --browser` 31/31. Cases: a busy pool after a send, and a locked outbox after a failed one. Risk: none (the record waits as it did before; same statements and locks).
