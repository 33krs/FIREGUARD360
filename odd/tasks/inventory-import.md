# Excel inventory import

Objective: load the inventory from an Excel file, all or nothing (weeks 8-9 of the plan, after the movements).
Branches: `feat/import-api` (T1) from `main` (`f938c7f`); T2 on a branch from it. Delivery strategy: `ask-on-risk`.
Test runner: `corepack pnpm test` (unit), `corepack pnpm test:integration` (Postgres and the S3 server in containers; `--browser` adds the Chromium probes).

## Specs

Quoted from `docs_plan/PLAN_DE_DESARROLLO.md`, sections "Semanas 8 a 9" and "5. Diseño Estándar de la Plantilla de Importación de Inventario", unless marked otherwise.

- S1. "**Motor de Importación Excel:** Lectura en streaming con `ExcelJS`. Validación fila a fila con reporte detallado de anomalías (número de fila, columna y razón de rechazo) (`U-09`, `E-02`). Mecanismo de transacción _all-or-nothing_ para evitar estados inconsistentes." ("streaming con `ExcelJS`" is superseded by S3.11.) "U-09: Validador semántico de estructura de filas Excel." "E-02: Carga de archivo Excel con datos erróneos: bloqueo total y reporte de errores fila por fila."
- S2. Template columns, verbatim (name, type, required, examples, meaning):
  - S2.1 `codigo` | Texto (Alfanumérico) | Sí | `B1-ERA-01`, `BX2-PIT-04` | "Identificador interno visible del activo en el cuartel"
  - S2.2 `nombre` | Texto | Sí | `Cilindro ERA Scott 4500 PSI`, `Pitón Protek 366` | "Nombre descriptivo del equipo"
  - S2.3 `categoria` | Texto | Sí | `ERA`, `Pitón`, `Manguera`, `Vehículo`, `Casco`, `Generador` | "Una categoría existente de la organización"
  - S2.4 `ubicacion` | Texto | "Sí, salvo con `contenedor_codigo`" | `Cuartel Central > Sala de Máquinas > Estante 3`, `Bodega General` | "Lugar existente de la organización; excluyente con `contenedor_codigo`"
  - S2.5 `marca` | Texto | No | `Scott`, `MSA`, `Akron`, `Rosenbauer`, `Holmatro` | "Fabricante del equipo"
  - S2.6 `modelo` | Texto | No | `Air-Pak 75`, `Style 1720` | "Modelo específico del fabricante"
  - S2.7 `numero_serie` | Texto | No | `SN-883920194-A` | "Número de serie impreso de fábrica"
  - S2.8 `estado` | Texto | Sí | `OPERATIVO`, `EN_MANTENCION`, `DE_BAJA` | "Estado operativo inicial" (`DE_BAJA` is refused, S3.2)
  - S2.9 `fecha_adquisicion` | Fecha (`DD/MM/AAAA`) | No | `15/03/2023` | "Fecha de compra o donación"
  - S2.10 `costo_clp` | Entero (sin puntos) | No | `1850000`, `450000` | "Costo de adquisición en pesos chilenos"
  - S2.11 `vida_util_meses` | Entero | No | `60`, `120`, `180` | "Vida útil estimada para cálculo de depreciación"
  - S2.12 `valor_residual_clp` | Entero (sin puntos) | No | `0`, `150000` | "Valor residual para la depreciación; 0 si queda vacío"
  - S2.13 `fecha_vencimiento` | Fecha (`DD/MM/AAAA`) | No | `15/03/2038` | "Fin de la vida de servicio; genera alertas"
  - S2.14 `asignado_a_rut` | Texto (RUT chileno) | No | `12.345.678-5` | "RUT de una persona activa del registro de personas (si aplica)"
  - S2.15 `contenedor_codigo` | Texto | No | `B-1`, `RX-2` | "Código del activo de Material Mayor que lo contiene; excluyente con `ubicacion`"
