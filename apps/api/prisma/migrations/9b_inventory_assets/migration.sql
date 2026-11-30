-- An asset now needs a category, a place and a state, which an existing row
-- would not have. No route ever created one, so rather than invent them this
-- stops before changing anything.
DO $$
BEGIN
  IF EXISTS (SELECT FROM "Asset") THEN
    RAISE EXCEPTION 'Migration 9b_inventory_assets cannot run: "Asset" has rows without a category, a place or a state. Nothing was changed. Remove those rows, mark the migration as rolled back (prisma migrate resolve --rolled-back 9b_inventory_assets) and migrate again.';
  END IF;
END
$$;

-- CreateEnum
CREATE TYPE "AssetState" AS ENUM ('OPERATIVO', 'EN_MANTENCION', 'DE_BAJA');

-- DropIndex
DROP INDEX "Asset_organizationId_code_key";

-- AlterTable
ALTER TABLE "Asset" ADD COLUMN     "acquisitionDate" DATE,
ADD COLUMN     "brand" TEXT,
ADD COLUMN     "categoryId" UUID NOT NULL,
ADD COLUMN     "codeKey" TEXT NOT NULL,
ADD COLUMN     "cost" BIGINT,
ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "expiryDate" DATE,
ADD COLUMN     "model" TEXT,
ADD COLUMN     "placeId" UUID NOT NULL,
ADD COLUMN     "residualValue" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "serialNumber" TEXT,
ADD COLUMN     "state" "AssetState" NOT NULL,
ADD COLUMN     "usefulLifeMonths" INTEGER;

-- CreateIndex
CREATE UNIQUE INDEX "Category_organizationId_id_key" ON "Category"("organizationId", "id");

-- AddForeignKey
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_organizationId_categoryId_fkey" FOREIGN KEY ("organizationId", "categoryId") REFERENCES "Category"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Asset" ADD CONSTRAINT "Asset_organizationId_placeId_fkey" FOREIGN KEY ("organizationId", "placeId") REFERENCES "Place"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One code per organization among the assets not deleted, so the code of one
-- registered by mistake can be used again.
CREATE UNIQUE INDEX "Asset_organizationId_codeKey_key" ON "Asset"("organizationId", "codeKey")
  WHERE "deletedAt" IS NULL;

-- Whole pesos. The residual value is at most the cost, and 0 without one.
ALTER TABLE "Asset"
  ADD CONSTRAINT "Asset_cost_check"
    CHECK ("cost" BETWEEN 0 AND 999999999999),
  ADD CONSTRAINT "Asset_residualValue_check"
    CHECK ("residualValue" >= 0 AND
      ("residualValue" = 0 OR ("cost" IS NOT NULL AND "residualValue" <= "cost"))),
  ADD CONSTRAINT "Asset_usefulLifeMonths_check"
    CHECK ("usefulLifeMonths" > 0);

-- As the other inventory tables: nothing is removed, and a row never changes its
-- id, organization or day of registration. 9_row_level_security granted more
-- while no route existed; its policy on "Asset" stays.
REVOKE UPDATE, DELETE ON "Asset" FROM fireguard_app;
GRANT UPDATE ("code", "codeKey", "name", "categoryId", "placeId", "state",
  "brand", "model", "serialNumber", "acquisitionDate", "expiryDate", "cost",
  "residualValue", "usefulLifeMonths", "deletedAt") ON "Asset" TO fireguard_app;

-- A session lists its account's organizations before entering any of them. Only
-- their identifiers leave here; each is then read under row-level security.
CREATE FUNCTION "organizations_of_account"(account_id uuid)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT "organizationId" FROM "User" WHERE "accountId" = account_id
$$;

REVOKE ALL ON FUNCTION "organizations_of_account"(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "organizations_of_account"(uuid) TO fireguard_app;
