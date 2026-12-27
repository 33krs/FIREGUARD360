import { readReturn } from "@fireguard/shared";
import { useState } from "react";
import { Text } from "react-native";
import {
  loadDestinations,
  recordMovement,
  type Destinations,
} from "../../../asset/field.ts";
import { NotRead, useAssetRead } from "../../../components/asset-read.tsx";
import { CopyFrom } from "../../../components/copy-notice.tsx";
import { Choices, TextField } from "../../../components/fields.tsx";
import { Recorded, useRecording } from "../../../components/recording.tsx";
import { Button, Screen, styles } from "../../../components/ui.tsx";
import type { Outcome } from "../../../offline/sender.ts";
import { movementProblem, outcomeSaid } from "../../../session/messages.ts";

export default function Return() {
  const { organizationId, assetId, record, read, retry } =
    useAssetRead(loadDestinations);
  if (!read || "problem" in read)
    return <NotRead problem={read?.problem} retry={retry} />;
  return (
    <CopyFrom value={read.from}>
      <ReturnForm
        {...read.value}
        organizationId={organizationId}
        assetId={assetId}
        record={(body) => recordMovement(record, organizationId, assetId, body)}
      />
    </CopyFrom>
  );
}

function ReturnForm({
  places,
  carts,
  cartsAllowed,
  organizationId,
  assetId,
  record,
}: Destinations & {
  organizationId: string;
  assetId: string;
  record: (body: Record<string, unknown>) => Promise<Outcome>;
}) {
  const [location, setLocation] = useState("kept");
  const [placeId, setPlaceId] = useState("");
  const [containerId, setContainerId] = useState("");
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const { errors, sending, done, submit } = useRecording(record, (error) =>
    setProblem(movementProblem(error, "return")),
  );
  if (done)
    return (
      <Recorded
        said={outcomeSaid(done.result, () => "Se registró la devolución.")}
        organizationId={organizationId}
        assetId={assetId}
      />
    );

  function register() {
    setProblem(null);
    const typed: Record<string, string> = {
      location,
      placeId,
      containerId,
      note,
    };
    void submit(readReturn((field) => typed[field] ?? ""));
  }

  return (
    <Screen>
      <Text style={styles.paragraph}>
        El activo vuelve a estar disponible. Si no elige otro lugar, queda donde
        estaba.
      </Text>
      <Choices
        label="¿Dónde queda?"
        hint={
          cartsAllowed && !carts.length
            ? "Todavía no hay carros: un carro es un activo de Material Mayor que no está dado de baja."
            : undefined
        }
        choices={[
          { value: "kept", label: "Donde estaba" },
          { value: "place", label: "En un lugar" },
          ...(carts.length
            ? [{ value: "cart", label: "Dentro de un carro" }]
            : []),
        ]}
        selected={location}
        onSelect={setLocation}
      />
      {location === "place" && (
        <Choices
          label="Lugar"
          error={errors.placeId}
          choices={places.map(({ id, path }) => ({ value: id, label: path }))}
          selected={placeId}
          onSelect={setPlaceId}
        />
      )}
      {location === "cart" && (
        <Choices
          label="Carro"
          hint="Queda en el lugar del carro."
          error={errors.containerId}
          choices={carts.map(({ id, code, name }) => ({
            value: id,
            label: `${code} · ${name}`,
          }))}
          selected={containerId}
          onSelect={setContainerId}
        />
      )}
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
        title={sending ? "Registrando…" : "Registrar devolución"}
        disabled={sending}
        onPress={register}
      />
    </Screen>
  );
}
