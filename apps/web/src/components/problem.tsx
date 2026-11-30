/** A failure, announced as soon as it appears. */
export function Problem({ id, message }: { id?: string; message: string }) {
  return (
    <p id={id} role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}
