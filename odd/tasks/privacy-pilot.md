# Privacy and pilot launch

Objective: erasure of personal data, access log, installable web, deployment with backups and the manual test protocol (week 14 of the plan).
Branch: `feat/person-erasure` from `main` (`3296505`); later tasks on branches from it. Delivery strategy: `ask-on-risk`.
Test runner: `corepack pnpm test` (unit), `corepack pnpm test:integration` (containers; `--browser` adds the Chromium probes).

## Specs

Quoted from `docs_plan/PLAN_DE_DESARROLLO.md` unless marked otherwise.

- S1. "Cumplimiento de anonimización: reemplazo de datos personales por `"Persona eliminada"` garantizando la integridad de la bitácora de movimientos (`I-16`). Incluye el nombre y el RUT del registro de personas."
- S2. Approved design (L2): "El nombre pasa a «Persona eliminada» y el RUT se borra; los movimientos quedan intactos." "Solo la hace un `Administrador`, y no se puede deshacer." "Se rechaza si la persona todavía tiene material a cargo o sigue vinculada a un miembro." "La auditoría registra quién lo hizo y cuándo, sin el nombre ni el RUT." Notes and reasons are free text and are not rewritten; the screens warn of it.
- S3. Approved design (L2), account erasure: "Hoy, al quitar a un miembro, su correo y su contraseña cifrada quedan guardados para siempre. Sería un comando de operador, solo para cuentas sin organización."
- S4. Approved design (L2), access log: "Ingresos, salidas y bloqueos, en una tabla aparte que se borra a los 12 meses." The plan: "Pendiente antes del piloto: registrar inicios y cierres de sesión y los bloqueos por intentos fallidos."
- S5. Approved design (L2): "Faltan el manifiesto y los íconos que necesita la prueba M-02. No incluye uso sin conexión."
- S6. Approved design (L2): "Docker Compose de producción, Caddy, respaldo diario cifrado fuera del servidor (base y fotos) y restauración probada." Backups are kept 30 days; erasures are repeated after a restore.
- S7. Approved design (L2): "Guía y planilla para M-01 a M-05. Las ejecutás vos, con teléfonos y bomberos reales."
- S8. Assumptions for S2, not asked: an erased person is inactive, stays in the registry and on past movements as "Persona eliminada", and cannot be changed again. Erasing twice changes nothing.
- S9. Assumptions for S3, not asked: the email is also taken out of the invitations, which stay as history, with the pending ones revoked; an email that was invited and never accepted is erased the same way; the failed logins counted for it are forgotten; the command keeps no record of the erasure itself in the database (revoking a pending invitation is audited as usual, without the email) and prints the account and invitation ids for the operator to keep outside it.
- S10. Assumptions for S4, not asked: no IP address, device or email is kept; no screen or route shows the log; a session that expires is not a logout and accepting an invitation with a password is not a login; the records of an erased account stay until their 12 months.

## Tasks

- T1 (S1, S2, S8). Erase a person's data: API, database and web. Route: inline. Status: done; `b6ba5f2` (API), `64a7532` (web), `9b96e14` (race probe), `b6d3773` (review fix). Risk: items 1 (irreversible erasure, migration) and 2 (new route).
- T2 (S3, S9). Operator command to erase an account. Route: inline. Status: done; `342809a`, `abfc64f` (verification fixes), `d50beb6`, `78c54ff` (review follow-up). Risk: items 1 (irreversible deletion), 2 (credentials and sessions) and 4 (overlaps logins and acceptances).
- T3 (S4, S10). Access log. Route: inline. Status: done; `5751e35`, `4862e59` (verification follow-up), and the review fix in L17. Risk: items 1 (migration) and 2 (login and logout).
- T4 (S5). Installable web. Status: done; `b8a71d0`.
- T5 (S6). Deployment and backups. Status: pending.
- T6 (S7). Manual test protocol. Status: pending.

## Log

