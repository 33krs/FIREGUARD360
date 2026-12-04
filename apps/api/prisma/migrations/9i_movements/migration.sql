-- Movements: what was done to an asset, and who holds it now. The log is kept for
-- good, and an asset is held by one person at most, whatever writes the rows.
-- The foreign keys include the organization, as the other tables' do, so a row
-- can never name another organization's asset, person, place or cart.
-- All of it or nothing: Prisma does not run a migration in a transaction.
BEGIN;

-- CreateEnum
CREATE TYPE "MovementKind" AS ENUM ('ASIGNACION', 'DEVOLUCION', 'TRASLADO');

-- CreateTable
CREATE TABLE "Movement" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "operationId" UUID NOT NULL,
    "kind" "MovementKind" NOT NULL,
    "assetId" UUID NOT NULL,
    "personId" UUID,
    "fromPlaceId" UUID,
    "fromContainerId" UUID,
    "toPlaceId" UUID,
    "toContainerId" UUID,
    "dueOn" DATE,
    "note" TEXT,
    "actorAccountId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "Movement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Assignment" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "openedById" UUID NOT NULL,
    "closedById" UUID,
    "dueOn" DATE,

    CONSTRAINT "Assignment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Movement_organizationId_assetId_createdAt_idx" ON "Movement"("organizationId", "assetId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Movement_organizationId_id_key" ON "Movement"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Movement_organizationId_operationId_key" ON "Movement"("organizationId", "operationId");

-- CreateIndex
CREATE INDEX "Assignment_organizationId_personId_idx" ON "Assignment"("organizationId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "Assignment_organizationId_openedById_key" ON "Assignment"("organizationId", "openedById");

-- CreateIndex
CREATE UNIQUE INDEX "Assignment_organizationId_closedById_key" ON "Assignment"("organizationId", "closedById");

-- CreateIndex
CREATE UNIQUE INDEX "Person_organizationId_id_key" ON "Person"("organizationId", "id");

-- AddForeignKey
ALTER TABLE "Movement" ADD CONSTRAINT "Movement_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Movement" ADD CONSTRAINT "Movement_organizationId_assetId_fkey" FOREIGN KEY ("organizationId", "assetId") REFERENCES "Asset"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Movement" ADD CONSTRAINT "Movement_organizationId_personId_fkey" FOREIGN KEY ("organizationId", "personId") REFERENCES "Person"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Movement" ADD CONSTRAINT "Movement_organizationId_fromPlaceId_fkey" FOREIGN KEY ("organizationId", "fromPlaceId") REFERENCES "Place"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Movement" ADD CONSTRAINT "Movement_organizationId_fromContainerId_fkey" FOREIGN KEY ("organizationId", "fromContainerId") REFERENCES "Asset"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Movement" ADD CONSTRAINT "Movement_organizationId_toPlaceId_fkey" FOREIGN KEY ("organizationId", "toPlaceId") REFERENCES "Place"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Movement" ADD CONSTRAINT "Movement_organizationId_toContainerId_fkey" FOREIGN KEY ("organizationId", "toContainerId") REFERENCES "Asset"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_organizationId_assetId_fkey" FOREIGN KEY ("organizationId", "assetId") REFERENCES "Asset"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_organizationId_personId_fkey" FOREIGN KEY ("organizationId", "personId") REFERENCES "Person"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_organizationId_openedById_fkey" FOREIGN KEY ("organizationId", "openedById") REFERENCES "Movement"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_organizationId_closedById_fkey" FOREIGN KEY ("organizationId", "closedById") REFERENCES "Movement"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Each kind uses its own columns. An assignment has a person and a day to bring
-- the asset back, if any, and leaves it where it is, so it has no from or to; a
-- return and a transfer have neither person nor day, and go from a place or a
-- cart to a place or a cart, never to both. A transfer changes where the asset
-- is. A place and a cart exclude each other, as they do in an asset.
ALTER TABLE "Movement"
  ADD CONSTRAINT "Movement_kind_check"
    CHECK (
      CASE "kind"
        WHEN 'ASIGNACION' THEN
          "personId" IS NOT NULL
          AND "fromPlaceId" IS NULL AND "fromContainerId" IS NULL
          AND "toPlaceId" IS NULL AND "toContainerId" IS NULL
        ELSE
          "personId" IS NULL AND "dueOn" IS NULL
          AND ("fromPlaceId" IS NULL) <> ("fromContainerId" IS NULL)
          AND ("toPlaceId" IS NULL) <> ("toContainerId" IS NULL)
      END
    ),
  ADD CONSTRAINT "Movement_transfer_moves_check"
    CHECK (
      "kind" <> 'TRASLADO'
      OR "fromPlaceId" IS DISTINCT FROM "toPlaceId"
      OR "fromContainerId" IS DISTINCT FROM "toContainerId"
    ),
  -- The limits of the reason of a baja; the application keeps the rest of its rule.
  ADD CONSTRAINT "Movement_note_check"
    CHECK ("note" IS NULL OR char_length("note") BETWEEN 1 AND 500);

-- One assignment that is not closed per asset: nobody else is given an asset
-- that is held. Prisma cannot declare a partial index.
CREATE UNIQUE INDEX "Assignment_assetId_open_key" ON "Assignment"("assetId") WHERE "closedById" IS NULL;

-- An assignment is closed by another movement than the one that opened it.
ALTER TABLE "Assignment"
  ADD CONSTRAINT "Assignment_closed_by_another_check"
    CHECK ("closedById" <> "openedById");

-- An assignment is closed once: the column that closes it is set from empty to a
-- movement and never changes again, so the API's user, who may update it, cannot
-- reopen a closed assignment or close it with another movement. Like the log's,
-- this holds in replica mode.
CREATE FUNCTION "reject_assignment_reopening"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A closed assignment cannot be changed';
END;
$$;

CREATE TRIGGER "Assignment_closed_once"
BEFORE UPDATE ON "Assignment"
FOR EACH ROW
WHEN (OLD."closedById" IS NOT NULL AND NEW."closedById" IS DISTINCT FROM OLD."closedById")
EXECUTE FUNCTION "reject_assignment_reopening"();

ALTER TABLE "Assignment" ENABLE ALWAYS TRIGGER "Assignment_closed_once";

-- The log is append-only, even in replica mode, as the audit is. The table owner
-- can still disable this trigger or drop the table.
CREATE FUNCTION "reject_movement_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Movement is append-only';
END;
$$;

CREATE TRIGGER "Movement_append_only"
BEFORE UPDATE OR DELETE OR TRUNCATE ON "Movement"
FOR EACH STATEMENT EXECUTE FUNCTION "reject_movement_change"();

ALTER TABLE "Movement" ENABLE ALWAYS TRIGGER "Movement_append_only";

-- Row-level security, as in 9a_inventory_categories_places: the API's user
-- reaches only the organization its transaction declared. A movement is added
-- and read; an assignment is added, and the only thing that changes in one is
-- the movement that closes it.
GRANT SELECT, INSERT ON "Movement" TO fireguard_app;
GRANT SELECT, INSERT, UPDATE ("closedById") ON "Assignment" TO fireguard_app;

ALTER TABLE "Movement" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "Movement" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());

ALTER TABLE "Assignment" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "Assignment" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());

COMMIT;