- S3. Design approved by the user (L2, L3), as proposed:
  - S3.1 "La usan `Administrador` y `EncargadoMaterial`, desde una pantalla \"Importar desde Excel\"."
  - S3.2 "Se descarga una plantilla `.xlsx` con las columnas del plan; en `estado` solo valen `OPERATIVO` y `EN_MANTENCION`." A `DE_BAJA` row is an error of that row (L2).
  - S3.3 "**Solo crea activos, no actualiza.** Un código que ya existe, o repetido en el archivo, es error de esa fila."
  - S3.4 "La categoría, el lugar (escrito como `Cuartel > Sala > Estante`) y la persona tienen que existir; no se crea nada sobre la marcha."
  - S3.5 "`contenedor_codigo` puede ser un carro que ya existe o uno del mismo archivo."
  - S3.6 "`asignado_a_rut` registra una asignación en el historial, con las mismas reglas que una hecha a mano."
  - S3.7 "Cada fila cumple las mismas reglas que al crear un activo en la pantalla."
  - S3.8 "**Revisar:** valida el archivo sin guardar y muestra los errores por fila, columna y motivo, o el resumen de lo que se va a crear." "**Importar:** vuelve a validar y guarda **todo o nada**."
  - S3.9 "Si se corta la conexión y se reintenta, no se duplica nada, porque los códigos ya existen."
  - S3.10 "**Límites:** hasta 2 MB y 1.000 filas por archivo."
  - S3.11 "**Librería:** `read-excel-file` y `write-excel-file` en lugar de `ExcelJS`."
- S4. API shape (assumptions of T1; change only with a Log entry):
  - S4.1 New module `importacion` above the others, with the dependency rule `importacion-above-the-others`: it uses `identidad`, `organizaciones`, `inventario`, `movimientos` and `auditoria` through their indexes and no module imports it. The rules of a creation stay in `inventario` and those of an assignment in `movimientos`, reused inside the one transaction of the import.
  - S4.2 `GET /api/v1/organizations/:organizationId/imports/template`, `inventory:manage`: the attachment `plantilla-inventario.xlsx`, one sheet with the 15 headers of S2 in that order and no data rows, `Cache-Control: no-store`.
  - S4.3 `POST .../imports/review` and `POST .../imports`, `inventory:manage`, trusted origin, `multipart/form-data` with one file in `file` and nothing else. Review answers 200 `{ summary: { assets, assignments, inCarts }, errors: [{ row, column, reason }] }` and writes nothing. Import answers 201 `{ summary }`, or 409 `{ message, errors }` when any row is refused, with nothing written.
  - S4.4 `row` is the row number in the sheet (the headers are row 1) and `column` the header name. `reason` is a stable code that the web words: `required`, `invalid`, `code_taken`, `code_repeated`, `unknown_category`, `unknown_place`, `unknown_cart`, `not_a_cart`, `cannot_be_inside`, `two_locations`, `unknown_person`, `inactive_person`, `cannot_be_assigned`, `decommissioned`. Every error of every row is answered, ordered by row and then by the column order of S2.
  - S4.5 The file: the first sheet; headers matched ignoring case and surrounding spaces, in any order; `codigo`, `nombre`, `categoria` and `estado` must be present and the others may be absent. Blank rows are skipped and keep their number. Dates are `DD/MM/AAAA` text or an Excel date cell; whole numbers are number cells or digits without separators.
  - S4.6 A file that cannot be taken at all answers 400 `{ message, reason, columns? }` with `reason` one of `unreadable`, `missing_columns`, `unknown_columns`, `repeated_columns`, `empty`, `too_many_rows`, `expands_too_much`; over 2 MB answers 413; a body that is not multipart answers 415.
  - S4.7 Matching follows what the application already compares: category and place names by their name key (a place by its whole path from a root, split on `>`), a person by the normalized RUT (with or without dots), asset and cart codes by the code key. A deleted asset does not take its code.
  - S4.8 A hostile file does not take the API down: the expanded size is bounded, the file is read off the main thread under memory and time limits (as the label sheets are made), and uploads are admitted as photo uploads are, so one account cannot fill the process.
  - S4.9 The import writes in one transaction with the organization locked and the role checked again; each asset gets its QR token and search key and is audited as a creation, each assignment is recorded and audited as an assignment, with identifiers only. A file of 1,000 rows completes well within the transaction limit.
- S5. Web (T2): the screen "Importar desde Excel" for members who manage the inventory, with the template download, the file, "Revisar" (errors by row, column and reason in neutral Spanish, or the summary), "Importar" only after a review without errors of that same file, and the result; usable at 360 px. Chromium probe with a file with errors (E-02) and a clean one; README.

## Tasks

- T1 (S1, S2, S3.2-S3.11, S4). API: dependencies, module, template, review, import, unit tests, integration probes (database, HTTP, 1,000 rows), README. Route: delegated (context backstop), L5. Status: done, verified and reviewed (`99152e7`..`56f10ab`, L6-L10).
- T2 (S3.1, S3.8, S3.9, S5). Web. Route: delegated (context backstop). Status: built (`72ea510`..`d04079b`, L11); verification next.

## Log