- L1 (2026-12-25). Request: "vamos con el diseño de la semana 14".
- L2 (2026-12-25). Design proposed in Spanish (tasks T1-T6, rules and limits). User: "si, apruebo el diseño y arrancamos".
- L3 (2026-12-25). A web search reported Ley 21.719 postponed from 2026-12-01 to 2027-10-15; publication not confirmed. A lawyer should check the scope before the pilot.
- L4 (2026-12-25). T1 evidence. Seen failing before the code: the HTTP probe (404 for 403) and the three web tests; the browser check was written after the screen. 801 unit tests pass, 1 skipped. The suite was run on the probes of what changed, not whole.
- L5 (2026-12-25). Independent verification of T1: no blockers. Its race probe is added with a RUT of its own, as probes share the database.
- L6 (2026-12-25). Left from the verification. For T2: the audit of a person keeps the member id they were linked to, which leads through `member.removed` to the account and its email, until the account is erased. For T5: the only record of an erasure is in the database, so restoring an older backup loses the list to repeat; keep a copy outside it.
- L7 (2026-12-25). Native review of T1 (`review-8c63bccdbba4472e`, `3296505..1f4eb5b`; risk, resilience and reliability): granted, approved, acknowledged. One finding was a real failure, fixed in `b6d3773` with a test seen failing first: saving a person erased meanwhile said that the RUT was taken. The rollback limit after an erasure is noted in the README (`e2f82f4`). Left: no test of an erasure answered by something else than an erased person.
- L8 (2026-12-25). The whole suite on `e2f82f4`: 89 of 89 integration checks with the browser; 802 unit tests pass, 1 skipped.
- L9 (2026-12-25). T2 evidence, on `feat/account-erasure` from `e9e0705`. The probe was seen failing for the missing command. It covers the command through a terminal and the service against an acceptance and a login under way. 802 unit tests pass, 1 skipped; the erasure, revocation, member removal, login exposure, password acceptance and organization creation probes pass. The whole suite has not been run on this branch. For T5: after a restore, the account id kept outside is how the operator finds the email to erase again.
- L10 (2026-12-25). Independent verification of T2 (`e9e0705..2003f0e`): S3 and S9 met, S1, S2 and S8 not broken. One blocker: a login under way during an erasure answered a server error, because it created and locked its counter in two statements. Fixed in `abfc64f`, with two more of its findings: a deadlock with the administrator bootstrap, and nothing printed to find an invited-only email again. The verifier's two cases were seen failing again here before each fix and pass now; the recheck was run by the author.
- L11 (2026-12-25). Left from that verification, accepted: a first login in flight can leave the hash of the email counted, as any login after the erasure does; an invitation another organization sends during the erasure keeps the email, as one sent just after would; if the commit is not confirmed, the ids are not printed; a session read in flight could answer a server error once. For T5: an invited-only email is found again by the invitation ids.
- L12 (2026-12-25). The whole suite on `549d2cf`: 90 of 90 integration checks with the browser; 802 unit tests pass, 1 skipped. A first run stopped in the Web inventory browser probe, waiting for the message of a repeated category. The probe then passed alone and in the whole second run; the cause was not proven.
- L13 (2026-12-25). Native review of T2 (`review-42dfa7c8b57348fa`, `e9e0705..2df1f70`; risk, resilience and reliability): granted, approved, acknowledged, four warnings. Fixed in `d50beb6`, seen failing first: an unconfirmed commit now shows the identifiers, which L11 had accepted losing. Added to the probe, passing as written: a former member with history invited through the real flow, and end of input at the confirmation. After that fix: 804 unit tests pass, 1 skipped, and the erasure probe passes; the whole suite last ran on `549d2cf`.
- L14 (2026-12-25). T3 evidence, on `feat/access-log` from `beb0aa3`. The probe was seen failing for the missing table; it logs in and out over HTTP and starts the server's jobs. 804 unit tests pass, 1 skipped; the access log, login, session, acceptance, account erasure, row-level security and alerts job probes pass. The whole suite has not run on this branch.
- L15 (2026-12-25). Independent verification of T3 (`beb0aa3..df4235f`): S4 and S10 met, S3 and S9 not broken, no blockers; the verifier also ran the whole suite without the browser, 72 of 72. Fixed two advisories in `4862e59`: the API could date a record ahead, past its purge (seen failing first), and the purge did not use its index. Its boundary checks are kept as a probe. Accepted: a failed purge waits for the next day; while a record cannot be added, nobody logs in or out. After `4862e59`: 804 unit tests pass, 1 skipped, and the access log, boundaries, login service and account erasure probes pass.
- L16 (2026-12-25). Pending: the whole suite with the browser on this branch. A run was lost because the machine slept 20 seconds after it started, and was then stopped for low memory.
- L17 (2026-12-25). Native review of T3 (`beb0aa3..0af9047`; risk, resilience and reliability): granted, approved, acknowledged, four warnings and one suggestion. Fixed, seen failing first: a log that could not be written left an email unlocked and a session open, which L15 had accepted; now only a login needs its record. A failed purge says its database code and is tested. After the fix: 804 unit tests pass, 1 skipped, and the access log, boundaries, login, session, acceptance and account erasure probes pass.
- L18 (2026-12-25). T4 on `feat/web-install`, inline, test seen failing first. Manifest, own placeholder icon (no brigade logo yet), links in the page, no service worker. The project's Chromium reports no installability error on the built web, and `no-manifest` without the link. 806 unit tests pass, 1 skipped. Installing on real phones is M-02 (T6). Risk: none.
- L19 (2026-12-25). `a97d616` (lockout and logout, Risk: item 2) has had no independent verification; it goes with T5's. Native assessment of `0af9047..8718f30`: medium, under budget, not reviewed.
