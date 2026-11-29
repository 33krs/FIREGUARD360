-- CreateEnum
CREATE TYPE "AssetGroup" AS ENUM ('MaterialMayor', 'MaterialMenor', 'EppEra');

-- CreateTable
CREATE TABLE "Category" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "group" "AssetGroup" NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,

    CONSTRAINT "Category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Place" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "parentId" UUID,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,

    CONSTRAINT "Place_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Category_organizationId_nameKey_key" ON "Category"("organizationId", "nameKey");

-- CreateIndex
CREATE UNIQUE INDEX "Place_organizationId_id_key" ON "Place"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Place_organizationId_parentId_nameKey_key" ON "Place"("organizationId", "parentId", "nameKey");

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Place" ADD CONSTRAINT "Place_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Place" ADD CONSTRAINT "Place_organizationId_parentId_fkey" FOREIGN KEY ("organizationId", "parentId") REFERENCES "Place"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Roots have no parent, and a null never collides in the index above, so the
-- names of an organization's roots get an index of their own.
CREATE UNIQUE INDEX "Place_root_name_key" ON "Place"("organizationId", "nameKey")
  WHERE "parentId" IS NULL;

-- The starting list of every organization that exists now. Organizations
-- created later get it from the operator command, in the same transaction.
-- These names are already as the application stores them (composed, with single
-- spaces) and their capitals are all ASCII, so the database's "lower" gives the
-- key the application computes (common/display-name), in any locale.
INSERT INTO "Category" ("id", "organizationId", "group", "name", "nameKey")
SELECT gen_random_uuid(), o."id", c."group", c."name", lower(c."name")
FROM "Organization" o
CROSS JOIN (VALUES
  ('MaterialMayor'::"AssetGroup", 'Carro bomba'),
  ('MaterialMayor', 'Carro escala'),
  ('MaterialMayor', 'Unidad de rescate'),
  ('MaterialMayor', 'Vehículo'),
  ('MaterialMenor', 'Pitón'),
  ('MaterialMenor', 'Manguera'),
  ('MaterialMenor', 'Motobomba'),
  ('MaterialMenor', 'Generador'),
  ('EppEra', 'ERA'),
  ('EppEra', 'Cilindro'),
  ('EppEra', 'Máscara'),
  ('EppEra', 'Casco'),
  ('EppEra', 'Uniforme estructural')
) AS c("group", "name");

-- Row-level security, as in 9_row_level_security: the API's user reaches only
-- the organization its transaction declared. Nothing here is ever deleted, and
-- a row never changes organization (or id), so those columns cannot be updated.
GRANT SELECT, INSERT, UPDATE ("group", "name", "nameKey") ON "Category" TO fireguard_app;
GRANT SELECT, INSERT, UPDATE ("parentId", "name", "nameKey") ON "Place" TO fireguard_app;

ALTER TABLE "Category" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "Category" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());

ALTER TABLE "Place" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "Place" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());
