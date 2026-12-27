import { useState } from "react";
import { Text } from "react-native";
import { unsentSaid } from "../session/messages.ts";
import { useSession } from "../session/session-context.tsx";
import { Button, styles } from "./ui.tsx";

/** Signing out, saying first what stays unsent on the phone. */
export function SignOut({ quiet }: { quiet?: boolean }) {
  const { signOut, pending } = useSession();
  const [asked, setAsked] = useState(false);
  const waiting = pending.filter(({ status }) => status === "waiting").length;
  if (!asked || !waiting)
    return (
      <Button
        title="Cerrar sesión"
        quiet={quiet}
        onPress={() => (waiting ? setAsked(true) : void signOut())}
      />
    );
  return (
    <>
      <Text accessibilityRole="alert" style={styles.text}>
        Hay {unsentSaid(waiting)}. Se guardan en este teléfono y se envían
        cuando vuelva a ingresar con esta cuenta.
      </Text>
      <Button title="Cerrar sesión igual" onPress={signOut} />
      <Button title="Cancelar" onPress={() => setAsked(false)} quiet />
    </>
  );
}
