# Inventory carts

Objective: an asset can be inside a cart (carro), with the cart's place as its own, from the database to the web.
Branch: `feat/carts-api` (T1) then `feat/carts-web` (T2), from `main`. Delivery strategy: `ask-on-risk`, two stacked pull requests to `main`.
Test runner: `corepack pnpm test` (unit), `corepack pnpm test:integration` (Postgres in a container; `--browser` adds the Chromium probes).

## Specs

- S1. An asset is either in a place or inside a cart: `placeId` or `containerId`, never both and never neither (a database CHECK). The cart must belong to the same organization (a composite foreign key).
- S2. A cart is an asset of a category of the group Material Mayor that is not given a baja, not deleted and not itself inside another cart: one level only. What goes inside a cart is not Material Mayor.
- S3. What is inside a cart has the cart's place: it holds no place of its own, and moving the cart moves it.
- S4. The list's place filter includes what is inside the carts of that place. The list column shows "Carro B-1 · Sala de máquinas".
- S5. Refused with 409: a baja of a cart that has contents (the user's decision, "vamos con tu recomendación": it is refused until the cart is emptied); deleting a cart that has contents; moving a category of carts that hold contents out of Material Mayor; moving a category of contained assets into Material Mayor.
- S6. A baja of an asset that is inside a cart takes it out of the cart, to the cart's place, in the same operation, because a baja is final and would otherwise freeze it inside.
- S7. The web form offers "En un lugar" or "Dentro de un carro" (only carts not given a baja), and the page of a cart lists its contents.
- S8. The user's standing wish: "recuerda que todo sea lo mas ordenado y profesionalizado posible".
- S9. The rules hold in the database as well as in the application: the application checks them with the organization locked, and a trigger refuses what it would let through.

## Tasks

- T1 (S1-S6, S9). API: migration `9g`, schema, the rules of the service and of the categories, the list and its place filter, the audit snapshot, README. Route: inline. Risk: item 1 (a migration that changes a column and adds rules to existing data). Status: open. Commit: -
- T2 (S3, S4, S7). Web: the form, the list column, the cart's page, the messages. Route: inline. Risk: none expected. Status: open, waits for T1. Commit: -

## Log

- L1 (2026-12-02), the user, verbatim: "si, vamos con el diseño" / "vamos con tu recomendación" / "apruebo el diseño, vamos con la implementación". The design is in Engram `odd/inventory-carts-people/design`; people (the other chain) is merged (#89, #90).
