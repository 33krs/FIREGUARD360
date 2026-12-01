// Scanning a code with the camera on a phone-sized touch screen: the real API,
// the real Vite dev server and Chromium, whose camera plays a video of a code.
const console = require("node:console");
const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { accounts, onPage, startWeb } = require("./web-harness.cjs");
const root = process.env.RUNTIME_DIR;
const { createDatabaseClient } = require(path.join(root, "common/database.js"));
const { seedStartingCategories } = require(
  path.join(root, "modules/inventario/aplicacion/starting-categories.js"),
);
const { issueQrToken } = require(
  path.join(root, "modules/inventario/dominio/qr-token.js"),
);
// The web's own copies, to draw codes as it does.
const fromWeb = createRequire(
  path.join(__dirname, "../../apps/web/package.json"),
);
const { createElement } = fromWeb("react");
const { renderToStaticMarkup } = fromWeb("react-dom/server");
const { QRCodeSVG } = fromWeb("qrcode.react");

const FOREIGN = "Este código QR no es de un activo de este sistema.";
const HINT =
  "También puede leer la etiqueta con la cámara del teléfono, que abre la ficha.";
const OPENING = "Abriendo la cámara…";
const SCAN = "Escanear código QR";
const WIDTH = 640;
const HEIGHT = 480;
const SIDE = 400;

