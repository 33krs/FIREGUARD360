-- The photos of an asset: five at most, one of them the main one. The image is
-- in the object storage under a key made from the three identifiers, so a row
-- carries no address and can never name another organization's object.
-- All of it or nothing: Prisma does not run a migration in a transaction.
BEGIN;

-- CreateTable
CREATE TABLE "AssetPhoto" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "slot" INTEGER NOT NULL,
    "main" BOOLEAN NOT NULL DEFAULT false,
    -- The moment of the insert, not of its transaction's start: the oldest
    -- photo is the one that was written first.
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),

    CONSTRAINT "AssetPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AssetPhoto_organizationId_assetId_slot_key" ON "AssetPhoto"("organizationId", "assetId", "slot");

-- AddForeignKey
ALTER TABLE "AssetPhoto" ADD CONSTRAINT "AssetPhoto_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetPhoto" ADD CONSTRAINT "AssetPhoto_organizationId_assetId_fkey" FOREIGN KEY ("organizationId", "assetId") REFERENCES "Asset"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Each photo takes a slot from 0 to 4, and the index above makes it unique per
-- asset: that is the limit of five, whatever writes the row.
ALTER TABLE "AssetPhoto"
  ADD CONSTRAINT "AssetPhoto_slot_check" CHECK ("slot" BETWEEN 0 AND 4);

-- One main photo per asset at most. Prisma cannot declare a partial index.
CREATE UNIQUE INDEX "AssetPhoto_organizationId_assetId_main_key" ON "AssetPhoto"("organizationId", "assetId") WHERE "main";

-- Row-level security, as in 9a_inventory_categories_places: the API's user
-- reaches only the organization its transaction declared. A photo is added and
-- removed, and the only thing that changes in one is whether it is the main one.
GRANT SELECT, INSERT, DELETE, UPDATE ("main") ON "AssetPhoto" TO fireguard_app;

ALTER TABLE "AssetPhoto" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "AssetPhoto" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());

COMMIT;
