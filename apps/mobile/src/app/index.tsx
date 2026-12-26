import { Redirect, router, type Href } from "expo-router";
import { Text } from "react-native";
import { Button, Screen, styles } from "../components/ui.tsx";
import { useSession } from "../session/session-context.tsx";

const organizationScreen = (organizationId: string): Href => ({
  pathname: "/organizations/[organizationId]",
  params: { organizationId },
});

/** Which organization to work in; with only one there is nothing to choose. */
export default function Organizations() {
  const { session, signOut } = useSession();
  if (session?.status !== "signed-in") return null;
  const { organizations } = session;
  const [first] = organizations;
  if (first && organizations.length === 1)
    return <Redirect href={organizationScreen(first.id)} />;

  return (
    <Screen>
      <Text style={styles.text}>
        {organizations.length
          ? "Elija una organización."
          : "Su cuenta todavía no pertenece a una organización."}
      </Text>
      {organizations.map((organization) => (
        <Button
          key={organization.id}
          onPress={() => router.push(organizationScreen(organization.id))}
          quiet
          title={organization.name}
        />
      ))}
      <Button title="Cerrar sesión" onPress={signOut} />
    </Screen>
  );
}
