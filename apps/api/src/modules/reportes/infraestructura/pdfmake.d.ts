// The little of pdfmake 0.3 that the label sheets use; it ships no types.
declare module "pdfmake" {
  const pdfmake: {
    setFonts(fonts: object): void;
    setUrlAccessPolicy(policy: (url: string) => boolean): void;
    setLocalAccessPolicy(policy: (file: string) => boolean): void;
    createPdf(definition: object): { getBuffer(): Promise<Buffer> };
  };
  export default pdfmake;
}

declare module "pdfmake/fonts/Roboto" {
  const fonts: { Roboto: { normal: string; bold: string } };
  export default fonts;
}

// Internal: what pdfmake measures text with. The version is pinned.
declare module "pdfmake/js/PDFDocument" {
  const PDFDocument: new (
    fonts: object,
    images: object,
    patterns: object,
    attachments: object,
    options: { autoFirstPage: boolean },
  ) => {
    provideFont(
      family: string,
      bold: boolean,
    ): { widthOfString(text: string, size: number): number };
  };
  export default PDFDocument;
}

// Internal: what draws pdfmake's own `qr` node. The version is pinned.
declare module "pdfmake/js/qrEnc" {
  const qr: {
    measure(node: { qr: string; eccLevel: "Q"; fit: number }): {
      _canvas: { x: number; y: number; w: number }[];
    };
  };
  export default qr;
}
