// The public interface of the inventario module.
export {
  AssetDecommissioned,
  AssetNotFound,
  ContainerNotFound,
  InvalidAsset,
  NotACart,
  NotContainable,
  createAssets,
  findAssetsByCode,
  listAssetsToExport,
  moveAsset,
  onceMoreIfTaken,
  readAsset,
  readAssetLabels,
  readAssetPlacement,
  readAssetsWithTokens,
  type AssetLocation,
  type AssetPlacement,
  type AssetToExport,
  type NewAsset,
} from "./aplicacion/assets";
export { listAssetValues, readAssetValues } from "./aplicacion/asset-values";
export { readCategoryKeys } from "./aplicacion/categories";
export {
  listAssetsForLabels,
  type LabelSelection,
} from "./aplicacion/label-assets";
export { seedStartingCategories } from "./aplicacion/starting-categories";
// The rules of an asset's values, for who checks several before creating them.
export { amountsAgree, assetCodeKey, assetValues } from "./dominio/asset";
export { canHold, isCartGroup, isContainable } from "./dominio/cart";
export { AssetModule } from "./http/asset-module";
export { CategoryModule } from "./http/category-module";
export { PhotoModule } from "./http/photo-module";
export { readObjectStorageSettings } from "./infraestructura/object-storage-settings";
