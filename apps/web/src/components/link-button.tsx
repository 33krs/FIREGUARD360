import { cn } from "cn";
import { Link, type LinkProps } from "react-router";
import { buttonVariants } from "#components/ui/button";

/** A link that looks like a button, as large as the other controls. */
export function LinkButton({
  variant = "default",
  className,
  ...props
}: LinkProps & { variant?: "default" | "outline" }) {
  return (
    <Link
      {...props}
      className={cn(buttonVariants({ variant }), "h-10", className)}
    />
  );
}
