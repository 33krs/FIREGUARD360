import type { ComponentProps } from "react";
import { NativeSelect } from "#components/ui/native-select";

/** The native select, as wide and tall as the other controls of a form. */
export function Select(props: ComponentProps<typeof NativeSelect>) {
  return <NativeSelect {...props} className="w-full [&>select]:h-10" />;
}
