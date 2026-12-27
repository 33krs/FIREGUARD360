import { formatMoment } from "@fireguard/shared";
import { createContext, use } from "react";
import { StyleSheet, Text } from "react-native";
import { colors } from "./colors.ts";

/** When the copy that what is on screen was read from was taken, if it was. */
export const CopyFrom = createContext<string | null>(null);

/** Says that what is on screen was read from the phone, and how old it is. */
export function CopyNotice() {
  const from = use(CopyFrom);
  if (from === null) return null;
  return (
    <Text accessibilityRole="alert" style={local.notice}>
      Sin respuesta del servidor. Datos guardados el {formatMoment(from)}.
    </Text>
  );
}

const local = StyleSheet.create({
  notice: {
    backgroundColor: colors.surface,
    borderColor: colors.accent,
    borderRadius: 10,
    borderWidth: 1,
    color: colors.text,
    fontSize: 14,
    padding: 12,
  },
});
