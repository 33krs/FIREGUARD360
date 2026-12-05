import { cn } from "cn";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { buttonVariants } from "#components/ui/button";

/**
 * The way to save a file the API made, said as soon as it is there. The
 * keyboard is taken to it unless the person went on to something else while
 * waiting.
 */
export function FileDownload({
  file,
  name,
  ready,
  asker,
  children,
}: {
  file: Blob;
  /** What it is saved as. */
  name: string;
  /** What is said once it is there. */
  ready: string;
  /** Where it was asked for. */
  asker: RefObject<HTMLDivElement | null>;
  /** What else is to be known about it. */
  children?: ReactNode;
}) {
  const [address, setAddress] = useState<string>();
  const link = useRef<HTMLAnchorElement>(null);
  // The address holds the document in memory until it is let go.
  useEffect(() => {
    const made = URL.createObjectURL(file);
    setAddress(made);
    return () => URL.revokeObjectURL(made);
  }, [file]);
  useEffect(() => {
    if (!address) return;
    const at = document.activeElement;
    // Some browsers leave the focus on the page when a button is clicked.
    if (at === document.body || asker.current?.contains(at))
      link.current?.focus();
  }, [address, asker]);
  if (!address) return null;
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border p-3 text-sm">
      <p role="status">{ready}</p>
      <a
        ref={link}
        href={address}
        download={name}
        // Merged, so that the variant's border wins over the base one.
        className={cn(buttonVariants({ variant: "outline" }), "h-10")}
      >
        Descargar {name}
      </a>
      {children}
    </div>
  );
}
