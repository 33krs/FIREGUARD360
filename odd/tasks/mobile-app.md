# Mobile app, phase 2

Objective: a phone app, on iPhone and Android, to scan an asset's label, read it, and record handovers, returns and inspections, also without signal (weeks 15 to 26 of the plan).
Branch: `feat/mobile-token-login` from `main` (`79bca9a`), then one per task; T2 on `feat/mobile-app-skeleton` from `53626c3`. Delivery strategy: `ask-on-risk`.
Test runner: `corepack pnpm test` (unit), `corepack pnpm test:integration` (containers; `--browser` adds the Chromium probes).

## Specs

Quoted from `docs_plan/PLAN_DE_DESARROLLO.md` unless marked otherwise.

- S1. "Escaneo ultra-rápido de códigos QR mediante cámara nativa (`expo-camera`)." "Consulta inmediata de ficha de activo en modo lectura." "Registro de entregas, devoluciones e inspecciones en terreno." "Bandeja de notificaciones push (`expo-notifications`)."
- S2. "_Regla de diseño:_ La creación o edición profunda de fichas maestras de activos queda restringida exclusivamente al entorno web."
- S3. Approved design (L2): "la API entrega un token, la app lo guarda en el almacén seguro del teléfono y lo manda como `Authorization: Bearer`. La web no cambia."
- S4. Approved design (L2): "reusar los endpoints actuales en vez de crear `/sync/movimientos`." "Sin señal: copia local, cola y lista de discrepancias. La API hoy no recibe la hora en que se hizo la acción, así que acá hay que agregarla."
- S5. Assumption of this design, not asked for by the user: a token reads what its account can read, and the only change it can make is signing out. Each later task enables the routes it needs.

## Tasks

- [x] T1 (S3, S5): sign in with a token in the API. Inline. `b3d416b`, `945e14e`.
- [x] T2 (S3, S5): app skeleton: sign in, choose the organization, sign out. Inline. `0dc42fa`, `f920647`, `c1df21c`, `b036ee0`, `da5ac82`.
- [ ] T3 (S1): scan the label and show the asset.
- [ ] T4 (S1, S4): hand over, return and inspect, with signal.
- [ ] T5 (S4): local copy, queue and discrepancies; the API records when the action happened.
- [ ] T6 (S1): push notifications.

## Log

- L1 (2026-12-26). Request: "podemos postergarlo un tiempo y empezar con la app de momento?"
- L2 (2026-12-26). Design proposed: `apps/mobile` with Expo SDK 58, Expo Router and TypeScript; the API gives the app a token; assets are still created and edited on the web only; six deliveries, one pull request each, in the order of the tasks above. The user asked "este diseño funcionaria para Android e iOS?, yo tengo un iPhone porsiacaso" and, after the answer, "apruebo el diseño, empieza por la entrega 1". The pilot (week 14 manual tests and server) is postponed.
- L3 (2026-12-26). Facts behind T1: every changing route refuses a request without the web's `Origin` (controllers and `common/file-upload.ts`), so a request with a token and no `Origin` is refused unless its route allows tokens.
- L4 (2026-12-26). The independent verifier found L3 was not enough: any client that is not a browser can send the web's `Origin`, and the token then changed everything, against S5. Now the limit is in the guard and follows the token: the app's starts with `app.`, which is hashed with it, goes in only by `Authorization`, and only reads unless a route says otherwise (`@AppMayChange`).
- L5 (2026-12-26). T1 done. Tests failed before each commit; `test` 813 pass, 1 skipped, and `test:integration --browser` 93 of 93 on `945e14e`. The independent verifier rechecked L4 there and could not make an app token change anything but end its own session. For T4: its routes need `@AppMayChange` and must skip the `Origin` check for the token.
- L6 (2026-12-26). Native review of the three commits up to `93e19a8` (high by escalation, item 2): granted, approved and acknowledged with the risk, readability and reliability lenses. One suggestion, R3-001 (the sweep reads `@AppMayChange` from methods only), needs no change: the guard reads the mark from the handler only.
- L7 (2026-12-26). T1 merged as pull request 133; the user wrote "todo mergeado", which starts T2.
- L8 (2026-12-26). Facts for trying T2, from Expo's documentation: the App Store's Expo Go runs SDK 58; on a physical iPhone the Expo CLI and Expo Go must be signed in to the same free Expo account; phone and computer share a network, and a firewall must allow ports 3000 and 8081.
- L9 (2026-12-26). T2 written test first, inline. `0dc42fa`, `f920647`, `c1df21c`: lint, format, typecheck, architecture and audit clean, `test:integration --browser` 93 of 93 with the app's own client against the API, both bundles built, screens walked in a browser build. Nothing tried on a real phone.
- L10 (2026-12-26). The independent verifier found two blockers: signing out waited for the server, so trying again meanwhile could bring the session back; and with port 3000 taken the demo reported an account and exited with success. Fixed in `b036ee0` (tests first) and `da5ac82` (no automated test; the taken port was reproduced by hand: it now exits 1). After the fixes `test` 829 pass, 1 skipped, and the screens walked again, with a server that never answers.
- L11 (2026-12-26). The verifier rechecked L10 on `da5ac82` and found both fixed. A script that signs out and tries again in the same instant still shows the organizations; a hand cannot, since the first press removes the button.
- L12 (2026-12-26). Native review of the commits up to `c55db6f` (high; four lenses): granted by the user, approved and acknowledged, seven findings, none blocking. The lockfile was left out of what the reviewers read, because with it the change exceeds their limit: the review base was a tree holding `main` plus this branch's `pnpm-lock.yaml`. Fixed afterwards: the demo database had the default password on the local network (R1-001), the demo hung if the API died by a signal (R4-001) or left it running after an early interrupt (R3-001), a cut-off answer was worded as a server error (R3-003), and why `skipLibCheck` is on is now said (R2-001). Left for later: every failed session read says the server could not be reached, also when it answered an error (R4-002). R3-002 (no lockfile seen) follows from leaving it out.
- L13 (2026-12-26). The fixes of L12 (`d44e140`, `8374362`, `c0e861e`) were assessed against `c55db6f`: medium, under budget, not reviewed. `test` 830 pass, 1 skipped, both builds, the app's client against the API again, and the demo by hand: it refuses the default password and ends when its API is killed. The early interrupt (R3-001) has no test.
