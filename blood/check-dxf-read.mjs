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
  await compare("999\n" + "x".repeat(1 << 20) + "\n0\nEOF\n");
  await compare("999\na\n".repeat(14000) + "0\nEOF\n");

  for (const bad of [
    "AutoCAD Binary DXF\r\n\x1a\0",
    "0\nSECTION\n+2\nHEADER\n",
    "1234567\nx\n",
    "0x0\nEOF\n",
    "1e1\nx\n",
    "0\nENDSEC\n\n\n",
    "0\nENDSEC\n  9\r\n",
    "0\nENDSEC\n" + "x".repeat(100),
  ]) {
    await reject(bad);
    await reject(bad, 3);
  }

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
