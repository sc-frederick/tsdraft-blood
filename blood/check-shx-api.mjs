import assert from "node:assert/strict";
import { createDrawing, parseShx, toSVG } from "../src/index.ts";
import { createAdapters } from "./engine.mjs";
import { outputAPI } from "./export-model.mjs";

export function checkShxReader(call) {
  const calls = [];

  const engine = createAdapters((name, ...args) => {
    const bytes = call(name, ...args);

    if (bytes?.length > 4) calls.push(name);

    return bytes;
  });

  // A compiled, one-glyph SHX with the same circular fence mark used
  // by the public API tests. Send a view to exercise nonzero offsets.
  const mark = Buffer.concat([
    Buffer.from("Test-86 shapes 1.0\r\n\x1a"),
    Uint8Array.of(133, 0, 133, 0, 1, 0, 133, 0, 10, 0),
    Buffer.from("CIRC1\0"),
    Uint8Array.of(10, 1, 0xc0, 0),
    Buffer.from("EOF"),
  ]);

  const file = Buffer.concat([Buffer.alloc(7), mark]).subarray(7);
  assert.deepEqual(engine.parseShx(file), parseShx(file));
  assert.deepEqual(calls, ["tsdraft_shx"]);
  assert.throws(() => engine.parseShx(file.subarray(0, 16)), RangeError);

  const drawing = createDrawing({ units: "in" });
  drawing.line([0, 0], [2.6, 0], {
    linetype: {
      name: "FENCE",
      pattern: [0.25, -0.1, -0.1, 1],
      marks: [{ after: 1, glyph: 133, file: "fence.shx", scale: 0.1, offset: [-0.1, 0] }],
    },
  });
  const model = drawing.build();
  const expected = toSVG(model, { shx: { FENCE: file } });
  const json = JSON.stringify(model);
  const assets = JSON.stringify({ shx: { unused: mark.toString("base64"), FENCE: 0 } });
  assert.notEqual(expected, toSVG(model));
  assert.equal(engine.svgJSON(json, { assets }), expected);
  assert.equal(calls.at(-1), "tsdraft_output");
  const fallback = outputAPI(() => undefined, engine);
  assert.equal(fallback.svgJSON(json, { assets }), expected);
  assert.throws(() => fallback.svgJSON(json, { assets: '{"shx":{"fence":0}}' }), RangeError);
}
