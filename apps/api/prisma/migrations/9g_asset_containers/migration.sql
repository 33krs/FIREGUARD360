-- Carts: an asset may be inside another, a cart, instead of in a place. What is
-- inside has no place of its own: it is where the cart is, so moving the cart
-- moves it. One level only, and the database holds the rules by itself.
-- All of it or nothing: Prisma does not run a migration in a transaction.
BEGIN;

ALTER TABLE "Asset" ADD COLUMN "containerId" UUID;
ALTER TABLE "Asset" ALTER COLUMN "placeId" DROP NOT NULL;

-- The foreign key includes the organization, as the others do, so a cart is of
-- the same organization; that needs the pair to be unique.
CREATE UNIQUE INDEX "Asset_organizationId_id_key" ON "Asset"("organizationId", "id");
CREATE INDEX "Asset_organizationId_containerId_idx" ON "Asset"("organizationId", "containerId");

ALTER TABLE "Asset"
  ADD CONSTRAINT "Asset_organizationId_containerId_fkey"
    FOREIGN KEY ("organizationId", "containerId")
    REFERENCES "Asset"("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- In a place or inside a cart, never both and never neither. Every asset that
-- exists has a place, so no row breaks it.
ALTER TABLE "Asset"
  ADD CONSTRAINT "Asset_place_or_container_check"
    CHECK (("placeId" IS NULL) <> ("containerId" IS NULL));

-- A baja is for good, so what is retired is not left inside a cart: the baja
-- takes it out, to the cart's place, in the same change.
ALTER TABLE "Asset"
  ADD CONSTRAINT "Asset_retired_not_in_cart_check"
    CHECK ("state" <> 'DE_BAJA' OR "containerId" IS NULL);

-- The rules that look at other rows, as the application checks them with the
-- organization locked. These do not lock: they are for what reaches the table
-- another way. A cart is a live Material Mayor asset, and what is inside is not
-- Material Mayor, which is also why a cart is never inside another cart. A cart
-- that has contents stays a cart: it is not retired, deleted or of another group.
CREATE FUNCTION "check_asset_container"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  own_group "AssetGroup";
  holder RECORD;
BEGIN
  SELECT c."group" INTO own_group FROM "Category" c
    WHERE c."organizationId" = NEW."organizationId" AND c."id" = NEW."categoryId";

  IF NEW."containerId" IS NOT NULL THEN
    IF own_group = 'MaterialMayor' THEN
      RAISE EXCEPTION 'An asset of Material Mayor cannot be inside a cart';
    END IF;
    SELECT a."state" AS "state", a."deletedAt" AS "deletedAt", c."group" AS "group"
      INTO holder
      FROM "Asset" a
      JOIN "Category" c ON c."organizationId" = a."organizationId" AND c."id" = a."categoryId"
      WHERE a."organizationId" = NEW."organizationId" AND a."id" = NEW."containerId";
    IF NOT FOUND OR holder."group" <> 'MaterialMayor'
       OR holder."deletedAt" IS NOT NULL OR holder."state" = 'DE_BAJA' THEN
      RAISE EXCEPTION 'An asset can only be inside a cart that is a live Material Mayor asset';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE'
     AND (own_group <> 'MaterialMayor' OR NEW."state" = 'DE_BAJA' OR NEW."deletedAt" IS NOT NULL)
     AND EXISTS (
       SELECT 1 FROM "Asset" a
       WHERE a."organizationId" = NEW."organizationId"
         AND a."containerId" = NEW."id" AND a."deletedAt" IS NULL
     ) THEN
    RAISE EXCEPTION 'An asset with contents cannot stop being a cart, be retired or be deleted';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Asset_container_rules"
BEFORE INSERT OR UPDATE OF "containerId", "categoryId", "state", "deletedAt" ON "Asset"
FOR EACH ROW EXECUTE FUNCTION "check_asset_container"();

ALTER TABLE "Asset" ENABLE ALWAYS TRIGGER "Asset_container_rules";

-- The group of a category is what makes its assets carts or contents, so it
-- cannot change under them: not out of Material Mayor while its carts hold
-- something, and not into it while its assets are inside a cart.
CREATE FUNCTION "check_category_group_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."group" = 'MaterialMayor' AND EXISTS (
    SELECT 1 FROM "Asset" a
    WHERE a."organizationId" = NEW."organizationId" AND a."categoryId" = NEW."id"
      AND a."containerId" IS NOT NULL AND a."deletedAt" IS NULL
  ) THEN
    RAISE EXCEPTION 'A category of assets inside carts cannot be Material Mayor';
  END IF;
  IF NEW."group" <> 'MaterialMayor' AND EXISTS (
    SELECT 1 FROM "Asset" cart
    WHERE cart."organizationId" = NEW."organizationId" AND cart."categoryId" = NEW."id"
      AND cart."deletedAt" IS NULL
      AND EXISTS (
        SELECT 1 FROM "Asset" content
        WHERE content."organizationId" = cart."organizationId"
          AND content."containerId" = cart."id" AND content."deletedAt" IS NULL
      )
  ) THEN
    RAISE EXCEPTION 'A category of carts with contents must stay Material Mayor';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Category_group_keeps_carts"
BEFORE UPDATE OF "group" ON "Category"
FOR EACH ROW WHEN (OLD."group" IS DISTINCT FROM NEW."group")
EXECUTE FUNCTION "check_category_group_change"();

ALTER TABLE "Category" ENABLE ALWAYS TRIGGER "Category_group_keeps_carts";

-- As the other columns the API changes; see 9b_inventory_assets. Moving an asset
-- into a cart and out of it is an ordinary change.
GRANT UPDATE ("containerId") ON "Asset" TO fireguard_app;

COMMIT;
