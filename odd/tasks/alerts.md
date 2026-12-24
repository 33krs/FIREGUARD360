# Alerts and notifications

Objective: the daily alerts job, one summary email per material manager and an in-app inbox (week 12 of the plan).
Branch: `feat/alerts-api` from `main` (`4a08279`); later tasks on branches from it. Delivery strategy: `ask-on-risk`.
Test runner: `corepack pnpm test` (unit), `corepack pnpm test:integration` (Postgres and the S3 server in containers; `--browser` adds the Chromium probes).

## Specs

Quoted from `docs_plan/PLAN_DE_DESARROLLO.md`, sections "Semana 12" and tests, unless marked otherwise.

- S1. "Job diario programado a las 07:00 hora de Santiago."
- S2. "Detección proactiva de: mantenciones por vencer (30, 15 y 7 días), mantenciones vencidas, activos con fecha de vencimiento próxima (30, 15 y 7 días) o cumplida, y activos en préstamo no devueltos en la fecha comprometida."
- S3. "Deduplicación de alertas mediante tupla `(activo_id, tipo, fecha)` (`U-06`, `I-09`)."
- S4. "Despacho consolidado: un único correo resumen diario por encargado de material, además de visualización en la bandeja interna de la PWA."
- S5. Tests: "U-04: Cálculo de alertas horarias con timezone America/Santiago e inyección de reloj." "U-06: Deduplicación de alertas diarias." "I-09: Ejecución de tarea programada de alertas y despacho de consolidado." "E-03: Ejecución de mantención periódica fallida y verificación de notificación en dashboard."
- S6. Approved design (L2, L3), proposed in Spanish to the user:
  - S6.1 What raises an alert: "Mantención por vencer o vencida" and "Activo por vencer o vencido": "30, 15 y 7 días antes, y al vencer". "Préstamo no devuelto": "Al pasar la fecha comprometida". "Inspección con falla crítica": "Al día siguiente por correo (la pide la prueba `E-03`)".
  - S6.2 "**Job diario:** a las 07:00 de Santiago. Si el servidor estaba apagado a esa hora, corre al levantar, una sola vez por organización y por día."
  - S6.3 "**Sin duplicados:** cada etapa avisa una vez. Los \"30 días\" son una franja (de 30 a 16), así un día perdido no se come el aviso."
  - S6.4 "**Ajuste al plan:** el plan deduplica por `(activo, tipo, fecha)`. Eso fusiona dos planes del mismo activo que vencen el mismo día, así que agrego el plan a la clave."
  - S6.5 "**Correo:** un resumen diario por encargado de material, **solo si hay algo nuevo**. Si la organización no tiene encargado, va al administrador."
  - S6.6 "**Bandeja:** pantalla \"Avisos\" en la web con lo que sigue vigente. Si se devuelve el activo o se hace la mantención, el aviso desaparece. No habría marca de leído."
  - S6.7 "**Fuera de alcance:** push móvil (fase 3), SMS, preferencias por usuario y umbrales configurables."
  - S6.8 No `pg-boss` (L2): the job repeats the loop that sends the invitations.
