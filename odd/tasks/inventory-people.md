# Inventory people registry

Objective: a registry of the people who receive material, with their RUT, from the API to the web.
Branch: `feat/people-api` (T1), then `feat/people-web` (T2), both from `main`. Delivery strategy: `ask-on-risk`, two pull requests to `main` (the web one stacked on the API one).
Test runner: `corepack pnpm test` (unit), `corepack pnpm test:integration` (Postgres in a container; `--browser` adds the Chromium probes).

## Specs

- S1. A person has a name and a RUT. The RUT is checked with the module 11 rule that `@fireguard/shared` already has (`isValidChileanRut`, the U-01 test): it is accepted with or without dots, with a K in either case, and it needs its hyphen. It is stored without dots and with an uppercase K (`12345678-5`), and it is unique in the organization.
- S2. A person is active or inactive. An inactive person does not receive new material, and their history is kept. A person is never deleted: they are made inactive.
- S3. A person may be linked to the account of a member of the organization. A member is linked to at most one person. Removing a member keeps the person and clears the link.
- S4. Every role reads the registry. Only `Administrador` and `EncargadoMaterial` (`inventory:manage`) create and edit people.
- S5. The registry holds personal data: the audit log records who created or changed a person and which fields changed, and it never holds a RUT or a name. Audit records cannot be changed, so anything personal in them could not be anonymized later.
- S6. The API cannot import `@fireguard/shared` (it is CommonJS and the package is ESM source), so it has its own check of the RUT, in `common/`, and a test pins that it agrees with the shared one.
- S7. The web has a section "Personas": the list with a search by name or RUT, a form to create a person and one to edit them (including making them inactive). The RUT is shown with dots and hyphen.
- S8. The user's standing wish: "recuerda que todo sea lo mas ordenado y profesionalizado posible".
- S9. Each organization sees only its own people (row-level security, as the other tables), and the registry of one organization never answers for another.

## Tasks

- T1 (S1-S6, S9). API: `Person` table with its migration and security, the RUT check, the service, the controller, the audit events. Route: inline. Risk: item 2 (tenant isolation and permissions of a new table with personal data). Status: implemented, waits for verification. Units: A the RUT rule and the table (`5376c54`, `04c809f`); B the service, the controller, the link clearing in `removeMember`, the architecture allow-list and the README; C the probes.
- T2 (S7, S4). Web: "Personas". Route: inline. Risk: none expected. Status: open, waits for T1. Commit: -

## Log

- L1 (2026-12-02), the user, verbatim: "si, vamos con el diseño" / "vamos con tu recomendación" / "apruebo el diseño, vamos con la implementación". The design is in Engram `odd/inventory-carts-people/design`. Carts are a separate chain (`inventory-carts`).
- L2 (2026-12-02): decisions of the parent, with evidence. The API has no dependency on `@fireguard/shared` (`apps/api/package.json`) and the package is ESM `.ts`: the RUT check is written again in `common/` and pinned by a parity test (S6). `parseRut` of the shared package asks for the hyphen, so the API asks for it too. S5 is stricter than the design said (no name either): audit records are append-only, so a name in one could never be anonymized. Whether the web can offer the link with a member (S3) depends on which roles may read members: to be read in T2, and left out of the form if `EncargadoMaterial` cannot.
- L3 (2026-12-02): facts found while building T1. `MemberController.list` asks for `users:manage`, so only `Administrador` can read members: T2 offers the link only to them (S3, S7). `dominio-stays-pure` is a list of what a domain file may import, so `common/chilean-rut.ts` was added to it, with its architecture test (RED, then GREEN). The foreign key from a person to a member includes the organization, so it cannot be set null by the database (the organization column is not null): `removeMember` clears the link first, in its own transaction, and records `person.updated`. The registry list answers `Cache-Control: no-store`.
- L4 (2026-12-02): proof so far. Unit 293 pass, 1 skipped; the RUT parity test failed under three mutations of `chilean-rut.ts`; the new Chromium-free probe `people-probe.cjs` failed under four mutations of the service and the controller (no link clearing, a name in the audit, no organization lock, a cacheable list), each at the intended assertion. Typecheck, lint, Prettier and architecture are clean.
