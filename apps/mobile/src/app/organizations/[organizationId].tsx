import { formatMoment } from "@fireguard/shared";
import {
  Redirect,
  Stack,
  router,
  useIsFocused,
  useLocalSearchParams,
} from "expo-router";
import { useEffect, useState } from "react";
import { Text } from "react-native";
import { PendingSummary } from "../../components/pending-summary.tsx";
import { SignOut } from "../../components/sign-out.tsx";
import { Button, Screen, styles } from "../../components/ui.tsx";
import { useSession } from "../../session/session-context.tsx";

export default function Organization() {
  const { session, takeCopy } = useSession();
  const { organizationId } = useLocalSearchParams<{ organizationId: string }>();
  const [copied, setCopied] = useState<{
    of: string;
    at: string | null;
    failed: boolean;
  } | null>(null);
  // Taken anew every time the screen is come back to, when there is signal.
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused) return;
    let current = true;
    let failed = false;
    void takeCopy(organizationId, () => (failed = true)).then(
      (at) => current && setCopied({ of: organizationId, at, failed }),
    );
    return () => {
      current = false;
    };
  }, [takeCopy, organizationId, focused]);
  if (session?.status !== "signed-in") return null;
  const organization = session.organizations.find(
    ({ id }) => id === organizationId,
  );
  if (!organization) return <Redirect href="/" />;

  return (
    <Screen>
      <Stack.Screen options={{ title: organization.name }} />
      <Text style={styles.text}>Sesión iniciada: {session.account.email}</Text>
      {copied?.of === organizationId && copied.failed && (
        <Text accessibilityRole="alert" style={styles.problem}>
          No se pudieron actualizar los datos para usar sin señal.
        </Text>
      )}
      {copied?.of === organizationId && copied.at && (
        <Text style={styles.text}>
          Datos para usar sin señal guardados el {formatMoment(copied.at)}.
        </Text>
      )}
      <PendingSummary />
      <Button title="Escanear código QR" onPress={() => router.push("/scan")} />
      <Button
        title="Avisos"
        onPress={() =>
          router.push({
            pathname: "/alerts/[organizationId]",
            params: { organizationId },
          })
        }
        quiet
      />
      <SignOut quiet />
    </Screen>
  );
}
