import { router } from "expo-router";
import { Text } from "react-native";
import { notAppliedSaid, unsentSaid } from "../session/messages.ts";
import { useSession } from "../session/session-context.tsx";
import { Button, styles } from "./ui.tsx";

/** How much of what was recorded is still on the phone, and the way to it. */
export function PendingSummary() {
  const { pending } = useSession();
  if (!pending.length) return null;
  const waiting = pending.filter(({ status }) => status === "waiting").length;
  const refused = pending.length - waiting;
  return (
    <>
      {waiting > 0 && <Text style={styles.text}>{unsentSaid(waiting)}.</Text>}
      {refused > 0 && (
        <Text accessibilityRole="alert" style={styles.problem}>
          {notAppliedSaid(refused)}.
        </Text>
      )}
      <Button
        title="Ver registros del teléfono"
        onPress={() => router.push("/pending")}
        quiet
      />
    </>
  );
}
