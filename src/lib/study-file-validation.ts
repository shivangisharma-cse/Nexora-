export const MAX_PDF_SIZE_BYTES = 20 * 1024 * 1024;

export type PdfUploadError = "type" | "size" | null;

export function getPdfUploadError(file: { name: string; type: string; size: number }): PdfUploadError {
  const isPdf = file.type === "application/pdf" || (!file.type && file.name.toLowerCase().endsWith(".pdf"));
  if (!isPdf) return "type";
  if (file.size > MAX_PDF_SIZE_BYTES) return "size";
  return null;
}