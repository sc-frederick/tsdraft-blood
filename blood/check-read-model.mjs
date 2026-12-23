import assert from "node:assert/strict";
import { createDrawing, readDXF, toDXF, ReadError } from "../src/index.ts";
import permit from "../examples/plan-set/set.ts";
import { createEngine } from "./engine.mjs";

export async function checkReadModel(call) {
  let hits = 0;

  const engine = createEngine((name, ...args) => {
    const result = call(name, ...args);

    if (name.startsWith("tsdraft_import_") && result?.length > 4) hits++;

    return result;
  });

  const small = createDrawing({ dxf: "R12" }).line([0, 0], [1, 2]).build();

  for (const drawing of [small, permit]) {
    const input = Buffer.from(toDXF(drawing));
    const kept = Buffer.from(input);

    for (const geometry of [true, false]) {
      const expected = await readDXF(input, { geometry });
      const before = hits;
      const actual = await engine.readDXFJSON(input, { geometry });
      assert.equal(hits, before + 1, "complete DXF snapshot must come from Blood");
      assert.deepEqual(JSON.parse(actual), JSON.parse(JSON.stringify(expected)));
    }

    assert.deepEqual(input, kept);
  }

  const tiny = Buffer.from("0\nSECTION\n2\nENTITIES\n0\nCIRCLE\n40\n2\n0\nENDSEC\n0\nEOF\n");
  const short = call("tsdraft_import_dxf_geometry", tiny, 4, true);
  assert.equal(short?.length, 4);
  const size = new DataView(short.buffer, short.byteOffset, 4).getUint32(0, true);
  assert.ok(size > 4);
  assert.equal(call("tsdraft_import_dxf_geometry", tiny, size).length, size);
  assert.equal(call("tsdraft_import_dxf", tiny, 3, true), undefined);
  await assert.rejects(engine.readDXFJSON("not bytes"), TypeError);
  await assert.rejects(engine.readDXFJSON(tiny, { geometry: 5 }), TypeError);
  await assert.rejects(
    engine.readDXFJSON(Buffer.from("0\nSECTION\n2\nENTITIES\n0\nLINE\n10\n")),
    ReadError,
  );
}
