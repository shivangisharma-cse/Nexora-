import { describe, expect, it } from "vitest";

import { getPdfUploadError, MAX_PDF_SIZE_BYTES } from "@/lib/study-file-validation";

describe("PDF upload validation", () => {
  it("accepts PDFs up to the 20 MB storage limit", () => {
    expect(getPdfUploadError({ name: "lecture.pdf", type: "application/pdf", size: MAX_PDF_SIZE_BYTES })).toBeNull();
  });

  it("rejects files larger than 20 MB and non-PDF formats", () => {
    expect(getPdfUploadError({ name: "lecture.pdf", type: "application/pdf", size: MAX_PDF_SIZE_BYTES + 1 })).toBe("size");
    expect(getPdfUploadError({ name: "notes.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", size: 1024 })).toBe("type");
  });
});