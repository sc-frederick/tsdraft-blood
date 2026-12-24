// Exercise whole-drawing exports, counting successes independently of JS
// fallback. An installed wrapper must not hide an unimplemented operation.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import {
  createDrawing,
  checkIntent,
  BUILT_IN_STANDARD,
  lint,
  DrawingError,
  inspectText,
  inspectDimensions,
  fromJSON,
  toDXF,
  toSVG,
  toPDF,
  toJSON,
} from "../src/index.ts";
import site, { intent } from "../examples/site-plan.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { dimensionCases, dimensionProblems } from "./dimension-cases.mjs";
import { liveOutput } from "./live-output.mjs";
import { outputAPI } from "./export-model.mjs";
import { lintAPI } from "./lint.mjs";
import { rasterSamples } from "./check-raster-samples.mjs";
import { createAdapters } from "./engine.mjs";

export function checkOutput(call) {
  let complete = 0;
  let short = 0;

  function tracked(name, ...args) {
    const bytes = call(name, ...args);

    if (name === "tsdraft_output" && bytes) {
      if (bytes.length === 4) short++;
      else complete++;
    }

    return bytes;
  }

  const engine = createAdapters(tracked);
  const direct = liveOutput(tracked);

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
  const simple = createDrawing().line([0, 0], [1, 2]).build();
  const boundary = toJSON(simple).padEnd(16 * 1024 * 1024);
  compare(() => engine.dxfJSON(boundary), toDXF(simple), "16 MiB drawing");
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

  // These are the ordinary public object methods. Changing a drawing
  // after a call must change the next output, even at the same identity.
  compare(
    () => engine.toSVG(permit, { layout, xrefs }),
    toSVG(permit, { layout, xrefs }),
    "live xref layout",
  );
  compare(() => engine.toDXF(permit), toDXF(permit), "live permit DXF");

  // A drawing made for R12 has every kind of entity in a newer file.
  const older = { ...permit, dxf: "R12" };
  const newer = { version: "R2018" };
  compare(() => engine.toDXF(older, newer), toDXF(older, newer), "R12 drawing as R2018 DXF");
  assert.throws(() => engine.toDXF(older), DrawingError);
  compare(
    () => engine.toPDF(permit, { xrefs, title, layouts, deflate: engine.deflatePDF }),
    toPDF(permit, { xrefs, title, layouts, deflate: engine.deflatePDF }),
    "live permit PDF",
  );

  // The caller's own compressor and listener get the same calls, in the same order.
  const noted = createDrawing().text([0, 0], "漢 A", { height: 1 });
  noted.layout("A", { paper: "ANSI A" }, () => noted.text([1, 1], "字 é", { height: 0.2 }));
  noted.layout("漢", { paper: "ANSI A" }, () => noted.text([1, 1], "✔", { height: 0.2 }));

  for (const [drawing, options] of [
    [permit, { xrefs, title }],
    [noted.build(), {}],
    [["漢", "A"].map((layout) => ({ drawing: noted.build(), layout })), {}],
  ]) {
    for (const given of [["deflate"], ["missing"], ["deflate", "missing"]]) {
      const calls = [[], []];

      const [expected, actual] = [toPDF, engine.toPDF].map((plot, i) => () => {
        const functions = {
          deflate(bytes) {
            calls[i].push(Buffer.from(bytes).toString("latin1"));

            return deflateSync(bytes);
          },
          missing: (...args) => calls[i].push(args),
        };

        const own = Object.fromEntries(given.map((name) => [name, functions[name]]));

        return plot(drawing, { ...options, ...own });
      });

      compare(actual, expected(), "PDF with the caller's " + given.join(" and "));
      assert.deepEqual(calls[1], calls[0]);
      assert.ok(calls[0].length || drawing === permit);
    }
  }

  const mutable = createDrawing().line([0, 0], [19, 21]).build();
  const edit = JSON.parse(JSON.stringify(mutable));
  compare(() => engine.toSVG(edit), toSVG(edit), "initial model");
  edit.entities[0].to[1] = 0.25;
  compare(() => engine.toSVG(edit), toSVG(edit), "changed model");

  for (const [name, drawing] of Object.entries(dimensionCases())) {
    const json = toJSON(drawing);
    compare(() => engine.dxfJSON(json), toDXF(drawing), name + " DXF");
    compare(() => engine.svgJSON(json), toSVG(drawing), name + " SVG");
    const before = complete;
    assert.deepEqual(engine.inspectTextJSON(json), inspectText(drawing), name + " texts");
    assert.equal(complete, before + 1, "native inspection required for " + name);
  }

  const strict = lintAPI((...args) => call(...args) ?? assert.fail("native lint required"));

  for (const drawing of dimensionProblems()) {
    assert.deepEqual(strict.lintJSON(JSON.stringify(drawing)), lint(drawing));
  }

  // Extra metadata can be cyclic and accessors can have side effects.
  const before = complete;
  let calls = 0;
  const circular = { ...mutable };
  circular.extra = circular;
  assert.equal(engine.toSVG(circular), toSVG(mutable));

  const decorated = {
    ...mutable,
    toJSON() {
      throw new Error("toJSON must not be consulted");
    },
  };

  assert.equal(engine.toSVG(decorated), toSVG(mutable));

  const settings = {
    get margin() {
      calls++;

      return 0.1;
    },
  };

  assert.equal(engine.toSVG(mutable, settings), toSVG(mutable, { margin: 0.1 }));
  const reads = calls;
  calls = 0;
  toSVG(mutable, settings);
  assert.equal(reads, calls);
  assert.equal(complete, before);
  assert.throws(() => engine.toDXF({ ...mutable, unknown: undefined }), DrawingError);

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

  const label = createDrawing();
  label.textStyle({ name: "NOTE", font: "Arial" });
  label.line([0, 2], [7, 1], { transparency: 50 });
  label.layout("Notes", { paper: "ANSI A" }, () => {
    label.text([1, 2], "A ± ∅ ÉΔ", { style: "NOTE", height: 0.25 });
    label.line([2, 1], [5, 3], { transparency: 70 });
  });
  const sheet = label.build();
  const drawing = JSON.stringify(sheet);
  const ink = [3, 99, 0];
  const background = [242, 230, 250];
  const view = [-1, -1, 8, 3];

  const options = {
    ink,
    background,
    view,
    margin: 2,
    strokeWidth: 0.125,
    drawNoPlot: true,
    plotTransparency: true,
  };

  const svg = toSVG(sheet, options);
  compare(() => engine.svgJSON(drawing, options), svg, "SVG colors, view and transparency");

  const font = readFileSync(
    new URL("../cli/assets/fonts/JetBrainsMono-Regular.ttf", import.meta.url),
  );

  const filesJSON = JSON.stringify({ fonts: { Arial: font.toString("base64") } });

  const pdf = toPDF(sheet, {
    fonts: { Arial: font },
    plotTransparency: true,
    deflate: engine.deflatePDF,
  });

  assert.ok(Buffer.from(pdf).includes("/Subtype /Type0"));
  compare(
    () => engine.plotJSON(drawing, { assets: filesJSON, plotTransparency: true, compress: true }),
    pdf,
    "font subsets and transparency",
  );
  compare(
    () =>
      engine.toPDF(sheet, {
        fonts: { Arial: font },
        plotTransparency: true,
        deflate: engine.deflatePDF,
      }),
    pdf,
    "live font subsets and transparency",
  );
  assert.throws(() => engine.svgJSON(drawing, { margin: Infinity }), TypeError);
  assert.throws(() => engine.svgJSON(drawing, { view: [0, 1, 2] }), TypeError);
  assert.throws(() => engine.svgJSON(drawing, { ink: [0, NaN, 2] }), TypeError);
  assert.throws(() => engine.svgJSON(drawing, { drawNoPlot: 1 }), TypeError);
  assert.throws(() => engine.plotJSON(drawing, { plotTransparency: 1 }), TypeError);

  const siteJSON = JSON.stringify(site);
  const approved = fromJSON(siteJSON);

  function report(actual, expected, label) {
    const before = complete;
    const found = actual();
    assert.equal(complete, before + 1, label + " in Blood");
    assert.deepEqual(found, JSON.parse(JSON.stringify(expected)), label);
  }

  const review = {
    checkTextSize: true,
    checkLeaderTips: true,
    drawNoPlot: true,
    scale: { units: approved.units, ratio: 96 },
  };

  report(
    () => engine.inspectTextJSON(siteJSON, review),
    inspectText(approved, review),
    "inspection with scale",
  );
  report(
    () => engine.inspectDimensionsJSON(siteJSON, review),
    inspectDimensions(approved, review),
    "dimension settings",
  );
  report(
    () => engine.checkIntentJSON(siteJSON, JSON.stringify(intent)),
    checkIntent(approved, intent),
    "site setbacks",
  );
  const rules = { standard: JSON.parse(JSON.stringify(BUILT_IN_STANDARD)), discipline: "site" };
  report(() => engine.lintJSON(siteJSON, rules), lint(approved, rules), "standard and discipline");
  const altered = { standard: { ...rules.standard, minTextHeight: 0.333 } };
  assert.deepEqual(engine.lintJSON(siteJSON, altered), lint(approved, altered));
  assert.throws(() => engine.checkIntentJSON(siteJSON, {}), TypeError);
  assert.throws(() => engine.checkIntentJSON(siteJSON, "{"), SyntaxError);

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
  compare(
    () => engine.toPDF(picture, files),
    toPDF(picture, files),
    "live image and underlay files",
  );
  const map = createDrawing();
  map.xref("PHOTO", "photo.dwg");
  map.insert("PHOTO", [10, 2], { rotation: 18, scale: [-1, 1.5] });
  const host = map.build();
  const xref = (value) => ({ PHOTO: { drawing: picture, ...sources(value) } });
  const linked = JSON.stringify(xref(b64));
  const linkedSVG = toSVG(host, { xrefs: xref(png) });
  compare(() => engine.svgJSON(JSON.stringify(host), { xrefs: linked }), linkedSVG, "xref assets");
  compare(() => engine.toSVG(host, { xrefs: xref(png) }), linkedSVG, "live xref assets");

  // A path is relative to its drawing. The attachment's image and page
  // must remain distinct from the same path in the host's own maps.
  const modelRef = createDrawing().xref("PHOTO", "photo.dwg", { attach: true });
  modelRef.insert("PHOTO", [5, 2]);
  const nested = createDrawing().xref("MODEL", "model.dwg").insert("MODEL", [1, 0]);
  nested.image(key, [0, 0], { pixels: [17, 11], width: 3, transparent: true });
  nested.underlay("site.pdf", [4, 0], { pageSize: [17, 11], scale: 0.2, page: "3" });
  const withFiles = nested.build();
  const loaded = xref(png);
  const libraries = { MODEL: { drawing: modelRef.build(), xrefs: loaded } };
  const own = sources(new Uint8Array(png));
  const linkedFiles = { xrefs: libraries, ...own };
  const displayed = toSVG(withFiles, linkedFiles);
  compare(() => engine.toSVG(withFiles, linkedFiles), displayed, "nested live xref assets");

  // Sharing the host's actual map or the same page bytes reuses a
  // definition. Serializing those objects by value would draw two.
  for (const shared of [{ images: loaded.PHOTO.images }, { underlays: files.underlays }]) {
    const opts = { ...linkedFiles, ...shared };
    const expected = toSVG(withFiles, opts);
    compare(() => direct("svg", withFiles, opts), expected, "shared native asset map");
    compare(() => engine.toSVG(withFiles, opts), expected, "shared engine asset map");
  }

  const protectedMap = Object.defineProperty({}, key, {
    enumerable: true,
    get: () => assert.fail("an xref image getter must not be invoked"),
  });

  const guarded = { xrefs: { PHOTO: { drawing: picture, images: protectedMap } } };
  const prior = complete;
  assert.equal(engine.toSVG(host, guarded), toSVG(host, guarded));
  assert.equal(complete, prior);

  loaded.PHOTO.images[key] = new Uint8Array(0);
  const changed = toSVG(withFiles, linkedFiles);
  assert.notEqual(changed, displayed);
  compare(() => engine.toSVG(withFiles, linkedFiles), changed, "changed live xref image");

  const fallback = outputAPI(() => undefined, engine);
  assert.equal(fallback.svgJSON(drawing, options), svg);
  assert.deepEqual(
    fallback.plotJSON(drawing, { assets: filesJSON, plotTransparency: true, compress: true }),
    pdf,
  );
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
