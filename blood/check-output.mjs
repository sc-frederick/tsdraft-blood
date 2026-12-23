// Exercise whole-drawing exports, counting successes independently of JS
// fallback. An installed wrapper must not hide an unimplemented operation.
import assert from "node:assert/strict";
import {
  createDrawing,
  DrawingError,
  inspectText,
  inspectDimensions,
  fromJSON,
  toDXF,
  toSVG,
  toPDF,
  toJSON,
} from "../src/index.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { outputAPI } from "./export-model.mjs";
import { rasterSamples } from "./check-raster-samples.mjs";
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

  const notes = createDrawing();
  notes.text([0, 0], "A-100", { height: 1 });
  notes.text([0.5, 0], "B-200", { height: 1 });

  for (const drawing of [plate, notes.build(), permit]) {
    const text = JSON.stringify(drawing);

    for (const [inspect, reference] of [
      [engine.inspectTextJSON, inspectText],
      [engine.inspectDimensionsJSON, inspectDimensions],
    ]) {
      const before = complete;
      const messages = inspect(text);
      assert.equal(complete, before + 1, "native inspection required");
      assert.deepEqual(messages, JSON.parse(JSON.stringify(reference(fromJSON(text)))));
    }
  }

  const photo = createDrawing();
  const key = "現場/site.png";
  const png = rasterSamples().at(-1);
  const b64 = Buffer.from(png).toString("base64");
  photo.image(key, [0, 0], { pixels: [17, 11], width: 3, transparent: true });
  photo.underlay("site.pdf", [4, 0], { pageSize: [17, 11], scale: 0.2, page: "3" });
  photo.line([0, 0], [6, 2]);
  photo.layout("Photos", { paper: "ANSI A" }, (sheet) =>
    sheet.viewport([0.5, 0.5], 8, 6, { center: [3, 1], ratio: 1 }),
  );
  const picture = photo.build();
  const json = JSON.stringify(picture);

  const sources = (value) => ({
    images: { [key]: value },
    underlays: { "site.pdf": { 3: value } },
  });

  const files = sources(png);
  const assets = JSON.stringify(sources(b64));
  const expected = toSVG(picture, files);
  assert.ok(expected.includes("base64,"));
  compare(() => engine.svgJSON(json, { assets }), expected, "base64 assets");
  compare(
    () => engine.svgJSON(json, { layout: "Photos", assets }),
    toSVG(picture, { layout: "Photos", ...files }),
    "assets on paper",
  );
  compare(
    () => engine.plotJSON(json, { assets }),
    toPDF(picture, files),
    "raster resource streams",
  );
  compare(
    () => engine.plotJSON(json, { assets, compress: true, layouts: ["Photos", "Photos"] }),
    toPDF(picture, { ...files, layouts: ["Photos", "Photos"], deflate: engine.deflatePDF }),
    "compressed and reused raster streams",
  );
  const map = createDrawing();
  map.xref("PHOTO", "photo.dwg");
  map.insert("PHOTO", [10, 2], { rotation: 18, scale: [-1, 1.5] });
  const host = map.build();
  const xref = (value) => ({ PHOTO: { drawing: picture, ...sources(value) } });
  const linked = JSON.stringify(xref(b64));
  const linkedSVG = toSVG(host, { xrefs: xref(png) });
  compare(() => engine.svgJSON(JSON.stringify(host), { xrefs: linked }), linkedSVG, "xref assets");
  const fallback = outputAPI(() => undefined, engine);
  assert.equal(fallback.svgJSON(json, { assets }), expected);
  assert.equal(fallback.svgJSON(JSON.stringify(host), { xrefs: linked }), linkedSVG);
  assert.deepEqual(fallback.plotJSON(json, { assets }), toPDF(picture, files));
  assert.throws(() => engine.svgJSON(json, { assets: {} }), TypeError);
  assert.throws(() => engine.svgJSON(json, { assets: "" }), SyntaxError);
  assert.throws(() => engine.svgJSON(json, { assets: "[]" }), RangeError);
  assert.throws(() => engine.plotJSON(json, { assets: '{"underlays":{"bad":null}}' }), RangeError);
  assert.throws(
    () => engine.svgJSON(json, { assets: JSON.stringify(sources("not valid")) }),
    RangeError,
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
