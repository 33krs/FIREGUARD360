import {
  INSPECTION_REASONS,
  answerText,
  inspectionSaid,
  readInspectionForm,
  type Answer,
  type Checklist,
  type Inspection,
} from "@fireguard/shared";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { ApiError } from "../../../api/client.ts";
import { loadChecklist, recordInspection } from "../../../asset/field.ts";
import { NotRead, useAssetRead } from "../../../components/asset-read.tsx";
import { CopyFrom } from "../../../components/copy-notice.tsx";
import { Choices, TextField } from "../../../components/fields.tsx";
import { Recorded, useRecording } from "../../../components/recording.tsx";
import {
  Button,
  Message,
  Screen,
  colors,
  styles,
} from "../../../components/ui.tsx";
import type { Outcome } from "../../../offline/sender.ts";
import { inspectionProblem, outcomeSaid } from "../../../session/messages.ts";

const ANSWERS: Answer[] = ["CUMPLE", "NO_CUMPLE", "NO_APLICA"];

export default function Inspect() {
  const { organizationId, assetId, record, read, retry, reload } =
    useAssetRead(loadChecklist);
  if (!read || "problem" in read)
    return <NotRead problem={read?.problem} retry={retry} />;
  const checklist = read.value;
  if (checklist === null)
    return (
      <Message>
        La categoría de este activo no tiene pauta de inspección, así que no se
        puede inspeccionar.
      </Message>
    );
  return (
    <CopyFrom value={read.from}>
      <InspectionForm
        checklist={checklist}
        organizationId={organizationId}
        assetId={assetId}
        reload={reload}
        record={(body) =>
          recordInspection(record, organizationId, assetId, body, checklist)
        }
      />
    </CopyFrom>
  );
}

function InspectionForm({
  checklist,
  organizationId,
  assetId,
  reload,
  record,
}: {
  checklist: Checklist;
  organizationId: string;
  assetId: string;
  reload: () => void;
  record: (body: Record<string, unknown>) => Promise<Outcome>;
}) {
  // Kept by version: a new checklist starts the answers again.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const { errors, sending, done, submit } = useRecording(record, (error) => {
    setProblem(inspectionProblem(error));
    if (
      error instanceof ApiError &&
      error.reason === INSPECTION_REASONS.changed
    )
      reload();
  });
  if (done)
    return (
      <Recorded
        said={outcomeSaid(done.result, (value) =>
          inspectionSaid(value as Inspection),
        )}
        organizationId={organizationId}
        assetId={assetId}
      />
    );

  const keyOf = (field: string) => `${checklist.version}:${field}`;
  const valueOf = (field: string) => typed[keyOf(field)] ?? "";
  const write = (field: string) => (value: string) =>
    setTyped((before) => ({ ...before, [keyOf(field)]: value }));

  function register() {
    setProblem(null);
    void submit(readInspectionForm(valueOf, checklist, assetId));
  }

  return (
    <Screen>
      <Text style={styles.paragraph}>
        Responda cada ítem de la pauta. Un ítem crítico que no cumple deja la
        inspección reprobada, abre una orden correctiva y pone el activo en
        mantención. La inspección queda firmada con su cuenta y no se puede
        modificar.
      </Text>
      {checklist.items.map((item, index) => (
        <View key={`${checklist.version}:${index}`} style={local.item}>
          <Choices
            label={`${index + 1}. ${item.text}${item.critical ? " (crítico)" : ""}`}
            error={errors[`answer-${index}`]}
            choices={ANSWERS.map((value) => ({
              value,
              label: answerText(value),
            }))}
            selected={valueOf(`answer-${index}`)}
            onSelect={write(`answer-${index}`)}
          />
          <TextField
            label={`Nota del ítem ${index + 1}`}
            hint="Obligatoria si no cumple. Hasta 500 caracteres. No escriba nombres ni RUT: no se puede borrar."
            multiline
            error={errors[`note-${index}`]}
            value={valueOf(`note-${index}`)}
            onChange={write(`note-${index}`)}
          />
        </View>
      ))}
      {Object.keys(errors).length > 0 && (
        <Text accessibilityRole="alert" style={styles.problem}>
          No se registró la inspección. Revise los campos marcados.
        </Text>
      )}
      {problem && (
        <Text accessibilityRole="alert" style={styles.problem}>
          {problem}
        </Text>
      )}
      <Button
        title={sending ? "Registrando…" : "Registrar inspección"}
        disabled={sending}
        onPress={register}
      />
    </Screen>
  );
}

const local = StyleSheet.create({
  item: {
    borderColor: colors.border,
    borderRadius: 12,
    borderWidth: 1,
    gap: 10,
    padding: 12,
  },
});
