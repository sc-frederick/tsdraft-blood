// Exercise whole-drawing exports, counting successes independently of JS
// fallback. An installed wrapper must not hide an unimplemented operation.
import assert from "node:assert/strict";
import { createDrawing, DrawingError, toDXF, toSVG, toPDF, toJSON } from "../src/index.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { createEngine } from "./engine.mjs";

export function checkOutput(call) {
  let complete = 0;
  let short = 0;

  const engine = createEngine((name, ...args) => {
    const bytes = call(name, ...args);

    if (name === "tsdraft_output" && bytes) {
      if (bytes.length === 4) short++;
      else complete++;
    }

    return bytes;
  });

  function compare(actual, expected, what) {
    const before = complete;
    const data = actual();
    assert.equal(complete, before + 1, "native document required for " + what);

    if (data instanceof Uint8Array)
      assert.ok(Buffer.from(data).equals(Buffer.from(expected)), what);
    else assert.ok(data === expected, what);
  }

  const plate = createDrawing({ dxf: "R12" }).line([0, 0], [1, 2]).build();
  compare(() => engine.dxfJSON(toJSON(plate)), toDXF(plate), "R12 DXF");
  compare(() => engine.svgJSON(toJSON(plate)), toSVG(plate), "R12 SVG");
  const model = JSON.stringify(permit);
  const refs = JSON.stringify(xrefs);
  const layout = permit.layouts[0].name;
  const title = "Permit • 接合 𝄞";
  compare(() => engine.dxfJSON(model), toDXF(permit), "permit DXF");
  compare(
    () => engine.svgJSON(model, { layout, xrefs: refs }),
    toSVG(permit, { layout, xrefs }),
    "first layout",
  );
  compare(() => engine.svgJSON(model, { xrefs: refs }), toSVG(permit, { xrefs }), "model");
  assert.ok(short > 0, "size retry for the larger model");
  compare(
    () => engine.plotJSON(model, { xrefs: refs, title }),
    toPDF(permit, { xrefs, title }),
    "all pages",
  );
  const layouts = [permit.layouts.at(-1).name, layout, layout];
  compare(
    () => engine.plotJSON(model, { xrefs: refs, title, layouts, compress: true }),
    toPDF(permit, { xrefs, title, layouts, deflate: engine.deflatePDF }),
    "custom order and compression",
  );

  assert.throws(() => engine.dxfJSON({}), TypeError);
  assert.throws(() => engine.dxfJSON("[]"), DrawingError);
  assert.throws(() => engine.plotJSON(model, { layouts: [] }), RangeError);
  assert.throws(() => engine.plotJSON(model, { layouts: ["not a layout"] }), RangeError);
  assert.throws(() => engine.svgJSON(model, { xrefs: "[]" }), RangeError);
  assert.throws(() => engine.svgJSON(model, { xrefs: "" }), SyntaxError);
  assert.throws(() => engine.svgJSON(model, { xrefs: '{"broken":{}}' }), DrawingError);
  assert.throws(() => engine.plotJSON(model, { compress: 1 }), TypeError);
  assert.throws(() => engine.plotJSON(model, { layouts: [7] }), TypeError);
}