- S7. Assumptions, not asked. Franjas of S6.3: 30 is 30 to 16 days left, 15 is 15 to 8, 7 is 7 to 0; overdue starts the day after, as in the due list ("today is not late"). An asset first seen with 5 days left raises the 7-day alert only. Retired and deleted assets raise nothing. The inbox shows an inspection alert while the corrective order that the inspection opened is open. A loan overdue raises one alert for its committed day.
- S8 (L9). The email also tells critical failures already resolved: asked "¿Querés que el correo avise también las fallas críticas que ya se resolvieron?", the user answered "si". So a failed inspection raises its alert while its order is open, or when it was made since the last run (since yesterday on an organization's first run). Retired and deleted assets still raise nothing (S7).
- S9. Assumptions for S4 and S6.5, not asked. Every material manager with an account gets the summary; with none, every administrator does. Recipients are fixed when the run raises the alerts, and a removed member gets nothing. A failed send is retried with growing waits for two days, then given up. A section of the email lists at most 50 alerts and counts the rest. Without SMTP settings nothing is sent.
- S10. Assumptions for S6.6, not asked. Every member sees "Avisos" (the `read` permission, as the due list). It is computed when asked with the rules of the daily run, so it can list something the run has not raised yet, and it leaves out a failure already resolved.

## Tasks

- T1 (S1, S2, S3, S6.1-S6.4, S6.8, S7, S8). API: module `alertas`, migration, detection rules, daily job; tests, README. Route: inline. Status: done, including S8 in `12260c6`. Commits `b401f56` (rules), `db362a6` (engine). Risk: item 2 (a database function reads across organizations), item 4 (several instances run the job).
- T2 (S4, S6.5, S9). API: summary email per material manager, with retries; tests, README. Route: inline. Status: implemented in `0c65677` and `c5de29b` on `feat/alerts-email`; verified with no blockers (L12), boundaries probe in `f74f853`; native review left open (L13, L14). Risk: item 2 (a new function claims emails across organizations; recipients), item 4 (several senders).
- T3 (S4, S6.6). API route and web inbox "Avisos"; tests, Chromium probe (E-03), README. Route: inline. Status: implemented in `470baa9` and `198cf86` on `feat/alerts-inbox`; independent verification pending. Risk: item 2 (a new route serves an organization's alerts).

## Log

- L1 (2026-12-24). User: "vamos con el diseño de la semana 12".
- L2 (2026-12-24). Design proposed (S6) with one question, `pg-boss` against a loop of our own; user: "vamos con tu recomendación".
- L3 (2026-12-24). User: "si, apruebo el diseño y arrancamos". Risk items expected: 2 (a database function reads across organizations), 4 (two instances may run the job at once), 1 none (new tables only).
- L4 (2026-12-24). T1 evidence. RED: the rule and job tests failed before the module existed, and again for the stop and failure-report changes (3 of 4 job tests). GREEN: unit 759 tests, 758 pass, 1 skipped; integration 60/60 (local containers, without `--browser`: T1 changes no web code); lint, format, typecheck and architecture pass.
- L5 (2026-12-24). Independent verification of T1: no blockers, S4, S6.5 and S6.6 pending T2/T3. It found five guarantees no test covered (returned loans, closed orders, once a day for a new cause, `main.ts` starting the job, the inspection's Santiago day); its probe was added as `scripts/fixtures/alerts-boundaries-probe.cjs`. Two advisories fixed: a stop starts no further organization, and each failed organization is logged by id. Not changed: the API's role can list every organization id through `organizations_due_for_alerts`, as it already can through the accounts it reads.
- L6 (2026-12-24). Open question for T2, not yet asked: a failed critical inspection whose corrective order is closed before the next 07:00 run raises no alert, so no email would follow (S7). The user has not confirmed it.
- L7 (2026-12-24). Native review of `4a08279..293d3ae` (risk high, four lenses, consent granted by the user): approved and acknowledged, no finding opened a correction. Advisory R3-001 (no test for a late loan or a failed inspection on a retired or deleted asset) was taken up: test added in `9297684`, seen failing with the filter removed and passing restored (integration 60/60).
- L8 (2026-12-24). Left for later from that review: R4-001, the failure log carries only the error code or name, hard to diagnose; R2-001, the job reuses the loop named `startSendLoop` in `organizaciones`, better under a neutral name in `common`.
- Next step: T2, after the open question of L6.
- L9 (2026-12-24). Question of L6 asked: "¿Querés que el correo avise también las fallas críticas que ya se resolvieron?" User: "si". S8 added, T1 reopened for it.
- L10 (2026-12-24). S8 done in `12260c6`. RED: the run raised 1 of the 3 expected failures, and the scope test refused `findFirst`. GREEN: unit 758 pass, 1 skipped; integration 60/60; lint, format, typecheck and architecture pass. Risk: none (one organization-scoped read added).
- L11 (2026-12-24). T2 evidence. RED: the email text and scope tests failed before the code existed; the probe could not load without the modules. GREEN: unit 761 pass, 1 skipped; integration 61/61; lint, format, typecheck and architecture pass.
- L12 (2026-12-24). T2 independent verification: no blockers; S4 (email part), S6.5, S8, S9 and I-09 met; the S4 inbox, S6.6 and E-03 are pending T3. Seven deliberate mutations passed the writer's email probe, so the verifier's boundaries probe was added. Then: unit 761 pass, 1 skipped; integration 62/62; lint, format, typecheck and architecture pass. Known limits, not fixed: a send that succeeds but cannot be recorded goes out again; a late retry can list something resolved since the run; after two days an unsent email is left with no log line; a row whose read always failed would stay first in the queue until it expired (not reproduced).
- L13 (2026-12-24). Native review `review-e91442eb6166272b` (four lenses, granted by the user) of `293d3ae..54e942b`: two CRITICAL inferential findings, R3-001 and R4-001, saying complete SMTP with no usable APP_PUBLIC_URL would stop the server. False: every module loads only with login enabled, which requires that URL; the server was started both ways and answered 200. Correction `b0e2484` adds the missing test and a comment. The targeted validator returned no verdict twice (it has no tool to read the unchanged code), so the review is not closed.
- L14 (2026-12-24). User chose to report the validator failure and continue. Added one occurrence comment to Gentleman-Programming/gentle-ai#5334. The captured decline invocation was refused (`stale_target_identity`: the correction commit moved the candidate) and no substitute was run, so `review-e91442eb6166272b` stays in `correction_required`. T2 keeps its independent verification; it has no closed native review.
- L15 (2026-12-24). T3 evidence. RED: the web unit tests failed with no module, and the API probe got 404 where it expects a refusal; the Chromium probe was not seen failing before the code. GREEN: unit 765 pass, 1 skipped; integration with `--browser` 81/81; lint, format, typecheck and architecture pass. T2's range was left without a closed native review by the user's choice (L14), so T3 is assessed from `5304a6c`.
