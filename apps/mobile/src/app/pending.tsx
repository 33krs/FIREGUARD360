import {
  answerText,
  formatDay,
  formatMoment,
  readPeople,
} from "@fireguard/shared";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Button, Message, Screen, colors, styles } from "../components/ui.tsx";
import type { Action } from "../offline/queue.ts";
import { ACTION_NAMES, actionProblem } from "../session/messages.ts";
import { useSession } from "../session/session-context.tsx";

/** What was recorded on the phone and the server has not taken. */
export default function Pending() {
  const { pending, sync, discard, ask } = useSession();
  const [sending, setSending] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});
  // Whom each assignment is for, so that it can be told, or recorded anew.
  const organizations = [
    ...new Set(
      pending
        .filter(({ kind }) => kind === "assignment")
        .map(({ organizationId }) => organizationId),
    ),
  ].join();
  useEffect(() => {
    let current = true;
    for (const id of organizations.split(",").filter(Boolean))
      ask(`/organizations/${id}/people`, readPeople).then(
        (people) => {
          if (!current) return;
          const found = people.map((person) => [person.id, person.name]);
          setNames((before) => ({ ...before, ...Object.fromEntries(found) }));
        },
        // Without the names, the rest is still told.
        () => {},
      );
    return () => {
      current = false;
    };
  }, [ask, organizations]);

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
          {asked(action, names).map((line, index) => (
            <Text key={index} style={styles.paragraph}>
              {line}
            </Text>
          ))}
          {action.status === "waiting" ? (
            <Text style={local.moment}>Sin enviar.</Text>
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

/** What the form asked, as far as it helps to tell or record it again. */
function asked(
  { body, items }: Action,
  names: Record<string, string>,
): string[] {
  const lines: string[] = [];
  const person = typeof body.personId === "string" && names[body.personId];
  if (person) lines.push(`Para ${person}`);
  if (typeof body.dueOn === "string")
    lines.push(`Devolver el ${formatDay(body.dueOn)}`);
  if (typeof body.note === "string") lines.push(body.note);
  const results = Array.isArray(body.results) ? body.results : [];
  results.forEach(({ answer, note }, index) => {
    if (answer === "CUMPLE") return;
    lines.push(
      `${items?.[index] ?? `Ítem ${index + 1}`}: ${answerText(answer)}${note ? `. ${note}` : ""}`,
    );
  });
  return lines;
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
