import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { loadSheet, type AssetSheet } from "../../../asset/sheet.ts";
import {
  Button,
  Message,
  Screen,
  colors,
  styles,
} from "../../../components/ui.tsx";
import { sheetProblem } from "../../../session/messages.ts";
import { useSession } from "../../../session/session-context.tsx";

type Read = { sheet: AssetSheet } | { problem: string } | null;

export default function Asset() {
  const { session, ask } = useSession();
  const { organizationId, assetId } = useLocalSearchParams<{
    organizationId: string;
    assetId: string;
  }>();
  const [read, setRead] = useState<Read>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    loadSheet(ask, organizationId, assetId).then(
      (sheet) => current && setRead({ sheet }),
      (error: unknown) => current && setRead({ problem: sheetProblem(error) }),
    );
    return () => {
      current = false;
    };
  }, [ask, organizationId, assetId, attempt]);

  function retry() {
    setRead(null);
    setAttempt((tried) => tried + 1);
  }

  if (!read)
    return (
      <Message>
        <ActivityIndicator accessibilityLabel="Cargando" />
      </Message>
    );
  if ("problem" in read)
    return (
      <Message>
        <Text accessibilityRole="alert" style={styles.text}>
          {read.problem}
        </Text>
        <Button title="Reintentar" onPress={retry} />
      </Message>
    );

  // A label may belong to another of the person's organizations.
  const organization =
    session?.status === "signed-in"
      ? session.organizations.find(({ id }) => id === organizationId)
      : undefined;
  return (
    <Screen>
      {organization && <Text style={local.label}>{organization.name}</Text>}
      {/* Here and not in the header, which would cut a long one short. */}
      <Text accessibilityRole="header" style={local.name}>
        {read.sheet.name}
      </Text>
      {read.sheet.rows.map(({ label, value }) => (
        <View key={label}>
          <Text style={local.label}>{label}</Text>
          <Text style={local.value}>{value}</Text>
        </View>
      ))}
      <Button
        title="Escanear otra etiqueta"
        onPress={() => router.replace("/scan")}
      />
    </Screen>
  );
}

const local = StyleSheet.create({
  label: { color: colors.muted, fontSize: 13 },
  value: { color: colors.text, fontSize: 16 },
  name: { color: colors.text, fontSize: 22, fontWeight: "700" },
});
