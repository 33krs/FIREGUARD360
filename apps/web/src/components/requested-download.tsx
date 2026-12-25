import { useMutation } from "@tanstack/react-query";
import { useRef } from "react";
import { Button } from "#components/ui/button";
import { FileDownload } from "./file-download.tsx";
import { Problem } from "./problem.tsx";

/**
 * A button that asks the API for a file, then offers it to be saved. It belongs
 * to what it asks for: give it a `key` of that.
 */
export function RequestedDownload({
  label,
  busy,
  name,
  ready,
  make,
  problem,
}: {
  label: string;
  /** What the button says while the file is made. */
  busy: string;
  /** What the file is saved as. */
  name: string;
  /** What is said once it is there. */
  ready: string;
  make: () => Promise<Blob>;
  /** What is said when it did not come. */
  problem: (error: unknown) => string;
}) {
  const root = useRef<HTMLDivElement>(null);
  // Set at once, unlike the state of the mutation: a double click asks once.
  const sending = useRef(false);
  const file = useMutation({
    // The file is not kept once the screen is left.
    gcTime: 0,
    mutationFn: make,
    onSettled: () => {
      sending.current = false;
    },
  });

  function ask() {
    if (sending.current) return;
    sending.current = true;
    file.mutate();
  }

  return (
    <div ref={root} className="flex flex-col items-start gap-3">
      {/* Stays focusable while waiting, to keep the keyboard's place. */}
      <Button
        variant="outline"
        className="h-10"
        onClick={ask}
        disabled={file.isPending}
        focusableWhenDisabled
      >
        {file.isPending ? busy : label}
      </Button>
      {file.data && (
        <FileDownload file={file.data} name={name} ready={ready} asker={root} />
      )}
      {file.error && <Problem message={problem(file.error)} />}
    </div>
  );
}
