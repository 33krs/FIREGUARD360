import { Badge } from "#components/ui/badge";
import { stateLabel } from "./asset.ts";

const VARIANTS = new Map<string, "default" | "secondary">([
  ["OPERATIVO", "default"],
  ["EN_MANTENCION", "secondary"],
]);

export function AssetStateBadge({ state }: { state: string }) {
  return (
    <Badge variant={VARIANTS.get(state) ?? "outline"}>
      {stateLabel(state)}
    </Badge>
  );
}