/** A picture of the code saying `text`, as an address a page can load. */
function drawing(text) {
  const svg = renderToStaticMarkup(
    createElement(QRCodeSVG, {
      value: text,
      size: SIDE,
      level: "Q",
      marginSize: 4,
      xmlns: "http://www.w3.org/2000/svg",
    }),
  );
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

/** Write the video the camera plays: the code saying `text`. */
async function film(page, file, text) {
  const luma = await page.evaluate(
    async ({ source, width, height, side }) => {
      const picture = new globalThis.Image();
      picture.src = source;
      await picture.decode();
      const canvas = globalThis.document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      context.fillStyle = "white";
      context.fillRect(0, 0, width, height);
      context.drawImage(picture, (width - side) / 2, (height - side) / 2);
      const { data } = context.getImageData(0, 0, width, height);
      return Array.from({ length: width * height }, (_, i) => data[i * 4]);
    },
    {
      source: drawing(text),
      width: WIDTH,
      height: HEIGHT,
      side: SIDE,
    },
  );
  // A grey picture in the format Chromium reads: no colour in either plane.
  const frame = Buffer.concat([
    Buffer.from("FRAME\n"),
    Buffer.from(luma),
    Buffer.alloc((WIDTH * HEIGHT) / 2, 128),
  ]);
  const header = `YUV4MPEG2 W${WIDTH} H${HEIGHT} F30:1 Ip A1:1 C420jpeg\n`;
  fs.writeFileSync(file, Buffer.concat([Buffer.from(header), frame, frame]));
}

(async () => {
  const db = createDatabaseClient(process.env.DATABASE_URL);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fireguard-camera-"));
  const video = path.join(scratch, "camera.y4m");
  let web;
  try {
    const person = await accounts(db);
    const keeper = await person([["Cuartel (cámara)", "EncargadoMaterial"]]);
    const [station] = keeper.organizations;
    const both = await person([
      ["Primera (cámara)", "Consulta"],
      ["Segunda (cámara)", "Consulta"],
    ]);
    await seedStartingCategories(db, station.id);
    const category = await db.category.findFirst({
      where: { organizationId: station.id, name: "Casco" },
    });
    const place = await db.place.create({
      data: { organizationId: station.id, name: "Sala", nameKey: "sala" },
    });
    const asset = await db.asset.create({
      data: {
        organizationId: station.id,
        categoryId: category.id,
        placeId: place.id,
        code: "CAM-01",
        codeKey: "cam-01",
        name: "Casco escaneado",
        state: "OPERATIVO",
        qrToken: issueQrToken(),
      },
    });

    web = await startWeb(
      db,
      {
        isMobile: true,
        hasTouch: true,
        userAgent:
          "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Mobile Safari/537.36",
      },
      [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        `--use-file-for-fake-video-capture=${video}`,
      ],
    );
    const { origin, asked, newPage } = web;
    // The real camera, watched: what was asked of it and whether each track was
    // given back. `refuse` and `hold` stand for what a person or a device does.
    await web.context.addInitScript(() => {
      const { navigator, DOMException } = globalThis;
      const devices = navigator.mediaDevices;
      const real = devices.getUserMedia.bind(devices);
      const camera = { tracks: [], asked: [], refuse: null, hold: null };
      globalThis.camera = camera;
      devices.getUserMedia = async (constraints) => {
        camera.asked.push(constraints);
        await camera.hold;
        if (camera.refuse) throw new DOMException("", camera.refuse);
        const stream = await real(constraints);
        camera.tracks.push(...stream.getTracks());
        return stream;
      };
    });
    const page = await newPage();
    const ui = onPage(() => page, origin);
    const { heading, alerts, says, button, link, at, fits } = ui;
    const assetRoute = `/organizaciones/${station.id}/activos/${asset.id}`;
    const lookups = () =>
      asked.filter((line) => line.startsWith("GET /api/v1/qr/"));
    const states = () =>
      page.evaluate(() =>
        globalThis.camera.tracks.map((track) => track.readyState),
      );
    const set = (values) =>
      page.evaluate((next) => {
        Object.assign(globalThis.camera, next);
      }, values);
    const scan = () => link(SCAN).click();

    await page.goto(`${origin}/ingresar`);
    await ui.signIn(keeper);
    await ui.inside(station.name);

    // One tap from the organization, and the code in front of the camera opens
    // its asset. The camera is given back.
    await film(page, video, `${origin}/q/${asset.qrToken}`);
    await scan();
    await at(assetRoute);
    await heading(asset.name);
    assert.deepEqual(await states(), ["ended"]);
    assert.deepEqual(await page.evaluate(() => globalThis.camera.asked[0]), {
      audio: false,
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
    });
    // Only the scanned code was looked up (twice in development, where React
    // mounts a screen twice).
    assert.deepEqual(
      [...new Set(lookups())],
      [`GET /api/v1/qr/${asset.qrToken}`],
    );
    const looked = lookups().length;

    // Back returns to the camera. Another system's code is said and not
    // followed, and the camera keeps looking.
    await film(page, video, `https://otro.example/q/${asset.qrToken}`);
    await page.goBack();
    await at("/escanear");
    await heading(SCAN);
    await says(FOREIGN);
    await page.locator("video").waitFor();
    await fits();
    assert.equal(lookups().length, looked);
    assert.equal((await states()).at(-1), "live");
    await link("Volver al inicio").click();
    await ui.inside(station.name);
    assert.deepEqual(await states(), ["ended", "ended"]);

    // Left while the camera was still opening, it is given back all the same.
    await page.evaluate(() => {
      const { camera, Promise } = globalThis;
      camera.hold = new Promise((resolve) => (camera.release = resolve));
    });
    await scan();
    await says(OPENING);
    await link("Volver al inicio").click();
    await ui.inside(station.name);
    await page.evaluate(() => globalThis.camera.release());
    await page.waitForFunction(
      () =>
        globalThis.camera.tracks.length === 3 &&
        globalThis.camera.tracks.every((track) => track.readyState === "ended"),
    );
    await set({ hold: null });

    // A refused permission and a missing camera are explained, and can be
    // tried again.
    await set({ refuse: "NotAllowedError" });
    await scan();
    await alerts(/^No se permitió usar la cámara\./);
    await says(HINT);
    await fits();
    await set({ refuse: "NotFoundError" });
    await button("Reintentar").click();
    await alerts(/^No se encontró una cámara en este dispositivo\./);
    await set({ refuse: null });
    await film(page, video, `${origin}/q/${asset.qrToken}`);
    await button("Reintentar").click();
    await at(assetRoute);

    // A camera already given is given back when what follows fails.
    await page.evaluate(() => {
      const { HTMLMediaElement, Promise } = globalThis;
      const { play } = HTMLMediaElement.prototype;
      HTMLMediaElement.prototype.play = () => Promise.reject(new Error("play"));
      globalThis.camera.mend = () => {
        HTMLMediaElement.prototype.play = play;
      };
    });
    await ui.visit("/escanear");
    await alerts(/^No se pudo abrir la cámara\./);
    assert.deepEqual([...new Set(await states())], ["ended"]);
    await page.evaluate(() => globalThis.camera.mend());
    await link("Volver al inicio").click();
    await ui.inside(station.name);

    // From here the picture is drawn in the page, as tall as a phone's, so that
    // it can change while the camera stays open.
    await page.evaluate(() => {
      const { camera, document, navigator, setInterval } = globalThis;
      navigator.mediaDevices.getUserMedia = async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 720;
        canvas.height = 1280;
        const context = canvas.getContext("2d");
        const paint = () => {
          context.fillStyle = "white";
          context.fillRect(0, 0, canvas.width, canvas.height);
          if (camera.picture)
            context.drawImage(camera.picture, 160, 440, 400, 400);
        };
        paint();
        setInterval(paint, 50);
        const stream = canvas.captureStream(30);
        camera.tracks.push(...stream.getTracks());
        return stream;
      };
    });
    const show = (text) =>
      page.evaluate(async (source) => {
        const picture = new globalThis.Image();
        picture.src = source;
        await picture.decode();
        globalThis.camera.picture = picture;
      }, drawing(text));

    // The camera goes on looking after another system's code, and takes the
    // asset's one when it comes into view.
    await show(`https://otro.example/q/${asset.qrToken}`);
    await scan();
    await says(FOREIGN);
    // Said where it is seen, on a short phone too.
    await page.setViewportSize({ width: 360, height: 640 });
    const box = await page.getByText(FOREIGN).boundingBox();
    assert.ok(box.y + box.height <= 640, "the message is below the screen");
    await page.setViewportSize({ width: 360, height: 740 });
    await show(`${origin}/q/${asset.qrToken}`);
    await at(assetRoute);
    assert.deepEqual([...new Set(await states())], ["ended"]);

    // A camera lost while reading is said, and can be tried again.
    await page.evaluate(() => {
      globalThis.camera.picture = undefined;
    });
    await scan();
    await page.waitForFunction(
      (opening) =>
        globalThis.camera.tracks.at(-1)?.readyState === "live" &&
        !globalThis.document.body.innerText.includes(opening),
      OPENING,
    );
    await page.evaluate(() => {
      const track = globalThis.camera.tracks.at(-1);
      track.stop();
      track.dispatchEvent(new globalThis.Event("ended"));
    });
    await alerts(/^Se interrumpió el uso de la cámara\./);
    await button("Reintentar").click();
    await show(`${origin}/q/${asset.qrToken}`);
    await at(assetRoute);

    // A browser that offers no camera, as over plain HTTP.
    await page.evaluate(() => {
      Object.defineProperty(globalThis.navigator, "mediaDevices", {
        value: undefined,
        configurable: true,
      });
    });
    await ui.visit("/escanear");
    await alerts(/HTTPS/);

    // The reading library may not arrive: a lost connection, or a page older
    // than the last deployment. Loading the page again is what mends it.
    const reader = /jsqr/i;
    await page.route(reader, (route) => route.abort());
    await page.goto(`${origin}/escanear`);
    await alerts(
      /^No se pudo cargar el lector de códigos\. Recargue la página/,
    );
    await says(HINT);
    assert.deepEqual(await states(), []);
    await page.unroute(reader);
    await button("Recargar la página").click();
    await at(assetRoute);

    // Whoever has several organizations scans before choosing one.
    await page.goto(`${origin}/organizaciones`);
    await ui.inside(station.name);
    await button("Cerrar sesión").click();
    await at("/ingresar");
    await ui.signIn(both);
    await heading("Elija una organización");
    await set({ refuse: "NotFoundError" });
    await scan();
    await at("/escanear");
    await heading(SCAN);

    assert.deepEqual(web.problems, []);
    console.log("PASS scanning with the camera in Chromium");
    process.exitCode = 0;
  } finally {
    await web?.close();
    await db.$disconnect();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
