# Member removal: see members and remove one

Branch: `feat/member-removal` from `main` (`a7cf0f8`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration`

## Specs

- S1: `GET /api/v1/organizations/:organizationId/members` lists that organization's members: `id`, `email`, `role`.
- S2: `DELETE /api/v1/organizations/:organizationId/members/:memberId` removes one and answers 200 `{"removed":true}`. The membership is deleted, not the account; the person loses access to that organization on their next request.
- S3: 404 when it is not a member of that organization; 409 `You cannot remove yourself` for one's own membership; 403 when the caller is no longer an administrator. Refusals change nothing.
- S4: Both need `users:manage`; removing also needs the trusted origin. Both exist with login enabled, without `INVITATION_OUTBOX_ENCRYPTION_KEY`.
- S5: In one transaction: delete the membership, revoke the pending invitations of this organization that the person issued or that are addressed to their email (each with `invitation.revoked`), and record `member.removed`.
- S6: An organization never loses its last administrator, including two administrators removing each other at once.
- S7: Issuing an invitation checks again, under the organization lock, that the inviter is still an administrator: 403 otherwise.
- S8: Accepting an invitation while its sender is removed does not deadlock: whichever happens first wins.
- S9: Out of scope: changing roles, pagination. No migration.
- S10: Removing someone takes the same number of statements however many invitations it revokes. Stored results and audit events are those of S5.

## Tasks

- T1 [S1-S8] inline — complete — member routes and the inviter check; high-risk items 1 and 2
- T2 [S10] inline — complete — revoke in bulk; high-risk item 1

## Log

- L1: User: "si, diseñalo" (design removing members), then "si" (implement it on a new branch, without publishing).
- Who issued an invitation is read from its `invitation.issued` audit event, which is written with it: invitations have no column for it.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- T1 evidence: the probe against the real application failed first (the members list answered 404), then passed. One probe case had to slow only issuing: slowing every audit insert pushed the removal past the 5 s transaction limit.
- Independent verification: no blockers; S1-S9 met, including administrators removing each other, deadlocks, which invitations are revoked and other organizations. Its cases for a demotion while waiting, removal winning over both ways of accepting, and a late invite under repeatable read were added to the probe.
- Limit: a revocation already past the guard still completes after its sender is removed; only issuing and removing check again.
- Limit: removal runs two statements per revoked invitation within the 5 s transaction limit. With 50 pending it took 113 ms locally and 2.7 s with 20 ms of added latency; with 50 ms added it answers 500 and changes nothing. Revoking in bulk would remove this.
- From before this change: with a server default stricter than read committed, an acceptance that loses to a removal answers 500.
- Native review of `2341afb` (high, item 1; risk, resilience and reliability lenses; granted by the user): approved and acknowledged. Non-blocking: all three lenses flag the removal's per-invitation statements, since the person being removed controls how many invitations are pending (at most the 50 daily) and under high latency could not be removed; revoking in bulk is the suggested fix. Also: the probe's race cases rely on fixed waits; the unit test does not cover the 403 mapping, only the probe does. The note that the list could show a missing email does not apply today: nothing deletes or renames accounts.
- L2: User: "si, arreglalo" (revoke in bulk before publishing, after the review finding that the person being removed controls how many invitations are pending).
- T2 evidence: the new probe case failed first (500, the transaction expired with 6 invitations and slow statements), then passed.
- Independent verification of T2: no blockers; stored rows and audit events match the previous code, injected failures roll back, and with 51 pending and 200 ms of added latency per write the removal takes 3.7 s (the previous code failed from 50 ms). Its note that looping only one of the two statements still passed was fixed with 8 invitations.
- Native review of `e7b0ae6` (high, item 1; risk, resilience and reliability lenses; granted by the user): approved and acknowledged. Non-blocking: the bulk update's row count is not compared with the number of invitations, so a future caller passing an id it did not lock would write an audit event for an unchanged row; both callers lock them first (all three lenses). The test's slow triggers are created outside its cleanup block. A note that the test's timing margin could hide a regression does not hold: `pg_sleep` is a lower bound, and looping either statement costs at least 6 s against the 5 s limit.
- L3: User: "si" (2026-11-28: push and open one pull request, accepting that it exceeds about 400 changed lines). That pull request holds `2341afb`, `87a39a4`, `e7b0ae6`, `23dc108` and this record.
