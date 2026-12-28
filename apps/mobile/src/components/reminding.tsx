import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { remindingSaid } from "../session/messages.ts";
import { useSession } from "../session/session-context.tsx";
import { Button, styles } from "./ui.tsx";

/** Whether this phone reminds of the organization's dates, and turning it. */
export function Reminding({ organizationId }: { organizationId: string }) {
  const { reminding, remind } = useSession();
  const [state, setState] = useState<
    "on" | "off" | "blocked" | "denied" | null
  >(null);
  useEffect(() => {
    let current = true;
    void reminding(organizationId)
      .then((found) => current && setState(found))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [reminding, organizationId]);
  if (state === null) return null;
  const chosen = state === "on" || state === "blocked";

  async function turn() {
    const came = await remind(organizationId, !chosen).catch(() => null);
    if (came !== null) setState(came);
  }

  return (
    <View>
      <Text style={styles.paragraph}>{remindingSaid(state === "on")}</Text>
      {(state === "denied" || state === "blocked") && (
        <Text accessibilityRole="alert" style={styles.problem}>
          El teléfono no permite las notificaciones de esta aplicación.
          Actívelas en los ajustes del teléfono.
        </Text>
      )}
      <Button
        title={chosen ? "Dejar de recordar" : "Recordar en este teléfono"}
        quiet={chosen}
        onPress={() => void turn()}
      />
    </View>
  );
}
