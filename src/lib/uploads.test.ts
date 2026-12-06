import { describe, expect, it } from "vitest";
import { cleanFileName, formatBytes, MAX_FILE_BYTES, sniffUpload, uploadProblem } from "./uploads";

const bytes = (...b: number[]) => new Uint8Array([...b, 0, 0, 0, 0]);

describe("what a document really is", () => {
  it("is read from its first bytes", () => {
    expect(sniffUpload(new TextEncoder().encode("%PDF-1.7\n..."))).toBe("application/pdf");
    expect(sniffUpload(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffUpload(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image/png");
    expect(sniffUpload(new TextEncoder().encode("<html><script>"))).toBeNull();
    expect(sniffUpload(new TextEncoder().encode("<svg xmlns="))).toBeNull();
    expect(sniffUpload(new Uint8Array())).toBeNull();
  });
});

describe("a document's name", () => {
  it("loses folders and odd characters, and takes the extension of what it is", () => {
    expect(cleanFileName("C:\\Users\\ana\\Atestado médico.PDF", "application/pdf")).toBe("Atestado médico.pdf");
    expect(cleanFileName("../../etc/passwd", "image/png")).toBe("passwd.png");
    expect(cleanFileName('foto<1>:"x".jpeg', "image/jpeg")).toBe("foto1x.jpg");
    expect(cleanFileName("declaracao.html", "application/pdf")).toBe("declaracao.pdf");
    expect(cleanFileName("", "image/png")).toBe("documento.png");
    expect(cleanFileName(".pdf", "application/pdf")).toBe("documento.pdf");
    expect(cleanFileName(`${"a".repeat(300)}.pdf`, "application/pdf")).toHaveLength(114);
  });
});

describe("before sending", () => {
  it("says what is wrong with a chosen file", () => {
    expect(uploadProblem({ name: "atestado.pdf", size: 200_000, type: "application/pdf" })).toBeNull();
    expect(uploadProblem({ name: "IMG_2041.HEIC.jpg", size: 1, type: "" })).toBeNull();
    expect(uploadProblem({ name: "vazio.pdf", size: 0, type: "application/pdf" })).toMatch(/vazio/);
    expect(uploadProblem({ name: "grande.jpg", size: MAX_FILE_BYTES + 1, type: "image/jpeg" })).toMatch(/o máximo é 4,0 MB/);
    expect(uploadProblem({ name: "carta.docx", size: 1000, type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })).toMatch(
      /PDF, JPEG ou PNG/,
    );
  });

  it("writes sizes the Angolan way", () => {
    expect(formatBytes(100)).toBe("1 KB");
    expect(formatBytes(320 * 1024)).toBe("320 KB");
    expect(formatBytes(1.4 * 1024 * 1024)).toBe("1,4 MB");
  });
});
