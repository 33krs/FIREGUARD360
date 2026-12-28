import { Redirect, router, useLocalSearchParams } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { loadNotices } from "../../alerts/notices.ts";
import { NotRead, useRead } from "../../components/asset-read.tsx";
import { CopyFrom } from "../../components/copy-notice.tsx";
import { Reminding } from "../../components/reminding.tsx";
import { Screen, colors, styles } from "../../components/ui.tsx";
import { serverProblem } from "../../session/messages.ts";
import { useSession } from "../../session/session-context.tsx";

/** What there is to act on today. Nothing is marked as read. */
export default function Alerts() {
  const { session } = useSession();
  const { organizationId } = useLocalSearchParams<{ organizationId: string }>();
  const { read, retry } = useRead(loadNotices, serverProblem, organizationId);
  if (session?.status !== "signed-in") return null;
  const organization = session.organizations.find(
    ({ id }) => id === organizationId,
  );
  if (!organization) return <Redirect href="/" />;
  if (!read || "problem" in read)
    return <NotRead problem={read?.problem} retry={retry} />;

  return (
    <CopyFrom value={read.from}>
      <Screen>
        <Text style={local.muted}>{organization.name}</Text>
        <Reminding organizationId={organization.id} />
        {read.value.length === 0 && (
          <Text style={styles.text}>No hay avisos vigentes.</Text>
        )}
        {read.value.map(({ title, count, notices }) => (
          <View key={title} style={local.section}>
            <Text accessibilityRole="header" style={local.title}>
              {title}
            </Text>
            <Text style={local.muted}>{count}</Text>
            {notices.map(({ key, assetId, asset, plan, said }) => (
              <Pressable
                key={key}
                accessibilityRole="link"
                onPress={() =>
                  router.push({
                    pathname: "/assets/[organizationId]/[assetId]",
                    params: { organizationId, assetId },
                  })
                }
                style={local.notice}
              >
                <Text style={local.asset}>{asset}</Text>
                {plan !== null && <Text style={styles.paragraph}>{plan}</Text>}
                <Text style={local.muted}>{said}</Text>
              </Pressable>
            ))}
          </View>
        ))}
      </Screen>
    </CopyFrom>
  );
}

const local = StyleSheet.create({
  section: { gap: 6 },
  title: { color: colors.text, fontSize: 18, fontWeight: "600" },
  notice: {
    borderColor: colors.border,
    borderRadius: 12,
    borderWidth: 1,
    gap: 4,
    padding: 12,
  },
  asset: { color: colors.text, fontSize: 16, fontWeight: "600" },
  muted: { color: colors.muted, fontSize: 13 },
});
