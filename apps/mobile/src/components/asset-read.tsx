// What a screen does before it has something to show: reads it, says why it could
// not and offers to try again.
import { useIsFocused, useLocalSearchParams } from "expo-router";
import { useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, Text } from "react-native";
import { sheetProblem } from "../session/messages.ts";
import { useSession } from "../session/session-context.tsx";
import type { Ask } from "../session/session.ts";
import { Button, Message, styles } from "./ui.tsx";

/** Module functions, so that they are the same on every draw. */
type Load<Value> = (
  ask: Ask,
  organizationId: string | undefined,
  assetId: string | undefined,
  role?: string,
) => Promise<Value>;

/** Reads when the screen is come to, and again on coming back to it. */
export function useRead<Value>(
  load: Load<Value>,
  problemOf: (error: unknown) => string,
  organizationId: string | undefined,
  assetId?: string,
  role?: string,
) {
  const { reading } = useSession();
  const [read, setRead] = useState<
    { value: Value; from: string | null } | { problem: string } | null
  >(null);
  const [attempt, setAttempt] = useState(0);
  // Read again on coming back: what was recorded meanwhile has to show. What was
  // read before leaving is dropped, so that it is not offered as current.
  const focused = useIsFocused();
  const [wasFocused, setWasFocused] = useState(focused);
  if (focused !== wasFocused) {
    setWasFocused(focused);
    if (focused) setRead(null);
  }

  useEffect(() => {
    if (!focused) return;
    let current = true;
    const { ask, from } = reading();
    load(ask, organizationId, assetId, role).then(
      (value) => current && setRead({ value, from: from() }),
      (error: unknown) => current && setRead({ problem: problemOf(error) }),
    );
    return () => {
      current = false;
    };
  }, [
    load,
    problemOf,
    reading,
    organizationId,
    assetId,
    role,
    focused,
    attempt,
  ]);

  /** Reads again, showing what there is until the answer comes. */
  const reload = () => setAttempt((tried) => tried + 1);

  return {
    read,
    reload,
    retry() {
      setRead(null);
      reload();
    },
  };
}

export function useAssetRead<Value>(load: Load<Value>) {
  const { session, record, pending } = useSession();
  const { organizationId, assetId } = useLocalSearchParams<{
    organizationId: string;
    assetId: string;
  }>();
  // A label may belong to another of the person's organizations.
  const organization =
    session?.status === "signed-in"
      ? session.organizations.find(({ id }) => id === organizationId)
      : undefined;
  const { read, reload, retry } = useRead(
    load,
    sheetProblem,
    organizationId,
    assetId,
    organization?.role,
  );
  return {
    organizationId: organizationId ?? "",
    assetId: assetId ?? "",
    organization,
    record,
    /** How many records of this asset are still to be sent. */
    waiting: pending.filter(
      (action) =>
        action.status === "waiting" &&
        action.organizationId === organizationId &&
        action.assetId === assetId,
    ).length,
    read,
    reload,
    retry,
  };
}

/** What is shown while there is nothing else to show. */
export function NotRead({
  problem,
  retry,
}: {
  problem?: string;
  retry: () => void;
}): ReactNode {
  if (problem === undefined)
    return (
      <Message>
        <ActivityIndicator accessibilityLabel="Cargando" />
      </Message>
    );
  return (
    <Message>
      <Text accessibilityRole="alert" style={styles.text}>
        {problem}
      </Text>
      <Button title="Reintentar" onPress={retry} />
    </Message>
  );
}
