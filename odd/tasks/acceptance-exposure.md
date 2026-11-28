# Acceptance exposure: let invited people accept over HTTP

Branch: `feat/acceptance-exposure` from `main` (`87151f3`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration`

## Specs

- S1: With login enabled, `POST /api/v1/invitations/accept-new` is public and `POST /api/v1/invitations/accept` needs a session. Without login neither exists.
- S2: `accept-new` takes only `token` and `password`; the email, organization and role come from the stored invitation. It creates no session.
- S3: `accept-new` allows 5 requests a minute per client address, behind trusted proxies included.
- S4: Both need the trusted origin and JSON. An existing account is only changed through `accept` with its own session.
- S5: Accepting does not need `INVITATION_OUTBOX_ENCRYPTION_KEY`.
- S6: No migration. The behavior of the controller and service, specified in `invitation-acceptance.md`, does not change; this replaces its S9, which kept the controller unregistered.
- S7: Out of scope: sending the email, listing or revoking invitations, a web page for the link.

## Tasks

- T1 [S1-S6] inline — complete — module, public marker and tests; high-risk item 2

## Log

- L1: User: "si, diseñalo" (design enabling acceptance). On the proposal the user asked "una ruta publica que crea cuentas e incluso administrador?" and "como funcionan las \"rutas publicas\"", chose "vamos con la A" and then "si" (implement it now, on a new branch, without publishing).
- Decision A: administrators can still be invited; revoking invitations must exist before mail delivery is connected.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- T1 evidence: the route sweep, the session probe and the new probe against the real application (404) failed first, then passed.
- Independent verification: no blockers; S1-S7 met, including concurrency on one token, expired and consumed tokens and malformed input. Its case for forged forwarded entries and path variants was added to the probe.
- Left for the user to decide: invalid JSON is answered with a fragment of the caller's own body (framework behavior). From before this change: 1500 simultaneous logins mostly answer 500.
- Native review of `95cd705` (high, item 2; risk, resilience and reliability lenses; granted by the user): approved and acknowledged. Non-blocking: until revocation exists, an intercepted administrator token grants administrator access for up to 24 hours, as accepted in decision A (risk); the probe does not check that the limit resets after a minute or that it leaves `accept` and login alone (reliability). The independent verification did observe the reset.
- L2: User: "si, hazlo" (2026-11-28: push and open the pull request). That pull request holds `95cd705`, `13abce2` and this record.
