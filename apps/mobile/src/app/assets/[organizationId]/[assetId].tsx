import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { loadSheet } from "../../../asset/sheet.ts";
import { NotRead, useAssetRead } from "../../../components/asset-read.tsx";
import { CopyFrom } from "../../../components/copy-notice.tsx";
import { Button, Screen, colors } from "../../../components/ui.tsx";

const FORMS = [
  ["assign", "Asignar", "/assign/[organizationId]/[assetId]"],
  ["giveBack", "Devolver", "/return/[organizationId]/[assetId]"],
  ["inspect", "Inspeccionar", "/inspect/[organizationId]/[assetId]"],
] as const;

export default function Asset() {
  const {
    organizationId,
    assetId,
    organization,
    read,
    retry,
    reload,
    waiting,
  } = useAssetRead(loadSheet);
  // What has just been sent changed what the server says of the asset.
  const [unsent, setUnsent] = useState(waiting);
  if (waiting !== unsent) {
    setUnsent(waiting);
    if (waiting < unsent) reload();
  }
  if (!read || "problem" in read)
    return <NotRead problem={read?.problem} retry={retry} />;
  const { name, rows, actions } = read.value;

  return (
    <CopyFrom value={read.from}>
      <Screen>
        {organization && <Text style={local.label}>{organization.name}</Text>}
        {/* Here and not in the header, which would cut a long one short. */}
        <Text accessibilityRole="header" style={local.name}>
          {name}
        </Text>
        {waiting > 0 && (
          <Text accessibilityRole="alert" style={local.value}>
            Hay registros de este activo sin enviar.
          </Text>
        )}
        {rows.map(({ label, value }) => (
          <View key={label}>
            <Text style={local.label}>{label}</Text>
            <Text style={local.value}>{value}</Text>
          </View>
        ))}
        {FORMS.map(
          ([action, title, pathname]) =>
            actions[action] && (
              <Button
                key={action}
                title={title}
                onPress={() =>
                  router.push({
                    pathname,
                    params: { organizationId, assetId },
                  })
                }
              />
            ),
        )}
        <Button
          title="Escanear otra etiqueta"
          onPress={() => router.replace("/scan")}
          quiet
        />
      </Screen>
    </CopyFrom>
  );
}

const local = StyleSheet.create({
  label: { color: colors.muted, fontSize: 13 },
  value: { color: colors.text, fontSize: 16 },
  name: { color: colors.text, fontSize: 22, fontWeight: "700" },
});
