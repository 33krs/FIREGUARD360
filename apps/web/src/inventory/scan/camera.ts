// The device's camera and the codes read from it. The reading library is loaded
// only when a camera is opened: it is large and no other screen needs it.

/** This browser offers no camera here, as over plain HTTP. */
export class NoCameraAccess extends Error {
  override name = "NoCameraAccess";
}

/** The camera stopped on its own: unplugged, or its permission taken back. */
export class CameraLost extends Error {
  override name = "CameraLost";
}

/** The reading library did not arrive; only loading the page again mends it. */
export class ReaderNotLoaded extends Error {
  override name = "ReaderNotLoaded";
}

const DENIED =
  "No se permitió usar la cámara. Autorícela para este sitio en los ajustes del navegador y vuelva a intentarlo.";
const ABSENT = "No se encontró una cámara en este dispositivo.";
const BUSY =
  "No se pudo usar la cámara. Cierre otras aplicaciones que la estén usando y vuelva a intentarlo.";

const PROBLEMS: Record<string, string> = {
  NotAllowedError: DENIED,
  SecurityError: DENIED,
  NotFoundError: ABSENT,
  OverconstrainedError: ABSENT,
  NotReadableError: BUSY,
  AbortError: BUSY,
  CameraLost: "Se interrumpió el uso de la cámara. Puede volver a intentarlo.",
  ReaderNotLoaded:
    "No se pudo cargar el lector de códigos. Recargue la página e inténtelo de nuevo.",
  NoCameraAccess:
    "Este navegador no permite usar la cámara aquí. Abra el sistema con una dirección HTTPS en un navegador actualizado.",
};

export const cameraProblem = (error: unknown): string =>
  (error instanceof Error ? PROBLEMS[error.name] : undefined) ??
  "No se pudo abrir la cámara. Inténtelo de nuevo.";

/** Between one picture looked at and the next. */
const PAUSE_MS = 200;
/** Pictures are shrunk to this width at most, which keeps reading quick. */
const MAX_WIDTH = 800;

interface Reader {
  /** The camera is showing. */
  onReady(): void;
  /** A code was read; answer true to stop reading. */
  onCode(text: string): boolean;
  onProblem(error: unknown): void;
}

/**
 * Show the rear camera on `video` and hand over the codes it reads, until one
 * is taken or the returned function is called. Either way the camera is given
 * back.
 */
export function readCodes(
  video: HTMLVideoElement,
  { onReady, onCode, onProblem }: Reader,
): () => void {
  let stopped = false;
  let stream: MediaStream | undefined;
  let timer: number | undefined;
  const stop = () => {
    stopped = true;
    window.clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
  };
  const fail = (error: unknown) => {
    // Leaving the screen is not a problem to report.
    if (stopped) return;
    stop();
    onProblem(error);
  };

  async function start() {
    const devices: MediaDevices | undefined = navigator.mediaDevices;
    if (!devices) throw new NoCameraAccess();
    // A browser may remember a failed load, and a new deployment renames the
    // file: trying again within this page is not enough.
    const { default: decode } = await import("jsqr").catch((cause: unknown) => {
      throw new ReaderNotLoaded("the reader did not load", { cause });
    });
    if (stopped) return;
    stream = await devices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
    });
    // Left while the camera was opening: it is given back at once.
    if (stopped) return stop();
    // Not fired when this code stops them.
    for (const track of stream.getTracks())
      track.addEventListener("ended", () => fail(new CameraLost()));
    video.srcObject = stream;
    // Whatever stops the picture here, it is not a permission being refused.
    await video.play().catch((cause: unknown) => {
      throw new Error("the picture did not play", { cause });
    });
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("no 2d canvas");

    function look(context: CanvasRenderingContext2D) {
      const { videoWidth, videoHeight } = video;
      if (videoWidth && videoHeight) {
        const scale = Math.min(1, MAX_WIDTH / videoWidth);
        canvas.width = Math.round(videoWidth * scale);
        canvas.height = Math.round(videoHeight * scale);
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const picture = context.getImageData(0, 0, canvas.width, canvas.height);
        // Labels are black on white, so the inverse is not looked for.
        const found = decode(picture.data, picture.width, picture.height, {
          inversionAttempts: "dontInvert",
        });
        if (found?.data && onCode(found.data)) return stop();
      }
      timer = window.setTimeout(next, PAUSE_MS, context);
    }
    // A picture that cannot be read ends the reading, and is said.
    function next(context: CanvasRenderingContext2D) {
      try {
        look(context);
      } catch (error) {
        fail(error);
      }
    }

    if (stopped) return;
    onReady();
    next(context);
  }

  start().catch(fail);
  return stop;
}
