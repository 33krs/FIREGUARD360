import { useState } from "react";
import { StyleSheet, Text, TextInput } from "react-native";
import { Button, Screen, colors } from "../components/ui.tsx";
import { SESSION_ENDED, signInProblem } from "../session/messages.ts";
import { useSession } from "../session/session-context.tsx";

export default function SignIn() {
  const { session, signIn } = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const ended = session?.status === "signed-out" && session.ended;

  async function submit() {
    if (sending) return;
    if (!email.trim() || !password)
      return setProblem("Escriba su correo y su contraseña.");
    setSending(true);
    setProblem(null);
    try {
      await signIn(email.trim(), password);
    } catch (error) {
      setProblem(signInProblem(error));
    } finally {
      setSending(false);
    }
  }

  return (
    <Screen>
      {ended && !problem && <Text style={local.notice}>{SESSION_ENDED}</Text>}
      <Text style={local.label}>Correo</Text>
      <TextInput
        accessibilityLabel="Correo"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        onChangeText={setEmail}
        style={local.input}
        textContentType="username"
        value={email}
      />
      <Text style={local.label}>Contraseña</Text>
      <TextInput
        accessibilityLabel="Contraseña"
        onChangeText={setPassword}
        onSubmitEditing={submit}
        secureTextEntry
        style={local.input}
        textContentType="password"
        value={password}
      />
      {problem && (
        <Text accessibilityRole="alert" style={local.problem}>
          {problem}
        </Text>
      )}
      <Button
        disabled={sending}
        onPress={submit}
        title={sending ? "Ingresando…" : "Ingresar"}
      />
    </Screen>
  );
}

const local = StyleSheet.create({
  notice: { color: colors.muted, fontSize: 15 },
  label: { color: colors.text, fontSize: 15, fontWeight: "600" },
  input: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 10,
    borderWidth: 1,
    color: colors.text,
    fontSize: 16,
    padding: 12,
  },
  problem: { color: colors.accent, fontSize: 15 },
});
