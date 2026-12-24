import assert from "node:assert/strict";
import { createDrawing, readDXF, ReadError, toDXF } from "../src/index.ts";

const encoder = new TextEncoder();

async function* chunks(bytes, size) {
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}

export async function checkDXFRead(engine) {
  assert.notEqual(engine.readDXF, readDXF);

  async function compare(input, options, size) {
    const source = () => (size ? chunks(input, size) : input);
    const expected = await readDXF(source(), options);
    assert.deepEqual(await engine.readDXF(source(), options), expected);
  }

  async function reject(text, size) {
    const source = () => (size ? chunks(encoder.encode(text), size) : text);
    const expected = await readDXF(source()).catch((error) => error);
    assert.ok(expected instanceof ReadError);
    await assert.rejects(
      engine.readDXF(source()),
      (error) => error instanceof ReadError && error.message === expected.message,
    );
  }

  for (const dxf of ["R12", "R2018"]) {
    const draft = createDrawing({ dxf });
    draft.line([1, 2], [5, 7]);
    draft.text([3, 4], "Café Ø 微 ^J \\U+00E9");
    const text = toDXF(draft.build());
    const bytes = encoder.encode(text);
    await compare(text);
    await compare(bytes, { geometry: true });
    await compare(
      bytes,
      {
        geometry: true,
        only: {
          areas: [
            [
              [0, 0],
              [10, 10],
            ],
          ],
        },
      },
      37,
    );
  }

  // A partial read keeps a paragraph whose tall letters or columns can reach
  // the area, so copies stand further and further from it.
  const d = createDrawing({ units: "in" });

  for (const [i, value] of ["\\H2;a", "\\H4x;a", "\\W3;a", "\\H10;a", "\\H1;\\H3x;b"].entries()) {
    for (let x = 2; x < 300; x *= 1.2) d.paragraph(value, { at: [x, i], height: 0.5 });
  }

  for (const columns of [
    { count: 3, height: 2, gutter: 3 },
    { heights: [2, 9, 3], gutter: 1 },
  ]) {
    for (let x = 2; x < 300; x *= 1.2)
      d.paragraph("one two three", { at: [x, 0], height: 0.5, width: 4, columns });
  }

  const words = toDXF(d.build()).replaceAll("\\H10;", "\\H1e1;");

  const corner = [
    [-1, -1],
    [0, 0],
  ];

  await compare(words, { geometry: true, only: { areas: [corner] } });

  // Styles marked annotative, and an insert with a color from a color book.
  const styled = createDrawing({ units: "in" });
  styled.textStyle({ name: "NOTE", font: "Arial" });
  styled.dimensionStyle({
    name: "SIZE",
    textHeight: 0.1,
    arrowSize: 0.1,
    extensionOffset: 0.05,
    extensionBeyond: 0.1,
    textGap: 0.05,
    precision: 2,
  });
  styled.block("PART", {}, () => styled.line([0, 0], [1, 0]));
  styled.layout("A-1", { paper: "ANSI A" }, () => styled.insert("PART", [5, 5]));

  const flags = "1001\nAcadAnnotative\n1000\nAnnotativeData\n1002\n{\n1070\n1\n1070\n1\n1002\n}\n";
  const lines = toDXF(styled.build()).split("\r\n");
  let kind;
  let extended = "";

  for (let i = 0; i + 1 < lines.length; i += 2) {
    if (lines[i] === "0") {
      if (kind === "STYLE" || kind === "DIMSTYLE") extended += flags;

      if (kind === "INSERT") extended += "430\nBOOK$RED 1\n";
      kind = lines[i + 1];
    }

    extended += lines[i] + "\n" + lines[i + 1] + "\n";
  }

  const listed = await readDXF(extended);
  const styles = [...listed.textStyles, ...listed.dimensionStyles];
  assert.ok(styles.every((style) => style.annotative));
  await compare(extended);
  await compare(extended, { geometry: true });

  const header = "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1015\n9\n$DWGCODEPAGE\n3\n";
  const layer = "\n0\nENDSEC\n0\nSECTION\n2\nTABLES\n0\nLAYER\n2\nCaf";
  const end = "\n0\nENDSEC\n0\nEOF";

  for (const [page, bytes] of [
    ["DOS437", [0x82]],
    ["ANSI_1252", [0xe9]],
    ["ANSI_932", [0x82, 0xa0]],
  ]) {
    const head = encoder.encode(header + page + layer);
    await compare(new Uint8Array([...head, ...bytes, ...encoder.encode(end)]), {}, 1);
  }

  // The Latin-1 header pass skips this padded code. Once decoded as
  // UTF-8 the code is valid, but it cannot retroactively change the page.
  const padded = header.replace("\n9\n", "\n\u30009\u00a0\n") + "ANSI_1252" + layer + "é 雪" + end;
  await compare(encoder.encode(padded));
  await compare(encoder.encode(padded), {}, 1);

  // A number that is only white space, in any script, is one not given. A color
  // and a linetype scale then take their defaults instead of zero.
  const blanks = [
    "",
    " ",
    "\u00a0",
    "\u1680",
    "\u2003",
    "\u202f",
    "\u205f",
    "\u3000",
    "\ufeff",
    "é",
  ];

  const points = blanks.map((v) => "\n0\nPOINT\n10\n1\n20\n2\n48\n" + v + "\n62\n" + v);
  await compare("0\nSECTION\n2\nENTITIES" + points.join("") + end, { geometry: true });

  // Strings are already UTF-8, even with a legacy header. Split the BOM,
  // CRLF, whitespace around a signed code, and a four-byte scalar.
  await compare(header + "DOS850" + layer + "é 雪🧭" + end);

  const unicode =
    "\ufeff0\r\nSECTION\n2\nTABLES\n0\nLAYER\n\u3000000002\u00a0\n雪🧭\r\n-1\nx" + end;

  await compare(encoder.encode(unicode), {}, 1);
  // A BOM within a long value belongs to that value.
  await compare(unicode.replace("雪🧭", "\ufeffa long name 雪🧭"));
  await compare("0\nSECTION\n2\nENTITIES\n0\nMLEADER\n310\nff\n1004\naa" + end, { geometry: true });
  await compare("0\nENDSEC\n-0\n \tEOF \r\nbad\nx\n" + "x".repeat(1 << 20));
  // Zero is signed and padded like any other code. Preserve the literal
  // record name even when its trimmed spelling stops the byte stream.

  for (const text of [
    "0\nENDSEC\n-0\n \tEOF \r\nbad\nx",
    "\u3000-000000\u00a0\nEOF\r\nbad\nx",
    "0\nSECTION\n2\n\u00a0ENTITIES\ufeff\n0\nPOINT\n10\n1\n20\n2" + end,
    "0\nENDSEC\n\u3000-000000\u00a0\r\n\ufeffEOF\u2029\nbad\nx",
    "0\nENDSEC\n" + " ".repeat(80) + "-000000\t\nEOF\r\nbad\nx",
    "0\nENDSEC\n-0\n ENDSEC \n-0\n SECTION \n0\nEOF\n",
    "0\nSECTION\n2\nENTITIES\n-0\n LINE \n5\n10\n-0\n MLEADER \n5\n11" + end,
    "0\nSECTION\n2\nENTITIES\n-0\n EOF \r\nbad\nx",
  ]) {
    await compare(text);
    await compare(encoder.encode(text), { geometry: true });
    await compare(encoder.encode(text), { geometry: true }, 1);
  }

  await compare("999\n" + "x".repeat(1 << 20) + "\n0\nEOF\n");
  await compare("999\na\n".repeat(14000) + "0\nEOF\n");

  for (const bad of [
    "AutoCAD Binary DXF\r\n\x1a\0",
    "0\nSECTION\n+2\nHEADER\n",
    "1234567\nx\n",
    "0x0\nEOF\n",
    "0\nENDSEC\n\u0085-0\nEOF\n",
    "0\nENDSEC\n-0000000\n EOF \n",
    "0\nENDSEC\n- 0\nEOF\n",
    "0\nENDSEC\n-0\n\u0085EOF\nbad\nx",
    "1e1\nx\n",
    "0\nENDSEC\n\n\n",
    "0\nENDSEC\n  9\r\n",
    "0\nENDSEC\n" + "x".repeat(100),
  ]) {
    await reject(bad);
    await reject(bad, 3);
  }

  // The carriage return counts toward the line limit before it is stripped.
  await reject("0\nENDSEC\n999\n" + "x".repeat(1 << 20) + "\r\n0\nEOF\n");
  await reject("0\nENDSEC\n999\n" + "x".repeat((1 << 20) + 1) + "\n", 16384);
  await reject("0\nENDSEC\n" + "x".repeat((1 << 20) + 1) + "\ny\n");

  await reject("999\n" + "x".repeat((4 << 20) + 1), 32768);

  // Parsing must fail on this chunk, before the iterator is asked for more.
  async function* broken() {
    yield encoder.encode("0\nENDSEC\nbad\nvalue\n");
    throw new Error("read past a malformed group");
  }

  await assert.rejects(engine.readDXF(broken()), ReadError);
}
