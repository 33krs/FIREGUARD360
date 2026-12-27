import {
  dayOf,
  matchPeople,
  readAssignment,
  rutLabel,
  type Person,
} from "@fireguard/shared";
import { useState } from "react";
import { Text } from "react-native";
import { loadPeople, recordMovement, typedDay } from "../../../asset/field.ts";
import { NotRead, useAssetRead } from "../../../components/asset-read.tsx";
import { CopyFrom } from "../../../components/copy-notice.tsx";
import { Choices, TextField } from "../../../components/fields.tsx";
import { Recorded, useRecording } from "../../../components/recording.tsx";
import { Button, Message, Screen, styles } from "../../../components/ui.tsx";
import type { Outcome } from "../../../offline/sender.ts";
import { movementProblem, outcomeSaid } from "../../../session/messages.ts";

export default function Assign() {
  const { organizationId, assetId, record, read, retry } =
    useAssetRead(loadPeople);
  if (!read || "problem" in read)
    return <NotRead problem={read?.problem} retry={retry} />;
  if (!read.value.length)
    return (
      <Message>
        No hay personas activas a quienes asignarlo. Una persona inactiva no
        recibe material nuevo.
      </Message>
    );
  return (
    <CopyFrom value={read.from}>
      <AssignForm
        people={read.value}
        organizationId={organizationId}
        assetId={assetId}
        record={(body) => recordMovement(record, organizationId, assetId, body)}
      />
    </CopyFrom>
  );
}

function AssignForm({
  people,
  organizationId,
  assetId,
  record,
}: {
  people: Person[];
  organizationId: string;
  assetId: string;
  record: (body: Record<string, unknown>) => Promise<Outcome>;
}) {
  const [search, setSearch] = useState("");
  const [personId, setPersonId] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const { errors, sending, done, submit } = useRecording(record, (error) =>
    setProblem(movementProblem(error, "assignment")),
  );
  if (done)
    return (
      <Recorded
        said={outcomeSaid(done.result, () => "Se registró la asignación.")}
        organizationId={organizationId}
        assetId={assetId}
      />
    );

  // The one chosen stays in sight whatever is searched.
  const shown = matchPeople(people, search);
  const chosen = people.find(({ id }) => id === personId);
  if (chosen && !shown.includes(chosen)) shown.unshift(chosen);

  function register() {
    setProblem(null);
    const due = typedDay(dueOn);
    const typed: Record<string, string> = { personId, dueOn: due.day, note };
    void submit(
      readAssignment(
        (field) => typed[field] ?? "",
        new Set(due.partial ? ["dueOn"] : []),
        dayOf(new Date()),
      ),
    );
  }

  return (
    <Screen>
      <Text style={styles.paragraph}>
        El activo queda a cargo de la persona, en el lugar donde está, hasta que
        se devuelva. Mientras tanto no se puede trasladar ni dar de baja.
      </Text>
      <TextField
        label="Buscar por nombre o RUT"
        value={search}
        onChange={setSearch}
      />
      <Choices
        label="Persona"
        error={errors.personId}
        choices={shown.map(({ id, name, rut }) => ({
          value: id,
          label: `${name} (${rutLabel(rut)})`,
        }))}
        selected={personId}
        onSelect={setPersonId}
      />
      <TextField
        label="Fecha de devolución"
        hint="Opcional, en formato DD-MM-AAAA. No puede ser anterior a hoy."
        keyboardType="numbers-and-punctuation"
        error={errors.dueOn}
        value={dueOn}
        onChange={setDueOn}
      />
      <TextField
        label="Nota"
        hint="Opcional. Hasta 500 caracteres. No escriba nombres ni RUT: queda en el historial y no se puede borrar."
        multiline
        error={errors.note}
        value={note}
        onChange={setNote}
      />
      {Object.keys(errors).length > 0 && (
        <Text accessibilityRole="alert" style={styles.problem}>
          No se registró el movimiento. Revise los campos marcados.
        </Text>
      )}
      {problem && (
        <Text accessibilityRole="alert" style={styles.problem}>
          {problem}
        </Text>
      )}
      <Button
        title={sending ? "Registrando…" : "Registrar asignación"}
        disabled={sending}
        onPress={register}
      />
    </Screen>
  );
}
