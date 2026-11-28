# Invitation revocation: see and revoke pending invitations

Branch: `feat/invitation-revocation` from `main` (`ce75fb9`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration`

## Specs

- S1: `GET /api/v1/organizations/:organizationId/invitations` lists that organization's pending invitations: `id`, `email`, `role`, `expiresAt`, never the token.
- S2: `DELETE /api/v1/organizations/:organizationId/invitations/:invitationId` revokes one and answers 200 `{"revoked":true}`. Its token stops working.
- S3: 409 `Invitation already accepted` when it was accepted. 404 when it does not exist, belongs to another organization, expired or was already revoked. Refusals change nothing.
- S4: Both need `users:manage`; revoking also needs the trusted origin. Both exist with login enabled, without `INVITATION_OUTBOX_ENCRYPTION_KEY`.
- S5: Revoking sets the expiry to now and records an `invitation.revoked` audit event in the same transaction. No migration.
- S6: The same email can be invited again at once; a revoked invitation still counts toward the daily limit and is never delivered.
- S7: When accepting and revoking happen together, only one succeeds.
- S8: Out of scope: removing members or changing roles, pagination (the daily limit keeps pending invitations at about 50).

## Tasks

- T1 [S1-S7] inline — complete — list and revoke routes; high-risk item 2

## Log

- L1: User: "si, diseñalo" (design seeing and revoking pending invitations), then "si" (implement it on a new branch, without publishing). Order agreed with decision A: revocation before mail delivery.
- Not covered, told to the user: an invitation accepted before it is revoked leaves a member that cannot yet be removed or demoted.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- T1 evidence: the probe against the real application failed first (the list answered 404), then passed.
- Independent verification: no blockers; S1-S8 met, including races against accepting, re-inviting and other revocations. Its cases for the rollback of change and audit together, an accepted invitation leaving the list, two simultaneous revocations and a repeatable read server default were added to the probe.
- Limit of S6, to fix before connecting a mail worker: delivery has no caller yet. An invitation revoked while it is being sent still goes out (its token is dead), and `deliverInvitation` called with a `now` taken before the revocation also sends it.
- Left for the user to decide: revoking writes database time while the list, the re-invite check and delivery compare with application time, which matters only if the two clocks drift. From before this change: with a server default stricter than read committed, an acceptance that loses to a revocation answers 500.
- Native review of `c4247bc` (high, item 2; risk, resilience and reliability lenses; granted by the user): approved and acknowledged. Non-blocking: with clock drift a revoked invitation can stay listed (risk, resilience, reliability); the probe's race cases rely on fixed waits and could fail intermittently on a slow machine (reliability). The risk note also says a revoked token could keep working under drift; acceptance compares with the database clock (`invitation-acceptance.ts:51-54`), so it does not.
- L2: User: "si" (2026-11-28: push and open one pull request, accepting that it exceeds about 400 changed lines). That pull request holds `c4247bc`, `02e1f03` and this record.
