// What the three forms share: sending once, keeping what was typed when it
// fails, saying why, and the operation a retry is sent under.
import {
  operationFor,
  type Attempt,
  type FieldErrors,
  type FormReading,
} from "@fireguard/shared";
import { randomUUID } from "expo-crypto";
import { router, usePreventRemove } from "expo-router";
import { useRef, useState } from "react";
import { Text } from "react-native";
import { Button, Message, styles } from "./ui.tsx";

export function useRecording<Result>(
  record: (body: Record<string, unknown>) => Promise<Result>,
  failed: (error: unknown) => void,
) {
  const [errors, setErrors] = useState<FieldErrors>({});
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<{ result: Result } | null>(null);
  // Set at once, unlike the state: two presses send once.
  const busy = useRef(false);
  const attempt = useRef<Attempt>(undefined);
  // Leaving would lose the operation, and sending it again would record twice.
  usePreventRemove(sending, () => {});

  async function submit({ errors: found, body }: FormReading) {
    if (busy.current) return;
    setErrors(found);
    if (Object.keys(found).length) return;
    const operation = operationFor(attempt.current, body, randomUUID);
    attempt.current = operation;
    busy.current = true;
    setSending(true);
    try {
      const result = await record({
        operationId: operation.operationId,
        ...body,
      });
      setDone({ result });
    } catch (error) {
      busy.current = false;
      failed(error);
    }
    setSending(false);
  }

  return { errors, sending, done, submit };
}

/** Said once it is recorded, with the way back to the sheet of the asset. */
export function Recorded({
  said,
  organizationId,
  assetId,
}: {
  said: string;
  organizationId: string;
  assetId: string;
}) {
  return (
    <Message>
      <Text accessibilityRole="alert" style={styles.text}>
        {said}
      </Text>
      <Button
        title="Volver a la ficha"
        onPress={() =>
          router.dismissTo({
            pathname: "/assets/[organizationId]/[assetId]",
            params: { organizationId, assetId },
          })
        }
      />
    </Message>
  );
}
