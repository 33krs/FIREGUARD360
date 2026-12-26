import { Redirect, Stack, router, useLocalSearchParams } from "expo-router";
import { Text } from "react-native";
import { Button, Screen, styles } from "../../components/ui.tsx";
import { useSession } from "../../session/session-context.tsx";

export default function Organization() {
  const { session, signOut } = useSession();
  const { organizationId } = useLocalSearchParams<{ organizationId: string }>();
  if (session?.status !== "signed-in") return null;
  const organization = session.organizations.find(
    ({ id }) => id === organizationId,
  );
  if (!organization) return <Redirect href="/" />;

  return (
    <Screen>
      <Stack.Screen options={{ title: organization.name }} />
      <Text style={styles.text}>Sesión iniciada: {session.account.email}</Text>
      <Button title="Escanear código QR" onPress={() => router.push("/scan")} />
      <Button title="Cerrar sesión" onPress={signOut} quiet />
    </Screen>
  );
}
