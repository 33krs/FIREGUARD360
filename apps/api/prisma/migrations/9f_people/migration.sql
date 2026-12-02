-- The people who receive material, with or without an account. A member is
-- referenced with its organization, as a place's parent is, so the key of the
-- other organization's member can never be written here.

-- CreateTable
CREATE TABLE "Person" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "rut" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "userId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Person_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_organizationId_id_key" ON "User"("organizationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Person_organizationId_rut_key" ON "Person"("organizationId", "rut");

-- CreateIndex
CREATE UNIQUE INDEX "Person_organizationId_userId_key" ON "Person"("organizationId", "userId");

-- AddForeignKey
ALTER TABLE "Person" ADD CONSTRAINT "Person_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Person" ADD CONSTRAINT "Person_organizationId_userId_fkey" FOREIGN KEY ("organizationId", "userId") REFERENCES "User"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The RUT as the application keeps it (common/chilean-rut): digits without a
-- leading zero, a hyphen and a digit or an upper case K. The check digit is the
-- application's to verify.
ALTER TABLE "Person"
  ADD CONSTRAINT "Person_rut_check"
    CHECK ("rut" ~ '^[1-9][0-9]{0,7}-[0-9K]$');

-- Row-level security, as in 9a_inventory_categories_places: the API's user
-- reaches only the organization its transaction declared. A person is never
-- deleted, and a row never changes organization, id or day of registration, so
-- those columns cannot be updated.
GRANT SELECT, INSERT, UPDATE ("name", "nameKey", "rut", "active", "userId") ON "Person" TO fireguard_app;

ALTER TABLE "Person" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "organization_isolation" ON "Person" TO fireguard_app
  USING ("organizationId" = "current_organization"())
  WITH CHECK ("organizationId" = "current_organization"());
