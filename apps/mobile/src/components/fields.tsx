// The controls of the forms.
import type { ReactNode } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type KeyboardTypeOptions,
} from "react-native";
import { colors } from "./ui.tsx";

interface FieldProps {
  label: string;
  hint?: string;
  error?: string;
}

/** A control with its name, what helps fill it in and what is wrong with it. */
export function Field({
  label,
  hint,
  error,
  children,
}: FieldProps & { children: ReactNode }) {
  return (
    <View style={local.field}>
      <Text style={local.label}>{label}</Text>
      {children}
      {hint && <Text style={local.hint}>{hint}</Text>}
      {error && (
        <Text accessibilityRole="alert" style={local.error}>
          {error}
        </Text>
      )}
    </View>
  );
}

interface TextFieldProps extends FieldProps {
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  keyboardType?: KeyboardTypeOptions;
}

export function TextField({
  value,
  onChange,
  multiline,
  keyboardType,
  ...field
}: TextFieldProps) {
  return (
    <Field {...field}>
      <TextInput
        accessibilityLabel={field.label}
        keyboardType={keyboardType}
        multiline={multiline}
        onChangeText={onChange}
        style={[local.input, multiline && local.tall]}
        value={value}
      />
    </Field>
  );
}

export interface Choice {
  value: string;
  label: string;
}

/** One of a few, or of a list, each a line that may be pressed. */
export function Choices({
  choices,
  selected,
  onSelect,
  ...field
}: FieldProps & {
  choices: Choice[];
  selected: string;
  onSelect: (value: string) => void;
}) {
  return (
    <Field {...field}>
      <View accessibilityLabel={field.label} accessibilityRole="radiogroup">
        {choices.map(({ value, label }) => {
          const checked = value === selected;
          return (
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ checked }}
              key={value}
              onPress={() => onSelect(value)}
              style={[local.choice, checked && local.chosen]}
            >
              <View style={[local.mark, checked && local.marked]} />
              <Text style={local.text}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
    </Field>
  );
}

const local = StyleSheet.create({
  field: { gap: 6 },
  label: { color: colors.text, fontSize: 15, fontWeight: "600" },
  hint: { color: colors.muted, fontSize: 13 },
  error: { color: colors.accent, fontSize: 14 },
  input: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 10,
    borderWidth: 1,
    color: colors.text,
    fontSize: 16,
    padding: 12,
  },
  tall: { minHeight: 80, textAlignVertical: "top" },
  choice: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    marginBottom: 6,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chosen: { borderColor: colors.accent },
  mark: {
    borderColor: colors.muted,
    borderRadius: 9,
    borderWidth: 2,
    height: 18,
    width: 18,
  },
  marked: { borderColor: colors.accent, borderWidth: 6 },
  text: { color: colors.text, flexShrink: 1, fontSize: 16 },
});
