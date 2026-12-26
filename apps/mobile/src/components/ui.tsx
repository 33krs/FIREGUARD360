import type { ReactNode } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type TextStyle,
} from "react-native";

export const colors = {
  accent: "#b91c1c",
  border: "#d4d4d8",
  muted: "#52525b",
  surface: "#ffffff",
  text: "#18181b",
};

/** A screen's content, scrollable and clear of the header and the keyboard. */
export function Screen({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={styles.screen}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

/** Something said on a screen of its own, with what can be done about it. */
export function Message({ children }: { children: ReactNode }) {
  return (
    <View style={styles.message}>
      {typeof children === "string" ? (
        <Text style={styles.text}>{children}</Text>
      ) : (
        children
      )}
    </View>
  );
}

interface ButtonProps {
  title: string;
  onPress: () => void;
  quiet?: boolean;
  disabled?: boolean;
}

export function Button({ title, onPress, quiet, disabled }: ButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        quiet && styles.quiet,
        (pressed || disabled) && styles.dimmed,
      ]}
    >
      <Text style={quiet ? styles.quietTitle : styles.title}>{title}</Text>
    </Pressable>
  );
}

const title: TextStyle = { fontSize: 16, fontWeight: "600" };

export const styles = StyleSheet.create({
  screen: { gap: 12, padding: 20 },
  message: { flex: 1, gap: 16, justifyContent: "center", padding: 24 },
  text: { color: colors.text, fontSize: 16, textAlign: "center" },
  button: {
    alignItems: "center",
    backgroundColor: colors.accent,
    borderRadius: 10,
    padding: 14,
  },
  quiet: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
  },
  dimmed: { opacity: 0.6 },
  paragraph: { color: colors.text, fontSize: 15 },
  problem: { color: colors.accent, fontSize: 15 },
  title: { ...title, color: colors.surface },
  quietTitle: { ...title, color: colors.text },
});
