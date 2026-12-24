import assert from "node:assert/strict";
import {
  checkDrawingRead,
  createDrawing,
  readDXF,
  toDXF,
  readDWG,
  toDWG,
  ReadError,
} from "../src/index.ts";
import permit from "../examples/plan-set/set.ts";
import { createAdapters } from "./engine.mjs";

export async function checkReadModel(call) {
  let hits = 0;
  let guards = 0;

  const engine = createAdapters((name, ...args) => {
    const result = call(name, ...args);

    if (name.startsWith("tsdraft_import_") && result?.length > 4) hits++;

    if (name === "tsdraft_check_read" && result && result.length !== 4) guards++;

    return result;
  });

  const small = createDrawing({ dxf: "R12" }).line([0, 0], [1, 2]).build();

  for (const [file, read, snapshot, name] of [
    [toDXF(small), readDXF, engine.readDXFJSON, "R12"],
    [toDXF(permit), readDXF, engine.readDXFJSON, "DXF"],
    [toDWG(permit), readDWG, engine.readDWGJSON, "DWG"],
  ]) {
    const input = Buffer.from(file);
    const kept = Buffer.from(input);

    for (const options of [
      { geometry: true },
      { geometry: false },
      { geometry: true, fieldText: false, oleObjects: true, olePictures: true, blocks: [] },
      {
        geometry: true,
        only: {
          areas: [
            [
              [0, 0],
              [3, 5],
            ],
          ],
        },
      },
    ]) {
      const expected = await read(input, options);
      const before = hits;
      const actual = await snapshot(input, options);
      assert.equal(hits, before + 1, name + " snapshot must come from Blood");
      assert.deepEqual(JSON.parse(actual), JSON.parse(JSON.stringify(expected)));
      const previous = guards;
      assert.deepEqual(engine.checkDrawingReadJSON(actual), []);
      assert.equal(guards, previous + 1, name + " validates in Blood");
    }

    assert.deepEqual(input, kept);
  }

  for (const text of [
    "{}",
    "null",
    '{"model":"a","format":-6}',
    JSON.stringify({ ["a".repeat(79) + "🔧"]: 42 }),
  ]) {
    const previous = guards;
    assert.deepEqual(engine.checkDrawingReadJSON(text), checkDrawingRead(JSON.parse(text)));
    assert.equal(guards, previous + 1);
  }

  assert.throws(() => engine.checkDrawingReadJSON("{"), SyntaxError);
  assert.throws(() => engine.checkDrawingReadJSON({}), TypeError);
  const tiny = Buffer.from("0\nSECTION\n2\nENTITIES\n0\nCIRCLE\n40\n2\n0\nENDSEC\n0\nEOF\n");
  const short = call("tsdraft_import_dxf_geometry", tiny, 4, true);
  assert.equal(short?.length, 4);
  const size = new DataView(short.buffer, short.byteOffset, 4).getUint32(0, true);
  assert.ok(size > 4);
  assert.equal(call("tsdraft_import_dxf_geometry", tiny, size).length, size);
  assert.equal(call("tsdraft_import_dxf", tiny, 3, true), undefined);
  const packet = Buffer.concat([Buffer.from([2, 0, 0, 0]), Buffer.from("{}"), tiny]);
  const retry = call("tsdraft_import_dxf_with", packet, 4, true);
  const exact = new DataView(retry.buffer, retry.byteOffset, 4).getUint32(0, true);
  assert.deepEqual(
    call("tsdraft_import_dxf_with", packet, exact),
    call("tsdraft_import_dxf", tiny, exact),
  );
  // A file of no bytes is a drawing with nothing in it.
  assert.deepEqual(
    JSON.parse(await engine.readDXFJSON(new Uint8Array())),
    JSON.parse(JSON.stringify(await readDXF(new Uint8Array()))),
  );
  assert.ok(call("tsdraft_import_dxf_with", packet.subarray(0, 6), 4096, true));
  await assert.rejects(engine.readDWGJSON(tiny), ReadError);
  await assert.rejects(engine.readDXFJSON("not bytes"), TypeError);
  await assert.rejects(engine.readDXFJSON(tiny, { geometry: 5 }), TypeError);
  await assert.rejects(
    engine.readDXFJSON(Buffer.from("0\nSECTION\n2\nENTITIES\n0\nLINE\n10\n")),
    ReadError,
  );
}
