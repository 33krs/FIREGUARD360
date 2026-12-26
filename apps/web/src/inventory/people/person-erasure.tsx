import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Button } from "#components/ui/button";
import { Problem } from "../../components/problem.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { erasePerson, inventoryKey } from "../inventory-store.ts";
import { erasureProblem } from "../messages.ts";
import { erasureBlock, type Person } from "./person.ts";

/** Erasing a person's name and RUT, after a question: it cannot be undone. */
export function PersonErasure({
  person,
  held,
}: {
  person: Person;
  /** How many assets they hold now. */
  held: number;
}) {
  const client = useQueryClient();
  const { accountId, organization } = useOrganization();
  const [asking, setAsking] = useState(false);
  // Set at once, unlike the state of the mutation: a double click sends once.
  const sending = useRef(false);
  const erase = useMutation({
    mutationFn: () =>
      erasePerson(client, organization.id, {
        account: accountId,
        personId: person.id,
      }),
    // Whatever happened, what the server holds now is what is shown.
    onSettled: () => {
      sending.current = false;
      void client.invalidateQueries({
        queryKey: inventoryKey(organization.id),
      });
    },
  });
  const blocked = erasureBlock(person, held);

  function send() {
    if (sending.current) return;
    sending.current = true;
    erase.mutate();
  }

  return (
    <section
      aria-labelledby="erasure-title"
      className="flex flex-col items-start gap-3"
    >
      <h2 id="erasure-title" className="font-medium">
        Datos personales
      </h2>
      {blocked ? (
        <p className="text-sm text-muted-foreground">{blocked}</p>
      ) : !asking ? (
        <Button
          variant="outline"
          className="h-10"
          onClick={() => setAsking(true)}
        >
          Eliminar datos personales
        </Button>
      ) : (
        <div
          role="group"
          aria-labelledby="erasure-warning"
          className="flex flex-col gap-2"
        >
          <p id="erasure-warning" className="text-sm">
            ¿Eliminar el nombre y el RUT de {person.name}? En el historial
            quedará como «Persona eliminada». No se puede deshacer.
          </p>
          {erase.error && <Problem message={erasureProblem(erase.error)} />}
          <div className="flex flex-wrap gap-2">
            {/* Stays focusable while sending, to keep the keyboard's place. */}
            <Button
              variant="destructive"
              className="h-10"
              onClick={send}
              disabled={erase.isPending}
              focusableWhenDisabled
            >
              {erase.isPending ? "Eliminando…" : "Sí, eliminar los datos"}
            </Button>
            {/* The safe answer has the focus. */}
            <Button
              autoFocus
              variant="outline"
              className="h-10"
              onClick={() => {
                erase.reset();
                setAsking(false);
              }}
              disabled={erase.isPending}
            >
              Cancelar
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