- L1 (2026-12-05, user): "mergeado", answering "Lo que sigue en el plan es T3, la importación del inventario desde Excel, que todavía falta diseñar. El merge es tuyo; avisame cuando esté y arrancamos con eso."
- L2 (2026-12-05, user): "No aceptarlos (Recomendado)", to whether the import accepts decommissioned assets (open point of the plan).
- L3 (2026-12-05, user): "apruebo el diseño".
- L4 (2026-12-05, library check). `exceljs` 4.4.0 (last release 2023-10) brings advisories `pnpm audit` reports (`glob` through `archiver`, `uuid` below 11.1.1), which would fail CI. `read-excel-file` 9.3.20 and `write-excel-file` 4.1.1 install with no advisory.
- L5 (2026-12-05, route). T1 goes to one bounded writer by the context backstop, which commits per work unit (each small enough for a native review). Forecast above the delivery budget: ask the chain strategy before publishing.
- L6 (2026-12-05, T1 built). The writer was cut by the 5-hour limit and resumed. Commits `99152e7` (row rules), `72e4da5` (reuse seams), `0d6ff7b` (use case), `2c370a8` and `0bd6231` (workbooks), `254ffca` (routes, README), `a86c4c6` (probe). The workbook is read by a forked process with no environment, holding a thread limited to 256 MB, killed after 20 s; the zip is bounded while inflating (20 MiB, 1,000 entries); 2 MiB uploads, 2 at once and 1 per account. Choices the specs left open: `estado` matches exactly; a number in a text column is read as its digits (a spreadsheet that stored `0042` as a number gives `42`); text dates are strict `DD/MM/AAAA`; the 1,000 limit counts non-blank rows; a place whose name holds `>` cannot be addressed; `summary` counts rows without errors; the photo upload guard became `common/file-upload.ts`; text starting with `=`, `+`, `-` or `@` is stored as written (a future export must handle it). Writer checks at `a6b1d7f`: typecheck, lint, format, architecture and audit clean, unit 575 pass and 1 skipped, integration with `--browser` 66/66; parent spot check: typecheck 0, unit 575 pass.
- L7 (2026-12-05, beyond the specs). A 1,000-row import holds the organization lock about 6.5 s; creating or editing a category, place or person, changing a role and inviting waited with Prisma's 5 s default and answered 500. `a6b1d7f` gives them the 60 s wait limits assets already use. Import time grows with database latency, and other changes of the organization wait while it runs.
- L8 (2026-12-05, verification). The independent verifier found one blocker: a cell holding a formula error was read as empty, so a row imported without that value and without any notice. Corrected in `56f10ab` (such a cell, and a formula with no stored result, is `invalid`; a formula storing empty text stays empty; an error in a header refuses the file), with `daa8364` (a control character in a cell answered 500, now `invalid`). Recheck: resolved with real LibreOffice files, no new blocker. Consequence for a user: failed formulas filled down below the data count as rows. Not verified: files saved by Microsoft Excel or Google Sheets.
- L9 (follow-ups, not done). During a 1,000-row import (about 5 s) nine queued writes of one organization exhaust the database pool and another organization gets 503; the import runs 4,000-13,000 statements and answered 500 at about 4 ms of database latency (the pilot keeps the database on the same server): write in batches before a second organization or a remote database. A number with decimals in a text column is `invalid`. The reader's memory outside the V8 heap is not capped (about 730 MB seen). A file with one giant tag holds a read slot for 20 s. The unclosed-tag timing test in `test/import-workbook.test.cjs` (~244) guards little and costs about 40 s.
- L10 (2026-12-05, native review). Three slices, each granted by the user, approved and acknowledged with only informational findings: `f938c7f`..`0d6ff7b` (`review-dc1031397d610f0d`; `import-assets.ts` ~88-103 twice, `check-rows.ts` ~112-215), `0d6ff7b`..`254ffca` (`review-39eef3f86809a2af`; `import-upload.ts` ~12-23, `process-workbooks.ts` ~44-61, `test/import-workbook.test.cjs` ~333) and `254ffca`..`56f10ab` (the third; `test/import-workbook.test.cjs` ~216, `cells-without-value.ts` ~75, `bounded-zip.ts` ~101). None fixed; they join the follow-ups of L9.
- L11 (2026-12-05, T2 built). `72ea510`..`d04079b` on `feat/import-web`, from `81a2737`; no API change. RED then GREEN in `test/web-import.test.cjs` and `scripts/fixtures/web-import-browser-probe.cjs`. Writer verification at `d04079b`: typecheck, lint, format, architecture and audit clean; unit 602 (601 pass, 1 skipped); integration with browser 67/67. Parent spot check: typecheck clean, unit 601 pass, 1 skipped. One unit run failed once in "I-02: every route asks for the access listed for it" and passed afterwards; cause not established. Risk: item 3 (the shared download helpers of the label sheets were refactored), so an independent verifier follows.
