-- A baja: the day an asset was retired and why. It is for good, so the database
-- also refuses what the API already does not do: change an asset after its baja.
-- All of it or nothing: Prisma does not run a migration in a transaction.
BEGIN;

ALTER TABLE "Asset"
  ADD COLUMN "decommissionedOn" DATE,
  ADD COLUMN "decommissionReason" TEXT;

-- Both or neither, and only for a DE_BAJA asset; the reason is one to 500
-- characters, and the day is not before the asset was acquired.
ALTER TABLE "Asset"
  ADD CONSTRAINT "Asset_decommission_check" CHECK (
    ("decommissionedOn" IS NULL) = ("decommissionReason" IS NULL)
    AND ("decommissionedOn" IS NULL OR "state" = 'DE_BAJA')
    AND ("decommissionReason" IS NULL
      OR char_length("decommissionReason") BETWEEN 1 AND 500)
    AND ("decommissionedOn" IS NULL OR "acquisitionDate" IS NULL
      OR "decommissionedOn" >= "acquisitionDate")
  );

-- A DE_BAJA asset has its day and reason. NOT VALID: the API never set DE_BAJA
-- before this, so no row is expected to break it, but one written by hand must
-- not stop the migration; it still applies to every row written from now on.
ALTER TABLE "Asset"
  ADD CONSTRAINT "Asset_decommissioned_has_reason_check"
    CHECK ("state" <> 'DE_BAJA' OR "decommissionedOn" IS NOT NULL) NOT VALID;

-- Nothing about an asset changes once it is DE_BAJA, not even by hand with the
-- API's own role. Deleting it is a change, too: it was not registered by mistake.
CREATE FUNCTION "reject_decommissioned_asset_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A decommissioned asset cannot be changed';
END;
$$;

CREATE TRIGGER "Asset_decommissioned_is_final"
BEFORE UPDATE ON "Asset"
FOR EACH ROW WHEN (OLD."state" = 'DE_BAJA')
EXECUTE FUNCTION "reject_decommissioned_asset_change"();

ALTER TABLE "Asset" ENABLE ALWAYS TRIGGER "Asset_decommissioned_is_final";

-- As the other columns the API changes; see 9b_inventory_assets.
GRANT UPDATE ("decommissionedOn", "decommissionReason") ON "Asset" TO fireguard_app;

COMMIT;
