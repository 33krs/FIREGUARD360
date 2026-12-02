// What the pages of a list of assets share: how many are shown, the way to
// read one more page, and the way to try again when that read failed.
import type { UseInfiniteQueryResult } from "@tanstack/react-query";
import { Button } from "#components/ui/button";

/** How many assets are shown, and whether there are more. */
export const summary = (shown: number, more: boolean) =>
  more
    ? `Se muestran ${shown} activos; hay más.`
    : `${shown} ${shown === 1 ? "activo" : "activos"}.`;

type Pages = UseInfiniteQueryResult<unknown>;

/**
 * What went wrong while reading one more page is tried again as that page, and
 * not as the whole list.
 */
export const retrying = (pages: Pages) =>
  pages.isFetchNextPageError
    ? { ...pages, refetch: pages.fetchNextPage }
    : pages;

/** The way to read one more page, while there is one. */
export function LoadMore({ pages }: { pages: Pages }) {
  if (!pages.hasNextPage || pages.isFetchNextPageError) return null;
  return (
    <Button
      variant="outline"
      className="h-10 self-start"
      onClick={() => void pages.fetchNextPage()}
      disabled={pages.isFetchingNextPage}
      focusableWhenDisabled
    >
      {pages.isFetchingNextPage ? "Cargando…" : "Cargar más"}
    </Button>
  );
}
