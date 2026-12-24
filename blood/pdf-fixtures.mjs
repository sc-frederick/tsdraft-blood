// Small PDFs with the parts a page reader has to follow: cross-reference
// tables and streams, object streams, updates and nested page trees.
import { deflateSync } from "node:zlib";

export function classic(objects, prefix = "", trailer = "") {
  let pdf = prefix || "%PDF-1.4\n";
  let rows = "xref\n";

  for (const [n, value] of objects) {
    rows += `${n} 1\n${String(pdf.length).padStart(10, "0")} 00000 n \n`;
    pdf += `${n} 0 obj\n${value}\nendobj\n`;
  }

  return (
    pdf + rows + `trailer\n<< /Root 1 0 R /Size 7 ${trailer} >>\nstartxref\n${pdf.length}\n%%EOF\n`
  );
}

// All three page-tree objects live in one compressed object stream. Use
// different predictor filters for its cross-reference rows, including Paeth.
export function packed(filter = "FlateDecode", encrypted = false) {
  let pdf = "%PDF-1.5\n";

  const bodies = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Kids [3 0 R] /MediaBox [0 0 612 792] /Rotate -90 >>",
    "<< /Type /Page /UserUnit 2 >>",
  ];

  let header = "";
  let body = "";

  for (const [i, value] of bodies.entries()) {
    header += `${i + 1} ${body.length} `;
    body += value + "\n";
  }

  const data = deflateSync(header + body);
  const offset = pdf.length;
  pdf += `4 0 obj\n<< /Type /ObjStm /N 3 /First ${header.length} /Filter [/${filter}] /Length ${data.length} >>\n`;
  pdf += "stream\n" + data.toString("latin1") + "\nendstream\nendobj\n";
  const start = pdf.length;

  const rows = [
    [0, 0, 0, 0, 0],
    [1, 2, -2, 4, -4],
    [2, 0, 0, 0, 1],
    [3, 1, -1, 2, 0],
    [4, -1, 0, offset - 4, -offset],
  ];

  const encoded = deflateSync(Uint8Array.from(rows.flat()));

  pdf += "5 0 obj\n<< /Type /XRef /Root 1 0 R /Size 6 /Index [0 5] /W [1 2 1] ";

  if (encrypted) pdf += "/Encrypt 9 0 R ";
  pdf += `/Filter /FlateDecode /DecodeParms [<< /Predictor 15 /Columns 4 >>] /Length ${encoded.length} >>\n`;
  pdf += "stream\n" + encoded.toString("latin1") + "\nendstream\nendobj\n";

  return pdf + `startxref\n${start}\n%%EOF\n`;
}

// The count of each object stream is itself packed in the next one.
// The first packed value supplies the page box, so the entire chain matters.
export function streamChain(depth) {
  let pdf = "%PDF-1.5\n";
  const rows = Buffer.alloc((2 + 2 * depth) * 6);

  function loose(n) {
    rows[6 * n] = 1;
    rows.writeUInt32BE(pdf.length, 6 * n + 1);
  }

  loose(1);
  pdf += "1 0 obj << /Type /Catalog /Pages << /MediaBox 2 0 R >> >> endobj\n";

  for (let i = 0; i < depth; i++) {
    const number = 2 + i;
    const stream = number + depth;
    const header = number + " 0 ";
    const body = header + (i === 0 ? "[0 0 72 144]" : "1");
    const count = i + 1 === depth ? "1" : number + 1 + " 0 R";
    rows[6 * number] = 2;
    rows.writeUInt32BE(stream, 6 * number + 1);
    loose(stream);
    pdf += `${stream} 0 obj << /Type /ObjStm /N ${count} /First ${header.length} /Length ${body.length} >>\n`;
    pdf += `stream\n${body}\nendstream\nendobj\n`;
  }

  const at = pdf.length;
  const size = 2 + 2 * depth;
  pdf += `${size} 0 obj << /Type /XRef /Root 1 0 R /Size ${size + 1} /Index [0 ${size}] /W [1 4 1] /Length ${rows.length} >>\n`;
  pdf += "stream\n" + rows.toString("latin1") + "\nendstream\nendobj\n";

  return pdf + `startxref\n${at}\n%%EOF\n`;
}

export const nested = (depth) =>
  "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages " +
  "<< /Kids [".repeat(depth) +
  "<< /MediaBox [0 0 72 144] >>" +
  "] >>".repeat(depth) +
  " >>";
