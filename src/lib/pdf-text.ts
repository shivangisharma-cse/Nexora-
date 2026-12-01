export interface ExtractedPdfText {
  text: string;
  pageCount: number;
}

export async function extractPdfText(file: Blob): Promise<ExtractedPdfText> {
  const [pdfjs, workerAsset] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerAsset.default;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data: bytes });

  try {
    const document = await loadingTask.promise;
    const pages: string[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const pageText = content.items
        .filter((item) => "str" in item)
        .map((item) => "str" in item ? item.str : "")
        .filter((value) => value.trim().length > 0)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (pageText) pages.push(pageText);
      page.cleanup();
    }
    return { text: pages.join("\n\n"), pageCount: document.numPages };
  } finally {
    await loadingTask.destroy();
  }
}