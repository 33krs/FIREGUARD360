import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { ActivityIndicator, Text } from "react-native";
import { Button, Message, styles } from "../components/ui.tsx";
import { UNREACHABLE } from "../session/messages.ts";
import { SessionProvider, useSession } from "../session/session-context.tsx";

export default function RootLayout() {
  return (
    <SessionProvider>
      <StatusBar style="dark" />
      <Screens />
    </SessionProvider>
  );
}

function Screens() {
  const { session, retry, signOut } = useSession();

  if (!session)
    return (
      <Message>
        <ActivityIndicator accessibilityLabel="Cargando" />
      </Message>
    );
  if (session.status === "unreachable")
    return (
      <Message>
        <Text style={styles.text}>{UNREACHABLE}</Text>
        <Button title="Reintentar" onPress={retry} />
        <Button title="Cerrar sesión" onPress={signOut} quiet />
      </Message>
    );

  const signedIn = session.status === "signed-in";
  return (
    <Stack>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="index" options={{ title: "Organizaciones" }} />
        <Stack.Screen name="organizations/[organizationId]" />
        <Stack.Screen name="scan" options={{ title: "Escanear etiqueta" }} />
        <Stack.Screen
          name="alerts/[organizationId]"
          options={{ title: "Avisos" }}
        />
        <Stack.Screen
          name="pending"
          options={{ title: "Registros del teléfono" }}
        />
        <Stack.Screen
          name="assets/[organizationId]/[assetId]"
          options={{ title: "Activo" }}
        />
        <Stack.Screen
          name="assign/[organizationId]/[assetId]"
          options={{ title: "Asignar" }}
        />
        <Stack.Screen
          name="return/[organizationId]/[assetId]"
          options={{ title: "Devolver" }}
        />
        <Stack.Screen
          name="inspect/[organizationId]/[assetId]"
          options={{ title: "Inspeccionar" }}
        />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="sign-in" options={{ title: "FIREGUARD 360" }} />
      </Stack.Protected>
    </Stack>
  );
}
