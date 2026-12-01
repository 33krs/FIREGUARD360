import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Button } from "#components/ui/button";
import { Problem } from "../../components/problem.tsx";
import { Screen } from "../../components/screen.tsx";
import { cameraProblem, readCodes, ReaderNotLoaded } from "./camera.ts";
import { scannedAddress } from "./scanned-code.ts";

/** The camera, until it reads a code of this application or cannot be used. */
function Camera({ onRetry }: { onRetry: () => void }) {
  const navigate = useNavigate();
  const video = useRef<HTMLVideoElement>(null);
  const [opened, setOpened] = useState(false);
  const [foreign, setForeign] = useState(false);
  const [problem, setProblem] = useState<{
    message: string;
    reload: boolean;
  }>();

  useEffect(() => {
    if (!video.current) return;
    return readCodes(video.current, {
      onReady: () => setOpened(true),
      onCode: (text) => {
        const address = scannedAddress(text, window.location.origin);
        if (address) void navigate(address);
        else setForeign(true);
        return !!address;
      },
      onProblem: (error) =>
        setProblem({
          message: cameraProblem(error),
          reload: error instanceof ReaderNotLoaded,
        }),
    });
  }, [navigate]);

  if (problem)
    return (
      <>
        <Problem message={problem.message} />
        <p>
          También puede leer la etiqueta con la cámara del teléfono, que abre la
          ficha.
        </p>
        <Button
          className="h-10"
          onClick={problem.reload ? () => window.location.reload() : onRetry}
        >
          {problem.reload ? "Recargar la página" : "Reintentar"}
        </Button>
      </>
    );
  return (
    <>
      <p>Apunte la cámara al código QR de la etiqueta del activo.</p>
      {!opened && <p role="status">Abriendo la cámara…</p>}
      {/* Half the screen at most, so that what is said below it is seen. */}
      <video
        ref={video}
        muted
        playsInline
        className="max-h-[50svh] w-full rounded-lg bg-black"
      />
      {foreign && (
        <Problem message="Este código QR no es de un activo de este sistema." />
      )}
    </>
  );
}

export function ScanPage() {
  const [attempt, setAttempt] = useState(0);
  return (
    <Screen title="Escanear código QR">
      {/* A new attempt is a new camera, with nothing of the last one. */}
      <Camera key={attempt} onRetry={() => setAttempt((last) => last + 1)} />
      <Link to="/" className="underline underline-offset-4">
        Volver al inicio
      </Link>
    </Screen>
  );
}
