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

// Long codes and names wrap, and a phone shows the category and the place under
// the name, so the list never scrolls sideways.
const CELL = "align-top whitespace-normal wrap-anywhere";
const WIDE = "hidden sm:table-cell";

export function AssetTable({
  assets,
  categories,
  places,
  containers,
  to,
}: {
  assets: Asset[];
  /** Names by identifier. */
  categories: Map<string, string>;
  /** Where each place is, by identifier. */
  places: Map<string, string>;
  /** The carts that hold some of the assets, by identifier. */
  containers: Map<string, Container>;
  to: (assetId: string) => string;
}) {
  return (
    <Table aria-label="Activos">
      <TableHeader>
        <TableRow>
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
