// The history of an asset, to be printed: what it is and everything that was
// recorded of it, in the words the screens use.
import type { AssetHistory } from "../dominio/asset-history";
import { MARGIN, pageNumbers, pdfmake, written } from "./pdf";

type Movement = AssetHistory["movements"][number];
type Order = AssetHistory["orders"][number];
type Inspection = AssetHistory["inspections"][number];

const STATES = {
  OPERATIVO: "Operativo",
  EN_MANTENCION: "En mantención",
  DE_BAJA: "De baja",
};
const MOVEMENTS = {
  assignment: "Asignación",
  return: "Devolución",
  transfer: "Traslado",
};
const ORDERS = { preventive: "Preventiva", corrective: "Correctiva" };
const ANSWERS = {
  CUMPLE: "Cumple",
  NO_CUMPLE: "No cumple",
  NO_APLICA: "No aplica",
};
const ROLES: Readonly<Record<string, string>> = {
  EncargadoMaterial: "Encargado de material",
};

function moved({ kind, person, from, to, dueOn }: Movement): string {
  const who = person ?? "una persona";
  switch (kind) {
    case "assignment":
      return `A ${who}.${dueOn ? ` Devolución comprometida: ${written(dueOn)}.` : ""}`;
    case "return":
      return `De ${who}.${to ? ` Queda en ${to}.` : ""}`;
    case "transfer":
      return from && to ? `De ${from} a ${to}.` : `A ${to ?? "otro lugar"}.`;
  }
}

const stands = ({ status, doneOn }: Order) =>
  status === "open"
    ? "Abierta"
    : status === "cancelled" || !doneOn
      ? "Anulada"
      : `Realizada el ${written(doneOn)}`;

/** A table whose headings are repeated on every page it goes on to. */
const table = (widths: number[], headings: string[], rows: unknown[][]) => ({
  table: {
    headerRows: 1,
    // All fixed: only then is a word longer than its column broken.
    widths,
    body: [headings.map((text) => ({ text, bold: true })), ...rows],
  },
});

/** Lines across the page, of a fixed width so that a long word is broken. */
const block = (content: unknown[]) => ({
  layout: "noBorders",
  table: { widths: [515], body: content.map((line) => [line]) },
});

const inspected = ({ day, outcome, by, role, items }: Inspection) => {
  const signed = ROLES[role] ?? role;
  return [
    {
      text: `${written(day)} - ${outcome === "APROBADA" ? "Aprobada" : "Reprobada"}`,
      bold: true,
      margin: [0, 6, 0, 0],
    },
    by
      ? `Firmada por ${by} (${signed})`
      : `Firmada por una cuenta con el rol ${signed}`,
    ...items.map(({ text, critical, answer, note }) => ({
      text: `${ANSWERS[answer]}${critical ? " (crítico)" : ""}: ${text}${note ? `\n${note}` : ""}`,
      margin: [10, 0, 0, 0],
    })),
  ];
};

function section(title: string, rows: unknown[], nothing: string) {
  return [
    { text: title, fontSize: 13, bold: true, margin: [0, 14, 0, 4] },
    ...(rows.length > 0 ? rows : [nothing]),
  ];
}

function retired({ day, reason }: NonNullable<AssetHistory["decommission"]>) {
  // One recorded before bajas had a day and a reason has neither, and a table
  // with no rows cannot be drawn.
  const lines = [
    day && `Fecha de baja: ${written(day)}`,
    reason && `Motivo: ${reason}`,
  ].filter(Boolean);
  return section(
    "Baja",
    lines.length > 0 ? [block(lines)] : [],
    "No se registró cuándo ni por qué.",
  );
}

export function drawAssetHistory(history: AssetHistory): Promise<Buffer> {
  const { asset, decommission, movements, orders, inspections } = history;
  const lines = [
    `Código: ${asset.code}`,
    `Nombre: ${asset.name}`,
    `Categoría: ${asset.category}`,
    asset.brand && `Marca: ${asset.brand}`,
    asset.model && `Modelo: ${asset.model}`,
    asset.serialNumber && `Número de serie: ${asset.serialNumber}`,
    asset.acquisitionDate &&
      `Fecha de adquisición: ${written(asset.acquisitionDate)}`,
    `Estado: ${STATES[asset.state]}`,
    `Fecha: ${written(history.day)}`,
  ].filter(Boolean);
  return pdfmake
    .createPdf({
      pageSize: "A4",
      pageMargins: MARGIN,
      info: { title: "Historial del activo" },
      defaultStyle: { fontSize: 10 },
      footer: pageNumbers,
      content: [
        { text: "Historial del activo", fontSize: 18, bold: true },
        block([history.organization, ...lines]),
        ...(decommission ? retired(decommission) : []),
        ...section(
          "Movimientos",
          movements.length > 0
            ? [
                table(
                  [60, 70, 340],
                  ["Fecha", "Movimiento", "Detalle"],
                  movements.map((movement) => [
                    written(movement.day),
                    MOVEMENTS[movement.kind],
                    movement.note
                      ? `${moved(movement)}\n${movement.note}`
                      : moved(movement),
                  ]),
                ),
              ]
            : [],
          "No tiene movimientos.",
        ),
        ...section(
          "Órdenes de trabajo",
          orders.length > 0
            ? [
                table(
                  [60, 60, 260, 85],
                  ["Abierta el", "Tipo", "Detalle", "Estado"],
                  orders.map((order) => [
                    written(order.openedOn),
                    ORDERS[order.kind],
                    order.about,
                    stands(order),
                  ]),
                ),
              ]
            : [],
          "No tiene órdenes de trabajo.",
        ),
        ...section(
          "Inspecciones",
          inspections.map((inspection) => block(inspected(inspection))),
          "No tiene inspecciones.",
        ),
      ],
    })
    .getBuffer();
}
