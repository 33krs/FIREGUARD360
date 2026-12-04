// The public interface of the inventario module.
export {
  AssetDecommissioned,
  AssetNotFound,
  ContainerNotFound,
  InvalidAsset,
  NotACart,
  NotContainable,
  moveAsset,
  readAssetLabels,
  readAssetPlacement,
  type AssetLocation,
  type AssetPlacement,
} from "./aplicacion/assets";
export {
  listAssetsForLabels,
  type LabelSelection,
} from "./aplicacion/label-assets";
export { seedStartingCategories } from "./aplicacion/starting-categories";
export { AssetModule } from "./http/asset-module";
export { CategoryModule } from "./http/category-module";
export { PhotoModule } from "./http/photo-module";
export { readObjectStorageSettings } from "./infraestructura/object-storage-settings";
