import { Link } from "react-router";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#components/ui/table";
import { locationOf, NO_DATA, type Asset, type Container } from "./asset.ts";
import { AssetStateBadge } from "./asset-state-badge.tsx";
import { hasLabel } from "./labels.ts";

// Long codes and names wrap, and a phone shows the category and the place under
// the name, so the list never scrolls sideways.
const CELL = "align-top whitespace-normal wrap-anywhere";
const WIDE = "hidden sm:table-cell";

/** Which rows are marked, and how they are. */
export interface Choice {
  chosen: ReadonlySet<string>;
  /** Mark or unmark these, all together. */
  mark: (assetIds: string[], on: boolean) => void;
}

function Check({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    // As large as a finger, though the box is not.
    <label className="flex size-10 items-center justify-center">
      <input
        type="checkbox"
        className="size-5 accent-primary"
        aria-label={label}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

export function AssetTable({
  assets,
  categories,
  places,
  containers,
  to,
  choice,
}: {
  assets: Asset[];
  /** Names by identifier. */
  categories: Map<string, string>;
  /** Where each place is, by identifier. */
  places: Map<string, string>;
  /** The carts that hold some of the assets, by identifier. */
  containers: Map<string, Container>;
  to: (assetId: string) => string;
  /** Given when assets can be chosen, to print their labels. */
  choice?: Choice;
}) {
  const choosable = assets.filter(hasLabel).map(({ id }) => id);
  return (
    <Table aria-label="Activos">
      <TableHeader>
        <TableRow>
          {choice && (
            <TableHead className="w-10 p-0">
              {choosable.length > 0 && (
                <Check
                  label="Elegir todos los que se muestran"
                  checked={choosable.every((id) => choice.chosen.has(id))}
                  onChange={(on) => choice.mark(choosable, on)}
                />
              )}
            </TableHead>
          )}
          <TableHead>Código</TableHead>
          <TableHead>Nombre</TableHead>
          <TableHead className={WIDE}>Categoría</TableHead>
          <TableHead className={WIDE}>Lugar</TableHead>
          <TableHead>Estado</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {assets.map((asset) => {
          const category = categories.get(asset.categoryId) ?? NO_DATA;
          const place = locationOf(asset, places, containers);
          return (
            <TableRow key={asset.id}>
              {choice && (
                <TableCell className="p-0 align-top">
                  {hasLabel(asset) && (
                    <Check
                      label={`Elegir ${asset.code}`}
                      checked={choice.chosen.has(asset.id)}
                      onChange={(on) => choice.mark([asset.id], on)}
                    />
                  )}
                </TableCell>
              )}
              <TableCell className={CELL}>
                <Link
                  to={to(asset.id)}
                  // Wide enough that a usual code is not broken at its hyphen.
                  className="inline-block min-w-18 font-medium underline underline-offset-4"
                >
                  {asset.code}
                </Link>
              </TableCell>
              <TableCell className={CELL}>
                {asset.name}
                <span className="block text-muted-foreground sm:hidden">
                  {category} · {place}
                </span>
              </TableCell>
              <TableCell className={`${CELL} ${WIDE}`}>{category}</TableCell>
              <TableCell className={`${CELL} ${WIDE}`}>{place}</TableCell>
              <TableCell className="align-top">
                <AssetStateBadge state={asset.state} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
