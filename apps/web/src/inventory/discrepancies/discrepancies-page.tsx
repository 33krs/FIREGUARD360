import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";
import { Link } from "react-router";
import { Button } from "#components/ui/button";
import { Problem } from "../../components/problem.tsx";
import { answerText } from "../../maintenance/inspection.ts";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { formatDay } from "../assets/asset.ts";
import {
  discrepanciesQuery,
  inventoryKey,
  reviewDiscrepancy,
} from "../inventory-store.ts";
import { LoadProblem, Pending } from "../load-state.tsx";
import { reviewProblem } from "../messages.ts";
import { formatMoment } from "../movements/movement.ts";
import { PageHeading } from "../page.tsx";
import {
  authorText,
  reasonText,
  titleText,
  type Discrepancy,
} from "./discrepancy.ts";

/** One that could not be applied: what was asked, and marking it as reviewed. */
function Entry({ entry }: { entry: Discrepancy }) {
  const client = useQueryClient();
  const { accountId, organization, paths } = useOrganization();
  // Set at once, unlike the state of the mutation: a double click sends once.
  const sending = useRef(false);
  const review = useMutation({
    mutationFn: () =>
      reviewDiscrepancy(client, organization.id, {
        account: accountId,
        id: entry.id,
      }),
    onSettled: () => {
      sending.current = false;
      void client.invalidateQueries({
        queryKey: inventoryKey(organization.id),
      });
    },
  });
  const { asset, asked } = entry;
  const name = `${asset.code} — ${asset.name}`;
  const details = [
    ["Se hizo", formatMoment(entry.occurredAt)],
    ["Llegó", formatMoment(entry.receivedAt)],
    ["Lo registró", authorText(entry.by)],
    ["Para", asked.person],
    ["Destino", asked.destination],
    ["Debía volver", asked.dueOn && formatDay(asked.dueOn)],
    ["Nota", asked.note],
  ];

  function send() {
    if (sending.current) return;
    sending.current = true;
    review.mutate();
  }

  return (
    <li className="flex flex-col items-start gap-2 p-3">
      <h2 className="font-medium wrap-anywhere">
        {titleText(entry.kind)}:{" "}
        <Link
          to={paths.asset(asset.id)}
          className="underline underline-offset-4"
        >
          {name}
        </Link>
      </h2>
      <p>{reasonText(entry.reason)}</p>
      <dl className="flex flex-col gap-1 text-sm">
        {details.map(
          ([term, value]) =>
            value && (
              <div key={term} className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">{term}</dt>
                <dd className="wrap-anywhere">{value}</dd>
              </div>
            ),
        )}
      </dl>
      {asked.results && (
        <ul className="flex flex-col gap-1 text-sm">
          {asked.results.map((result, index) => (
            <li key={index} className="wrap-anywhere">
              <span className="font-medium">{answerText(result.answer)}</span>:{" "}
              {result.text ?? `Ítem ${index + 1}`}
              {result.note && <> — {result.note}</>}
            </li>
          ))}
        </ul>
      )}
      {review.error && <Problem message={reviewProblem(review.error)} />}
      {/* Stays focusable while sending, to keep the keyboard's place. */}
      <Button
        variant="outline"
        className="h-10"
        onClick={send}
        disabled={review.isPending}
        focusableWhenDisabled
      >
        {review.isPending ? "Marcando…" : "Marcar como revisada"}
        <span className="sr-only">
          : {titleText(entry.kind)} de {name}
        </span>
      </Button>
    </li>
  );
}

export function DiscrepanciesPage() {
  const { organization } = useOrganization();
  const list = useQuery(discrepanciesQuery(organization.id));
  return (
    <>
      <PageHeading title="Por revisar" />
      <p className="text-sm text-muted-foreground">
        Lo que se registró sin señal y no se pudo aplicar. Corrija a mano lo que
        haga falta y márquelo como revisado.
      </p>
      {!list.data ? (
        <Pending queries={[list]} />
      ) : (
        <>
          <LoadProblem queries={[list]} />
          {list.data.length ? (
            <ul className="w-full divide-y rounded-lg border">
              {list.data.map((entry) => (
                <Entry key={entry.id} entry={entry} />
              ))}
            </ul>
          ) : (
            <p>No hay nada por revisar.</p>
          )}
        </>
      )}
    </>
  );
}
