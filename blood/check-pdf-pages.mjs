import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { createDrawing, pdfPageSize, toPDF } from "../src/index.ts";
import { isString } from "../src/guards.ts";
import sitePlan from "../examples/site-plan.ts";

function classic(objects, prefix = "", trailer = "") {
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
function packed(filter = "FlateDecode", encrypted = false) {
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
function streamChain(depth) {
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

export function checkPDFPages(engine) {
  function compare(input, page = 1) {
    const bytes = isString(input) ? Buffer.from(input, "latin1") : input;
    const expected = pdfPageSize(bytes, page);
    const actual = engine.pdfPageSize(bytes, page);
    assert.deepEqual(actual, expected);

    return actual;
  }

  const drawing = createDrawing({ units: "ft" });
  drawing.layout("A", { paper: "ANSI B" }, () => {});
  drawing.layout("B", { paper: "ARCH E" }, () => {});
  const sample = toPDF(drawing.build(), { deflate: deflateSync });
  compare(toPDF(sitePlan));

  for (const page of [1, "2", 3, 0, -1, "01", 1.5, null, NaN, Infinity, "1 ", "1".repeat(16)]) {
    compare(sample, page);
  }

  const first = classic([
    [1, "<< /Type /Catalog /Pages 2 0 R >>"],
    [2, "<< /Kids [3 0 R 4 0 R] /Count 1 /MediaBox [0 0 1224 792] /Rotate 90 >>"],
    [3, "<< /CropBox 5 0 R /Rotate null /UserUnit 2 >>"],
    [4, "<< /Medi#61Box [612 792 0 0] /Rotate 0 >>"],
    [5, "[-20 0 720 6 0 R]"],
    [6, "432"],
  ]);

  assert.deepEqual(compare(first), [12, 20]);
  assert.deepEqual(compare(first, "2"), [8.5, 11]);
  const prev = first.indexOf("xref\n");
  const update = classic([[5, "[0 0 144 216]"]], first, `/Prev ${prev}`);
  assert.deepEqual(compare(update), [6, 4]);
  compare(first.replace("1224 792", "0x48 072"));
  compare(first.replace("00000 n ", "00001 n "));
  compare(first.replace(/startxref\n\d+/, "startxref\n9999999999"));
  compare(first.replace("3 0 R 4 0 R", "2 0 R 4 0 R"));

  assert.deepEqual(compare(streamChain(8)), [1, 2]);
  assert.equal(compare(streamChain(256)), undefined);

  const modern = packed();
  assert.deepEqual(compare(modern), [22, 17]);
  compare(modern.replace(/startxref\n\d+/, "startxref\n1"));
  compare(packed("LZWDecode"));
  compare(packed("FlateDecode", true));
  compare(modern.replace("/Columns 4", "/Columns 9007199254740991"));
  compare(modern.replace("/W [1 2 1]", "/W [9 9 9]"));
  compare(modern.replace("/Length ", "/OtherX "));

  for (let end = 0; end < modern.length; end += 7) compare(modern.slice(0, end));

  const nested = (depth) =>
    "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages " +
    "<< /Kids [".repeat(depth) +
    "<< /MediaBox [0 0 72 144] >>" +
    "] >>".repeat(depth) +
    " >>";

  assert.deepEqual(compare(nested(126)), [1, 2]);
  assert.equal(compare(nested(128)), undefined);
  assert.equal(compare(".".repeat(1020) + first), undefined);
  assert.equal(compare("%PDF-1.5\n" + "(".repeat(4096)), undefined);
  assert.equal(engine.pdfPageSize("bad", 1), undefined);
}
