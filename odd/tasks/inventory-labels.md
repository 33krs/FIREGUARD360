# Inventory labels

Objective: A4 sheets of QR labels in PDF, made by the API and printed from the web (delivery 6, the last of the inventory block).
Branches: `feat/labels-api` (T1) from `main` (`30a02e5`), `feat/labels-web` (T2) from it. Delivery strategy: `ask-on-risk`.
Test runner: `corepack pnpm test` (unit), `corepack pnpm test:integration` (Postgres and the S3 server in containers; `--browser` adds the Chromium probes).

## Specs

Quoted from `docs_plan/PLAN_DE_DESARROLLO.md`, sections "8. Código QR y etiquetas", "9. Permisos" and "10. Orden de entrega", unless marked otherwise.

- S1. "Planchas de etiquetas en PDF tamaño A4, generadas con `pdfmake`: nivel de corrección de error Q, dimensiones mínimas de 2×2 cm y, bajo cada QR, el código y el nombre del activo. Se generan para los activos elegidos o para todos los de un lugar o un carro."
- S2. "El QR contiene solo la dirección pública de la aplicación seguida de `/q/{token}`; nunca el código ni el nombre del activo."
- S3. "generar etiquetas" is for `Administrador` and `EncargadoMaterial` (`inventory:manage`).
- S4. "I-12: Generación fiel de Excel y PDF con datos reales de la base de pruebas." (only PDF here) and "M-01: Escaneo físico de etiquetas impresas (distintos tamaños, sucias y rayadas) con iPhone y Android." (needs printed paper and phones).
- S5. Paper, chosen by the user (L2): "A4 con corte": "Papel común o autoadhesivo de hoja entera, con cualquier impresora. Se elige el tamaño del QR: 2, 3 o 5 cm." Cut guides between the labels.
- S6. Stated as assumptions in the question the user answered (L2): "lo generan solo Administrador y EncargadoMaterial; se imprimen activos elegidos en el listado, todo un lugar (con sus lugares interiores y carros) o el contenido de un carro; sin activos de baja ni eliminados; hasta 500 por PDF."
- S7. Assumption. A request that names an asset, place or cart that does not exist, was deleted or belongs to another organization answers 404 and makes nothing; an asset named by hand that was given a baja answers 409; a selection with nothing to label answers 409; more than 500 labels answers 409. The labels of a sheet are ordered by code.
- S8. Assumption. Making a sheet changes nothing and is not audited.
- S9. Assumption. The sheet carries QR tokens: it is asked for with a `POST` from the trusted origin and answered with `Cache-Control: no-store`.

## Tasks

- T1 (S1-S3, S4 I-12, S6-S9). API: the `pdfmake` dependency, the `reportes` module, the selection of assets, the route, tests, probe, README. Route: inline. Risk: item 2 (a new route that hands out QR tokens) and item 5 (a new dependency). Status: built, independent verification pending. Commits: `4aee448`, `699141e`, `382246e`, `4c51601`, `a1c66b2`.
- T2 (S1, S3, S5, S6). Web: choosing assets in the list, printing a place or a cart, the size, the download, the messages, the Chromium probe, README. Route: inline. Status: pending.

## Log

- L1 (2026-12-03, user): "empiezala" (answering "Según el plan, sigue la entrega 6: hojas de etiquetas en PDF, la última del bloque de inventario. ¿La empiezo?").
- L2 (2026-12-03, user, two questions in one dialog). Paper: "A4 con corte (Recomendado)". Download: "Sí, autorizo (Recomendado)" to "¿Autorizás a descargarla con sus dependencias desde el registro público de npm (la 0.3.x más reciente, nunca anterior a 0.3.6), sin credenciales y sin ejecutar scripts de instalación, y a correr pnpm audit?" (`pdfmake`; 0.3.6 fixes the server-side request forgery CVE-2026-26801).
- L3 (2026-12-03, T1 decisions). `pdfmake` 0.3.15. Its `qr` node rounds module sizes down to whole points (a 2 cm code would print at about 1.3 cm), so the QR is drawn as SVG from the matrix of `pdfmake/js/qrEnc`, an internal file: the version is exact. A document of 500 labels stalled the event loop for seconds and took about 330 MB, so each is built in a worker thread (60 s limit) and the API makes one at a time (503 with `Retry-After`). Grids: 35, 20 and 9 labels per page for 2, 3 and 5 cm. Codes are printed whole, smaller when long; names take two lines at most. Limitation: characters Roboto lacks (emoji, Chinese or Arabic script) print as boxes.
- L4 (2026-12-03, T1 evidence). RED observed before the source existed for the selection, rule, document and controller tests; the integration probe was written after the route. Unit suite: 438 pass, 1 skipped. Its first full run had one failure, "a declared permission requires a member whose role grants it", which passed alone and on the full rerun; it fits the known flake (another test regenerates the Prisma client while this one compiles), not proven. `test:integration --browser`: 60/60, including "Label sheets"; containers and volumes back to the baseline (14, 13). Typecheck, lint, format and architecture clean; `pnpm audit`: no known vulnerabilities. Each of the five commits typechecks and passes the label tests it contains. Authored lines so far: about 1,990 without the lockfile (169).
