# Injectable clock: no hidden reading of the time

Branch: `refactor/injectable-clock` from `main` (`05cf2e3`) | Delivery: single pull request
Runner: `corepack pnpm test`, `corepack pnpm test:integration --browser` | Last gap of the identity block that changes code.

## Specs

- S1: Plan: "La lógica de dominio no depende de la base de datos ni del reloj del sistema (`new Date()` inyectable)." Approved design: "`dominio` recibe la hora en vez de leerla."
- S2: "Las lecturas de hora en `aplicacion` aceptan un reloj inyectable; por defecto, la hora real." These are session validation, the listing of pending invitations, the duplicate check, the expiry of a new invitation and the pending first-administrator check. The time is read at the same points as before.
- S3: "Una regla de ESLint prohíbe leer el reloj dentro de `dominio`."
- S4: "Pruebas con hora fija. No cambia el comportamiento."
- S5: Asked "¿Aprobás el diseño, y que el documento de la Fase 1 (con tus líneas) vaya en esa misma PR?", the user answered "apruebo": the pull request also carries `odd/tasks/phase-1-identity.md`.
- Out of scope: the times the database itself reads. A new invitation's expiry comes from the API clock but is accepted and revoked against the database clock; unifying them changes behavior.

## Tasks

- T1 [S1, S2, S4] inline — complete (8bc828e)
- T2 [S3] inline — complete (ad1db4c)
- T3 [S5] inline — complete (the commit that adds this document)

## Log

- L1 (2026-11-29): asked to record the closure of the identity block and go on, the user said: "si, actualizalo y continua".
- L2 (2026-11-29): the design in S1 to S4 and the finding listed as out of scope were proposed; user: "apruebo".
- L3 (2026-11-29, T1 and T2, `Risk: item 2`: session validation and invitation expiry read the time through the clock):
  - The seven new or extended tests failed before the change.
  - Independent verification: no blockers. Session limits, the read after the row lock and the 24-hour expiry matched the baseline against a real database, and the operator command that creates organizations matched in 20 scenarios.
  - Six deliberate mutations survived the first tests (a frozen default clock, three write defaults, the listing reading early, a rule narrowed to one module). The tests were strengthened and all six now fail them.
  - Checks: `test:integration --browser` 31/31; `test` 80 (79 pass, 1 skipped); typecheck, architecture, prettier and eslint on the sources, tests and scripts clean. On this machine `pnpm lint` fails only on the ignored, outdated `apps/api/dist/`.
  - Known limits of the lint rule: it catches ordinary readings, not forms such as `Date["now"]()`, `globalThis.Date`, `performance.now()` or `process.hrtime()`.
- L4 (2026-11-29): this pull request also records the delivery of the module reorganization in `api-modules.md`.
- L5 (2026-11-29, review): `05cf2e3..2083280` was assessed high; the user granted the native review (risk and reliability lenses). Approved and acknowledged, with one non-blocking suggestion: no test pinned the default clock of session validation. Closed in `8a75ee0`, which fails with a wrong default; that commit is medium, `under_budget`, with no further review.
