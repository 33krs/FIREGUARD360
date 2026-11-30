import { Button } from "#components/ui/button";
import { Problem } from "../components/problem.tsx";
import { loadProblem } from "./messages.ts";

/** As much of a query as is needed to say how reading went. */
interface Reading {
  isError: boolean;
  isFetching: boolean;
  error: unknown;
  refetch: () => unknown;
}

/** A failed read, with a way to try again. What was read before stays. */
export function LoadProblem({ queries }: { queries: Reading[] }) {
  const failed = queries.filter((query) => query.isError);
  if (!failed.length) return null;
  return (
    <div className="flex flex-col items-start gap-2">
      <Problem message={loadProblem(failed[0].error)} />
      <Button
        variant="outline"
        className="h-10"
        onClick={() => failed.forEach((query) => void query.refetch())}
        disabled={failed.some((query) => query.isFetching)}
        focusableWhenDisabled
      >
        Volver a cargar
      </Button>
    </div>
  );
}

/** Where a screen goes until what it needs has been read. */
export function Pending({ queries }: { queries: Reading[] }) {
  if (queries.some((query) => query.isError))
    return <LoadProblem queries={queries} />;
  return <p role="status">Cargando…</p>;
}
