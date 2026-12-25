/** The names of a place, from the outermost; none for what is not a place. */
export function placePaths(
  places: readonly { id: string; name: string; parentId: string | null }[],
): (placeId: string | null) => string[] {
  const byId = new Map(places.map((place) => [place.id, place]));
  const pathOf = (placeId: string | null): string[] => {
    const place = placeId ? byId.get(placeId) : undefined;
    return place ? [...pathOf(place.parentId), place.name] : [];
  };
  return pathOf;
}
