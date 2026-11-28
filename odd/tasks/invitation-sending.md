# Invitation sending: queued invitations go out by email

Branch: `feat/invitation-sending` from `main` (`31aee1d`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration`

## Specs

- S1: With login enabled, `INVITATION_OUTBOX_ENCRYPTION_KEY` and `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, the API sends queued invitations by itself, from a loop inside the process.
- S2: Otherwise sending stays off and the API starts as before. A missing or invalid SMTP setting is named in a warning, never its value.
- S3: A plain-text email in Spanish to the invited address: organization, role, link `<APP_PUBLIC_URL>invitacion#token=…` and expiry.
- S4: What is due is decided by database time: a revoked, accepted or expired invitation is not sent, whatever the application clock says.
- S5: A send that was interrupted is retried after 5 minutes; a younger claim is left alone. The same link can then arrive again.
- S6: SMTP operations have time limits. A failed send is logged without addresses or tokens and retried with the existing growing delay.
- S7: The SMTP adapter keeps requiring TLS with a verified certificate, and authentication.
- S8: Out of scope: the page behind the link (next change). An invitation revoked while it is being sent still arrives, with a dead link. No migration.

Assumption: `SMTP_SECURE` is `true` (TLS from the start) or `false` (STARTTLS required).

## Tasks

- T1 [S1-S7] inline — complete — send queued invitations; high-risk items 2, 4 and 5

## Log

- L1: User: "si, diseñalo" (design sending the invitation email), "si" (the API serves the page that accepts it), then "si" (implement sending on a new branch, without publishing).
- Agreed delivery: two pull requests, sending first and the page second; SMTP should stay unconfigured until both are merged.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- S4 is compared inside the query: with a time read just before it, a revocation committed in between would still be sent.
- T1 evidence: the probe against the real application failed first (no warning without SMTP settings) and 10 unit tests failed first; both then passed.
- Independent verification: two blockers. Mail went out without logging in when the server did not offer AUTH (the adapter already did this, unused until now), and a sender or host that was not usable gave no warning, with the mail recorded as sent. Also found, introduced here: a new invitation's first attempt used the application clock, so a fast clock delayed it. All fixed, with tests that failed first.
- Recheck: authentication and clock met; a sender with an unmatched quote or parenthesis still passed. Second correction applied, with tests that failed first; 114,287 accepted variants are read by the mail library's parser as the same single address. Not rechecked by the verifier.
- Limits: no overall time limit per send, so a server that keeps trickling replies stalls the queue; the process has no shutdown hooks, so a restart during a send can repeat that email after 5 minutes; if recording a delivery keeps failing, it repeats every 5 minutes until expiry (S5 reworded from "At worst the same link arrives twice"); line breaks in an organization name add lines to the body; a wrong user or password is only found by the server.
- Native review of `464ae74` (high, item 2; risk, resilience and reliability lenses; granted by the user): approved and acknowledged. Non-blocking: no overall time limit per send, so a trickling server stalls the queue and, past 5 minutes, a second instance could send again; a restart does not wait for a send in progress, since the process has no shutdown hooks; a late success clears a newer claim and counts an extra attempt (recording success whatever the claim is intended, as the mail went out); the organization name goes into the email unbounded and with its line breaks, which matters once names can be set through the application.
- L2: User: "si" (2026-11-28: push and open one pull request, accepting that it exceeds about 400 changed lines). That pull request holds `464ae74`, `40357d6` and this record.
