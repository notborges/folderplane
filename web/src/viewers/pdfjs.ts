// PDF.js is large, so it loads the first time a PDF is shown rather than with the app.
let pdfjsModule: Promise<typeof import("pdfjs-dist")> | null = null;

export function loadPdfjs() {
  pdfjsModule ??= Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]).then(([pdfjs, worker]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs;
  });
  return pdfjsModule;
}
