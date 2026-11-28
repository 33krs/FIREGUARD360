# Create an organization and invite its administrator

Branch: `feat/organization-creation` from `main` (`9c26832`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration`

## Specs

- S1: `corepack pnpm --filter @fireguard/api create:organization` is a command for a server operator, run in an interactive terminal without arguments. No HTTP route is added.
- S2: It asks for an existing organization ID; left empty, it asks for the name and the administrator email and, all or nothing, creates the organization, queues an invitation with role `Administrador` (24 hours, single use) and records both in the audit without an actor. No account and no membership are created. It prints the organization ID.
- S3: With an existing organization ID it asks only for the email and invites again, only when the organization has no administrator and no pending invitation for one.
- S4: The name is 1 to 100 characters after trimming, without line breaks or control characters (the 100 is an assumption). Repeated names are allowed.
- S5: The email is accepted as any invited email is.
- S6: It needs `DATABASE_URL` and the same `INVITATION_OUTBOX_ENCRYPTION_KEY` as the API. The API sends the email, and the person accepts on the existing page, choosing their own password.
- S7: A failure says what is wrong and writes nothing. Neither the connection string, the key nor the token is ever printed.
- S8: `bootstrap:administrator`, invitations issued through the API and everything else behave as before. No migration and no new dependency.

## Tasks

- T1 [S1-S8] inline — complete — the command and what it writes; high-risk items 2 and 3; commit `742f9c9`

## Log

- L1: User: "si, diseñala" (design organization creation), then "si" (implement the design on a new branch, without publishing). The design: a command that creates the organization and invites its administrator, so the operator never knows a password; the smaller alternative (the operator types the password) was not chosen.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- Evidence: before the implementation the unit test failed on the missing module and the probe on the missing command.
- Verification (independent): S1-S8 met, no blockers. Invitations issued through the API, member removal and `bootstrap:administrator` behaved as on `9c26832`; concurrent operators leave one invitation; no secret was printed on any failure. Two suggested tests (Ctrl+D at each prompt, unusable database) were added.
- Final checks: integration 25/25, unit tests 71 with 1 skipped, typecheck, architecture, eslint on the changed paths and prettier clean.
- Known limits: a mistyped email or a key different from the API's cannot be corrected until the invitation expires (24 h), and a wrong key is only visible as an unsent email; after using `bootstrap:administrator` as the fallback, the pending invitation can still be accepted, giving a second administrator; the operator's invitation counts toward the daily limit of 50; pasted multi-line input and U+2028 truncate silently; names made of invisible or bidirectional characters are accepted; with `DATABASE_URL=postgresql://` the process takes about a minute to exit; the pending check uses the clock of the host, as issuing already does.
- Review (native, consent granted, lineage `review-49bdc6c2a325507a`; risk, resilience, reliability): approved and acknowledged; no blocking findings. Non-blocking, open: R1-001 a mistyped email leaves a live administrator invitation that the command cannot cancel, and whoever receives it can become the administrator; R3-001/R4-001 "Nothing was written" is also printed when the commit outcome is unknown, so a rerun can create a second organization; R4-002 the same message blames the database for any unexpected error; R3-002 pasted multi-line input is cut without being shown; R3-003 no test covers a pending non-administrator invitation or a consumed administrator invitation.
