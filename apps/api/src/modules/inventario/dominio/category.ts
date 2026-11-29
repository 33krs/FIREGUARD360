import { displayName, displayNameKey } from "../../../common/display-name";

/** The three fixed groups. The database enum `AssetGroup` holds the same ones. */
export const ASSET_GROUPS = {
  MaterialMayor: "MaterialMayor",
  MaterialMenor: "MaterialMenor",
  EppEra: "EppEra",
} as const;

export type AssetGroupName = (typeof ASSET_GROUPS)[keyof typeof ASSET_GROUPS];

export function isAssetGroup(value: unknown): value is AssetGroupName {
  return typeof value === "string" && Object.hasOwn(ASSET_GROUPS, value);
}

/** A category's name follows the rule shared by the whole inventory. */
export const categoryName = displayName;
export const categoryNameKey = displayNameKey;

interface StartingCategory {
  group: AssetGroupName;
  name: string;
}

const of = (group: AssetGroupName, ...names: string[]): StartingCategory[] =>
  names.map((name) => ({ group, name }));

/**
 * What every organization starts with; each can rename, regroup or add. The
 * migration that created the table gave the same list to those that existed.
 */
export const STARTING_CATEGORIES: readonly StartingCategory[] = [
  ...of(
    ASSET_GROUPS.MaterialMayor,
    "Carro bomba",
    "Carro escala",
    "Unidad de rescate",
    "Vehículo",
  ),
  ...of(
    ASSET_GROUPS.MaterialMenor,
    "Pitón",
    "Manguera",
    "Motobomba",
    "Generador",
  ),
  ...of(
    ASSET_GROUPS.EppEra,
    "ERA",
    "Cilindro",
    "Máscara",
    "Casco",
    "Uniforme estructural",
  ),
];
