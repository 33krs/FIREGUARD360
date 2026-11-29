# Run organization data through one transaction (RLS, stage 1)

Branch: `feat/organization-transactions` from `main` (`d26e2b8`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration`

## Specs

- S1: Every API operation on an organization's data runs in a transaction that first sets `app.organization_id` for that transaction only.
- S2: Inside it, the Prisma extension filters `asset`, `invitation`, `user` and `auditEvent` to that organization, for reads and writes; relations and nested writes of those models stay unavailable.
- S3: Accepting an invitation finds the organization from the token hash and then does everything inside it.
- S4: No change of behaviour: statuses, bodies, rows, audit records, locks and concurrency as before. No migration and no new dependency.
- S5: Not in this stage: the restricted database user, the row-level security policies, the invitation sender and the operator commands.

## Tasks

- T1 [S1-S5] inline — complete (`8866e0f`) — `inOrganization` replaces `forOrganization`; guard, member, invitation and acceptance code use it; high-risk items 2 and 4

## Log

- L1: User: "si, diseñalo" (design row-level security with the scoped client's transactions), then "si, arrancamos" (implement stage 1 on a new branch, without publishing). The design: "una función que abre una transacción, fija la organización y entrega un cliente que además filtra"; stage 1 touches neither the database nor behaviour.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- Decisions: `forOrganization` removed (it ran outside any transaction, so stage 2 would leave it blind). Inside a transaction `account` and `invitationOutbox` are offered unfiltered but without relations; `Organization`, `Session` and `LoginAttempt` are not offered. The member check and the invitation's delivery row became separate statements in the same transaction. Raw lock queries keep filtering by hand.
- RED: `organization-context-probe.cjs` (a database user that only sees the declared organization) answered 404 on `GET /members` before the change.
- GREEN: API `tsc`, eslint, `test` 74 (73 pass, 1 skipped), `test:integration` 27/27.
- Verification (independent, Sonnet): no blockers; S1-S3 and S5 met, S4 met except under load. An earlier note here said the new transaction limits were what session checks already did; that understated it: 400 concurrent member listings with 10 ms of database latency gave about 300 errors per 1200 that the base did not.
- Fixed after verification: the guard and both listings wait up to 60 s, as plain queries did (RED: 403 with a locked table); `account` and `invitationOutbox` offer only the operations used; the invitation lock also filters by organization. Added the verifier's tests: a lookup policy that only lets the token query read without an organization, concurrent lookups, and no setting left on pooled connections.
- After the fixes: `test` 74 (73 pass, 1 skipped), `test:integration` 27/27, eslint, prettier, architecture. Same load, three runs: 0 errors in 3600 requests per route (base: 20 in one run); a burst takes about 1.8-2x as long (3.5 s to 6.3 s for members).
- Known limits: `account` reads are not filtered and include the password hash column; raw queries are not filtered; both are for stage 2. Mutations keep Prisma's 2 s and 5 s limits, as before.
- Review: native review `review-69874706093c5ac9` (risk, resilience, reliability) approved and acknowledged on `8866e0f`; no finding opened a correction. Left as later work: R3-001 and R4-001, the slower reads under bursts recorded above; R4-002, invitation, member and acceptance changes keep Prisma's 2 s start limit and may now miss it more often during a burst of reads (not measured); R3-002, no unit test for the lookup of an unknown token.
- Delivery: user approved ("si, hazlo") a push and one pull request with a size exception (about 1,100 changed lines, about half of them tests): splitting it would leave the API half moved.
