import { CameraView, useCameraPermissions } from "expo-camera";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, StyleSheet, Text } from "react-native";
import { openLabel } from "../asset/label-code.ts";
import { Button, Message, styles } from "../components/ui.tsx";
import { useSession } from "../session/session-context.tsx";

export default function Scan() {
  const { ask } = useSession();
  const [permission, requestPermission] = useCameraPermissions();
  const [looking, setLooking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The camera reports the same code many times a second.
  const busy = useRef(false);
  // Leaving the screen while it looks must not open the asset afterwards.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  async function read(scanned: string) {
    if (busy.current) return;
    busy.current = true;
    setLooking(true);
    const result = await openLabel(ask, scanned);
    if (!here.current) return;
    setLooking(false);
    if ("problem" in result) return setProblem(result.problem);
    router.replace({
      pathname: "/assets/[organizationId]/[assetId]",
      params: { ...result.found },
    });
  }

  function again() {
    busy.current = false;
    setProblem(null);
  }

  if (!permission || looking)
    return (
      <Message>
        <ActivityIndicator accessibilityLabel="Cargando" />
      </Message>
    );
  if (!permission.granted)
    return (
      <Message>
        <Text style={styles.text}>
          La aplicación necesita la cámara para leer las etiquetas.
        </Text>
        {permission.canAskAgain ? (
          <Button title="Permitir la cámara" onPress={requestPermission} />
        ) : (
          <Button
            title="Abrir los ajustes"
            onPress={() => Linking.openSettings()}
          />
        )}
      </Message>
    );
  if (problem)
    return (
      <Message>
        <Text accessibilityRole="alert" style={styles.text}>
          {problem}
        </Text>
        <Button title="Escanear otra vez" onPress={again} />
      </Message>
    );
  return (
    <CameraView
      barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
      onBarcodeScanned={({ data }) => void read(data)}
      style={local.camera}
    />
  );
}

const local = StyleSheet.create({ camera: { flex: 1 } });
