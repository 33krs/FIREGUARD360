import { formatMoment } from "@fireguard/shared";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { loadNames } from "../asset/field.ts";
import { Button, Message, Screen, colors, styles } from "../components/ui.tsx";
import {
  ACTION_NAMES,
  actionProblem,
  askedSaid,
  waitingSaid,
} from "../session/messages.ts";
import { useSession } from "../session/session-context.tsx";

/** Discarding one still to be sent is asked twice: it is lost. */
function DiscardStuck({ onDiscard }: { onDiscard: () => void }) {
  const [asked, setAsked] = useState(false);
  if (!asked)
    return <Button title="Descartar" onPress={() => setAsked(true)} quiet />;
  return (
    <>
      <Text accessibilityRole="alert" style={styles.problem}>
        Se borrará de este teléfono y no se volverá a enviar.
      </Text>
      <Button title="Descartar igual" onPress={onDiscard} />
      <Button title="Cancelar" onPress={() => setAsked(false)} quiet />
    </>
  );
}

/** What was recorded on the phone and the server has not taken. */
export default function Pending() {
  const { pending, sync, discard, ask } = useSession();
  const [sending, setSending] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});
  // The ids to be named, as one value that stays the same while they do.
  const toName = JSON.stringify(
    pending.map(
      ({ organizationId, body: { personId, placeId, containerId } }) => ({
        organizationId,
        body: { personId, placeId, containerId },
      }),
    ),
  );
  useEffect(() => {
    let current = true;
    void loadNames(ask, JSON.parse(toName)).then(
      (found) => current && setNames(found),
    );
    return () => {
      current = false;
    };
  }, [ask, toName]);

  if (!pending.length) return <Message>No hay registros pendientes.</Message>;

  async function send() {
    setSending(true);
    await sync();
    setSending(false);
  }

  return (
    <Screen>
      {pending.some(({ status }) => status === "waiting") && (
        <Button
          title={sending ? "Enviando…" : "Enviar ahora"}
          disabled={sending}
          onPress={() => void send()}
        />
      )}
      {pending.map((action) => (
        <View key={action.operationId} style={local.item}>
          <Text style={local.name}>
            {ACTION_NAMES[action.kind]} · {action.asset || "Activo"}
          </Text>
          <Text style={local.moment}>
            {formatMoment(new Date(action.doneAt).toISOString())}
          </Text>
          {askedSaid(action, names).map((line, index) => (
            <Text key={index} style={styles.paragraph}>
              {line}
            </Text>
          ))}
          {action.status === "waiting" ? (
            <>
              <Text style={local.moment}>{waitingSaid(action)}</Text>
              {action.stuck && (
                <DiscardStuck
                  onDiscard={() => void discard(action.operationId)}
                />
              )}
            </>
          ) : (
            <>
              <Text accessibilityRole="alert" style={styles.problem}>
                {actionProblem(action)}
              </Text>
              <Button
                title="Descartar"
                onPress={() => void discard(action.operationId)}
                quiet
              />
            </>
          )}
        </View>
      ))}
    </Screen>
  );
}

const local = StyleSheet.create({
  item: {
    borderColor: colors.border,
    borderRadius: 12,
    borderWidth: 1,
    gap: 6,
    padding: 12,
  },
  name: { color: colors.text, fontSize: 16, fontWeight: "600" },
  moment: { color: colors.muted, fontSize: 13 },
});
