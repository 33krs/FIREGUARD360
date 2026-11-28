# Invitation limit: cap how many invitations an organization can queue

Branch: `feat/invitation-limit` from `main` (`dffdd3b`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration`

## Specs

- S1: An organization can queue at most 50 invitations in any rolling 24 hours, shared by all its administrators.
- S2: Over the limit the route answers 429 `Invitation limit reached` and writes nothing.
- S3: Only queued invitations count (`invitation.issued` audit events of that organization); 400 and 409 use no allowance, and a conflict is still answered 409 when the limit is reached.
- S4: Simultaneous requests cannot exceed the limit. Other organizations keep their own allowance.
- S5: No migration. The number is fixed in code.
- S6: Out of scope: a per-address request throttle and the plain 500 answered under heavy load.
- Assumption: 50 per day is enough for onboarding; the user accepted it with the design.

## Tasks

- T1 [S1-S5] inline — complete — limit inside the queueing transaction; high-risk item 2

## Log

- L1: User: "diseñalo" (design the invitation limit), then "si" (implement it with 50 per day, on a new branch, without publishing).
- Accepted tradeoff: a stolen administrator session can use up the allowance and block legitimate invitations for up to 24 hours.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- T1 evidence: the unit test and the probe failed first (five simultaneous requests answered 202), then passed.
- Independent verification: no blockers; S1-S6 and the previous route behavior met. Its tighter window, shared-allowance and missing-lock cases were added to the probe.
- Verification finding fixed: with a server default of repeatable read, simultaneous administrators exceeded the limit. The queueing transaction now sets read committed; the probe failed first (five 202), then passed.
- Left for the user to decide: no `Retry-After` on the 429. Also seen, from before this change and only with a non-default isolation level: simultaneous requests of one session answer 403, because validating a session updates its row.
- Native review of `d5bfb95` (high, item 2; risk, resilience and reliability lenses; granted by the user): approved and acknowledged. Non-blocking: the probe clears its `PGOPTIONS` override outside a `finally` (reliability). A question about an index for the count is already answered: `AuditEvent_organizationId_createdAt_idx` exists and the verification saw the count use it.
- L2: User: "si" (2026-11-28: push and open the pull request). That pull request holds `d5bfb95`, `f6e74cb` and this record.
