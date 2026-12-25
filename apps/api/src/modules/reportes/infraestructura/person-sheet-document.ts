// The sheet of what a person holds, to be printed and signed.
import type { PersonSheet } from "../dominio/person-sheet";
import { pdfmake } from "./pdf";

const MARGIN = 40;

const written = (day: string) => day.split("-").reverse().join("/");

/** With the dots a RUT is read with. */
const rut = (stored: string) => stored.replace(/\B(?=(\d{3})+-)/g, ".");

function held(assets: PersonSheet["assets"]) {
  if (assets.length === 0) return { text: "No tiene material asignado." };
  const headings = ["Código", "Nombre", "Desde", "Devolver el"];
  return {
    table: {
      // Repeated on every page the table goes on to.
      headerRows: 1,
      dontBreakRows: true,
      // All fixed: only then is a word longer than its column broken.
      widths: [120, 225, 60, 60],
      body: [
        headings.map((text) => ({ text, bold: true })),
        ...assets.map(({ code, name, since, dueOn }) => [
          code,
          name,
          written(since),
          dueOn ? written(dueOn) : "-",
        ]),
      ],
    },
  };
}

const signature = (who: string) => ({
  // Fixed, so that a word longer than the column is broken.
  width: 250,
  stack: [
    "______________________________",
    { text: `Firma ${who}`, margin: [0, 4, 0, 0] },
  ],
  alignment: "center",
});

export function drawPersonSheet(sheet: PersonSheet): Promise<Buffer> {
  const { name } = sheet.person;
  return pdfmake
    .createPdf({
      pageSize: "A4",
      pageMargins: MARGIN,
      info: { title: "Hoja de cargo" },
      defaultStyle: { fontSize: 10 },
      footer: (page: number, pages: number) => ({
        text: `Página ${page} de ${pages}`,
        alignment: "center",
        fontSize: 8,
      }),
      content: [
        { text: "Hoja de cargo", fontSize: 18, bold: true },
        { text: sheet.organization, margin: [0, 2, 0, 12] },
        `Nombre: ${name}`,
        `RUT: ${rut(sheet.person.rut)}`,
        { text: `Fecha: ${written(sheet.day)}`, margin: [0, 0, 0, 12] },
        held(sheet.assets),
        // Kept together: a line to sign is nothing without what says whose, and
        // it may fall on a page of its own, which says what is signed for.
        {
          unbreakable: true,
          margin: [0, 12, 0, 0],
          stack: [
            `Total de activos: ${sheet.assets.length}`,
            {
              margin: [0, 48, 0, 0],
              columnGap: 15,
              columns: [
                signature(`de ${name}`),
                signature("del Encargado de Material"),
              ],
            },
          ],
        },
      ],
    })
    .getBuffer();
}
