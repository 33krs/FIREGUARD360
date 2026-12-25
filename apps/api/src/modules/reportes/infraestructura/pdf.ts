// pdfmake as every document here uses it.
import path from "node:path";
import pdfmake from "pdfmake";
import fonts from "pdfmake/fonts/Roboto";

const fontDirectory =
  path.resolve(path.dirname(fonts.Roboto.normal)) + path.sep;
pdfmake.setFonts(fonts);
// A document is made of what it is given: it reads its fonts and no more.
pdfmake.setUrlAccessPolicy(() => false);
// Resolved first: a path may start in that directory and climb out of it.
pdfmake.setLocalAccessPolicy((file) =>
  path.resolve(file).startsWith(fontDirectory),
);

export { fonts, pdfmake };

/** The margin of the pages that are read and not stuck on things. */
export const MARGIN = 40;

export const written = (day: string) => day.split("-").reverse().join("/");

export const pageNumbers = (page: number, pages: number) => ({
  text: `Página ${page} de ${pages}`,
  alignment: "center",
  fontSize: 8,
});
