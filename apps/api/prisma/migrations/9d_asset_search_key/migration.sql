-- What a search of the assets looks in: the code, the name and the serial number
-- folded as the application folds them (inventario/dominio/asset-list), which is
-- lower case without accents. For the assets that already exist it is written
-- here with the usual Spanish letters; any other letter is folded the next time
-- the asset is saved.
--
-- The default stays, so that an API still running that adds an asset meanwhile
-- does not fail: its asset is found by its code once it is saved again.
-- All of it or nothing: Prisma does not run a migration in a transaction.
BEGIN;

ALTER TABLE "Asset" ADD COLUMN "searchKey" TEXT NOT NULL DEFAULT '';

UPDATE "Asset" SET "searchKey" = lower(translate(
  concat_ws(' ', "code", "name", "serialNumber"),
  'áàäâéèëêíìïîóòöôúùüûñÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛÑ',
  'aaaaeeeeiiiioooouuuunAAAAEEEEIIIIOOOOUUUUN'
));

-- As the other columns the API changes; see 9b_inventory_assets.
GRANT UPDATE ("searchKey") ON "Asset" TO fireguard_app;

COMMIT;
