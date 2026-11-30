# Inventory delivery 2: QR codes

Branches, stacked to `main`: `feat/inventory-qr-api` (T1), `feat/inventory-qr-web` (T2), `feat/inventory-qr-scan` (T3) | Delivery: three small pull requests, each under the native review budget
Runner: `corepack pnpm test`, `corepack pnpm test:integration --browser` | Specification: `docs_plan/PLAN_DE_DESARROLLO.md`, section "8. Código QR y etiquetas" (git ignored).

## Specs

- S1 Token. Plan: "Cada activo tiene un token aleatorio de 128 bits codificado en base64url (`U-08`). El QR contiene solo la dirección pública de la aplicación seguida de `/q/{token}`; nunca el código ni el nombre del activo." Design: 22 base64url characters in a unique column of `Asset`; every existing asset gets one in the migration; stored as is, not hashed, because it grants no access by itself and the QR must be drawn again (labels, delivery 6).
- S2 Scan lookup. Plan: "Escanear muestra la ficha solo con una sesión autorizada de la misma organización (`I-05`). Sin sesión, se solicita iniciarla; con una sesión de otra organización, la respuesta no revela si el token existe." Design: `GET /api/v1/qr/{token}` needs a session and no organization in its path; a member with `read` gets the organization and the asset; an unknown token, another organization's token, a replaced token or a deleted asset get the same 404; no session gets 403.
- S3 Regeneration. Plan: "Si una etiqueta se pierde o se daña, los roles `Administrador` y `EncargadoMaterial` pueden generar un token nuevo; el anterior deja de funcionar de inmediato." Design: `inventory:manage`, trusted `Origin`; refused for an asset in `DE_BAJA`, like editing; audit event `asset.qr_regenerated` without the token (plan: audit holds "nunca correos, contraseñas ni tokens").
- S4 Web. The asset detail shows its QR to every role and offers "generate a new one" to managers; `/q/{token}` opens the asset; a person without a session signs in and comes back to it, and only internal addresses are accepted as the way back.
- S5 Camera. Plan: "Escaneo con la cámara del celular desde la PWA (`E-05`)." Design: scanning in a browser tab over HTTPS with a QR reading library (the browser's own reader is missing in Safari); a denied permission or a missing camera is explained; no manifest or service worker in this delivery.
- S6 Tests. "U-08: Entropía y longitud de token QR (128 bits base64url)." "I-05: Endpoint /q/{token} resuelve ficha solo con sesión autorizada de la misma organización." "E-05: Emulación de cámara PWA en contexto móvil escaneando video de prueba de código QR." The route sweep kept current. The integration safety limit goes from 300 to 420 s (T3).
- S7 Same standard as delivery 1: user's words, "recuerda que todo sea lo mas ordenado y profesionalizado posible".
- Out of scope: PDF labels (delivery 6), search (delivery 3), vehicles, offline use.

## Tasks

- T1 [S1, S2, S3, S6 U-08 and I-05, S7] delegated (context backstop) — done: `8c50481`, `94c7779` — API: migration, token, lookup, regeneration, audit; `Risk: items 1, 2`
- T2 [S4, S7] pending — web: `/q/` screen, way back after signing in, QR on the detail, regenerate button; needs a download authorization (QR drawing library); `Risk: items 2, 5`
- T3 [S5, S6 E-05, S7] pending — camera scanning and E-05; needs a download authorization (QR reading library); `Risk: item 5`

## Log

- L1 (2026-11-30): "vamos con el diseño de la entrega 2"
- L2 (2026-11-30): the design was proposed in chat (the specs above, three pull requests, raw token, same 404, `/q/` served by the web) and the user answered "apruebo el diseño". Forecast: about 2,000 authored changed lines over three pull requests.
- L3 (2026-11-30): `feat/inventory-qr-api` starts from `75b4b52`, the unpushed record closing delivery 1 on top of `main` (`f9d6b74`).
- L4 (2026-11-30, T1, writer done, `Risk: items 1, 2`; deployment also item 5): about 1,430 changed lines, 330 of production code. Migration is `9c_asset_qr_token` (a `10_` name sorts before `2_` and breaks a fresh database). Reported: unit 210 pass, 1 skipped (repeated by the parent); integration 39/39 in 214 s; static checks and web build clean. Writer's decisions: regeneration of a `DE_BAJA` asset answers 409 (editing it is still allowed); only the read by id and the regeneration return `qrToken`; once `9c` is applied an older API cannot create assets. Independent verification pending. Two commits proposed.
- L5 (2026-11-30, T1 verification): one blocker, B1: `9c` was not atomic (Prisma does not wrap a migration in a transaction), so a failure left it half applied and unable to run again, also reachable when a running older API adds an asset during the backfill. Everything else of S2, S3, S6 (U-08, I-05) and S7 held. Correction, by the parent: `BEGIN`/`COMMIT`, a recovery note in the README and the verifier's two probes; integration 39/39 in 222 s, lint and format clean. Recheck limited to B1 pending. Non-blocking, open: N1 another organization's live token answers about 1.6 ms slower than an unknown one; N2 the read by id and the regeneration lack `Cache-Control: no-store`; N3 a membership lookup failure answers 403 on regeneration (existing guard); N4 the API still allows editing `DE_BAJA` (existing, delivery 3); N5 no `CHECK` on the token format; N6 regeneration ignores a body; N7 edit answers lack `qrToken` (T2); N8 creation retries on any unique violation.
- L6 (2026-11-30, T1 recheck): B1 closed. Eight interruptions left nothing behind, an older API's insert fails without leaving a row, one already in flight gets a token, and the README recovery works as written. The recheck was cut by a usage limit and resumed. Scratch and the disposable container of both agents removed.
- L7 (2026-11-30, T1 commits): `8c50481` feat(api): give every asset a QR token; `94c7779` feat(api): regenerate and look up asset QR tokens. About 1,490 changed lines.
- L8 (2026-11-30, T1 closed): each commit passes alone. `8c50481` in a scratch copy: typecheck clean, unit 203 pass and 1 skipped, integration 38/38 in 214 s. `94c7779`: unit 210 pass and 1 skipped, integration 39/39 in 222 s. T2 must use the `qrToken` of the read by id, since list and edit answers lack it.
