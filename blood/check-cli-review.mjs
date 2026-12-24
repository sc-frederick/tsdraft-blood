import assert from "node:assert/strict";
import * as library from "../src/index.ts";
import { readDXFNow } from "../src/read/dxf.ts";
import { textWarnings, dimensionWarnings, intentWarnings } from "../cli/src/worker/diagnostics.ts";
import { givenDrawings, drawnOf } from "../cli/src/worker/exports.ts";
import permit, { xrefs, intent } from "../examples/plan-set/set.ts";
import site, { intent as siteIntent, standard } from "../examples/site-plan.ts";
import kitchen from "../examples/outdoor-kitchen.ts";
import shower from "../examples/shower/shower.ts";
import { cliReviewAPI } from "./cli-review.mjs";
import { requestBytes } from "./response.mjs";

function stored(call, model, refs, settings) {
  const encoder = new TextEncoder();
  const docs = [model, refs, settings].map((doc) => encoder.encode(JSON.stringify(doc)));
  const bytes = new Uint8Array(16 + docs[0].length + docs[1].length + docs[2].length);
  const header = new DataView(bytes.buffer);
  header.setUint32(8, docs[0].length, true);
  header.setUint32(12, docs[1].length, true);
  let offset = 16;

  for (const doc of docs) {
    bytes.set(doc, offset);
    offset += doc.length;
  }

  const out = requestBytes(call, "tsdraft_cli_review", bytes, 128, 64 << 20);

  if (out) return JSON.parse(new TextDecoder().decode(out));
}

function checks(model, settings) {
  const { ratio, over, leaderLayers } = settings.textCheck ?? {};

  return {
    ...(ratio !== undefined && { scale: { ratio, units: model.units } }),
    ...(over !== undefined && { over }),
    ...(leaderLayers !== undefined && { leaderLayers }),
    checkLeaderTips: true,
    checkTextSize: settings.standard === undefined,
  };
}

function mixed() {
  const d = library.createDrawing({ units: "in", recordCalls: true });
  d.dimensionStyle({
    name: "D",
    textHeight: 0.125,
    arrowSize: 0.1,
    extensionOffset: 0.04,
    extensionBeyond: 0.08,
    textGap: 0.04,
    precision: 3,
  });
  d.text([1, 1], "MAIN", { height: 0.3 });
  d.text([1, 1], "COPY", { height: 0.05, id: "COPY" });
  d.layer("Guide", { plot: false }, () => d.text([1, 1], "NP", { height: 0.2 }));
  d.linearDimension([0, 0], [12, 0], [0, -1], { style: "D" });
  d.leaderStyle({ name: "L", textHeight: 0.2, arrowSize: 0.12, landing: 0.2, gap: 0.05 });
  d.leader("NOTE", { style: "L", at: [20, 20], to: [[15, 14]] });
  d.layout("Sheet", { paper: "ANSI A" }, () => {
    d.text([2, 2], "SHEET", { height: 0.15 });
    d.paragraph("NOTE", { at: [2, 2.1], height: 0.25 });
    d.linearDimension([2, 4], [8, 4], [2, 5], { style: "D" });
  });
  d.rect([40, 40], 20, 20, { id: "LOT" });
  d.rect([41, 41], 4, 4, { id: "SHED" });

  return d.build();
}

function guards(api, model) {
  let touched = false;

  const accessor = {
    get over() {
      touched = true;

      return {};
    },
  };

  const fallback = (...args) => args.at(-1);
  assert.equal(api.textWarnings(library, model, {}, false, accessor, fallback), accessor);
  assert.equal(api.intentWarnings(library, model, accessor, fallback), accessor);
  assert.equal(api.dimensionWarnings(library, model, accessor, true, fallback), true);
  assert.equal(touched, false);
  const unavailable = cliReviewAPI(() => undefined);
  assert.equal(unavailable.dimensionWarnings(library, model, {}, false, fallback), false);
  assert.equal(unavailable.intentWarnings(library, model, null, fallback), null);
  assert.equal(unavailable.textWarnings(library, model, {}, false, undefined, fallback), undefined);
}

export function checkCliReview(call) {
  const api = cliReviewAPI(call);

  function compare(name, model, settings = {}, referenced = {}) {
    const refs = drawnOf(givenDrawings(library, model, referenced, []));
    const base = [library, model, refs, settings.drawNoPlot === true];
    const text = [...base, checks(model, settings)];
    const expected = textWarnings(...text);
    const dimensions = dimensionWarnings(...base);

    const intended =
      settings.intent === undefined ? [] : intentWarnings(library, model, settings.intent);

    const refuse = () => assert.fail(name + " unexpectedly called the reference worker");
    const found = api.textWarnings(...text, refuse);
    assert.deepStrictEqual(found, expected, name + " text");
    // A report prints the fields in this order.
    assert.deepEqual(found.map(Object.keys), expected.map(Object.keys), name + " fields");
    assert.deepStrictEqual(
      api.dimensionWarnings(...base, refuse),
      dimensions,
      name + " dimensions",
    );

    if (settings.intent !== undefined)
      assert.deepStrictEqual(
        api.intentWarnings(library, model, settings.intent, refuse),
        intended,
        name + " intent",
      );

    const all = [...expected, ...dimensions, ...intended];
    const decoded = all.map(({ call: _call, ...warning }) => warning);
    assert.deepStrictEqual(stored(call, model, refs, settings), decoded, name + " stored");

    return all;
  }

  const model = mixed();
  const parcel = { setbacks: [{ property: "LOT", footprints: ["SHED"], distance: 5 }] };

  const warnings = compare("recorded calls", model, {
    intent: parcel,
    drawNoPlot: true,
    textCheck: { ratio: 1, leaderLayers: ["Guide"] },
  });

  assert.ok(warnings.some((w) => w.call && !w.call.file.startsWith("file://")));
  assert.ok(warnings.some((w) => w.kind === "linear-dimension" && w.layout === "Sheet"));
  assert.ok(warnings.some((w) => w.kind === "polyline" && w.call));
  assert.ok(warnings.some((w) => w.rule === "leader-tip-off-target"));
  compare("with a standard", model, { textCheck: { ratio: 1 }, standard });
  compare("bad intent", model, { intent: null });
  const background = library.createDrawing({ units: "in" });
  background.text([1, 1], "OLD", { height: 0.25 });
  const read = readDXFNow(library.toDXF(background.build()), { geometry: true });
  const over = compare("background", model, { textCheck: { over: { read }, ratio: 1 } });
  assert.ok(over.some((w) => w.overHandle));
  compare("skip layers", model, { textCheck: { over: { read, skipLayers: ["0"] } } });
  const invalid = { textCheck: { ratio: 0 } };
  const first = stored(call, model, {}, invalid)[0];
  assert.deepStrictEqual(first, textWarnings(library, model, {}, false, checks(model, invalid))[0]);
  // Two distant arrows keep the viewport small relative to the grid.
  // The local tips visit separate columns in reverse authoring order.
  const arrows = library.createDrawing({ units: "in" });
  arrows.leaderStyle({ name: "L", textHeight: 0.2, arrowSize: 0.12, landing: 0.2, gap: 0.05 });

  for (const x of [6, 2, -1024, 1024]) {
    arrows.leader("NOTE", { style: "L", at: [x + 2, x + 1], to: [[x, x]] });
  }

  arrows.layout("Tips", { paper: "ANSI A" }, (sheet) => {
    sheet.viewport([1, 1], 8, 6, { center: [4, 4], ratio: 1 });
  });
  const tips = compare("viewport tip order", arrows.build());
  assert.deepStrictEqual(
    tips.filter((w) => w.rule === "leader-tip-off-target").map((w) => w.entity),
    [1, 0],
  );
  const attached = library.createDrawing({ units: "in", recordCalls: true });
  attached.xref("DETAIL", "details/label.dwg");
  attached.text([3, 4], "HERE", { height: 0.25 });
  attached.insert("DETAIL", [2, 3]);
  const host = attached.build();
  const child = background.build();
  const marked = compare("xref owner", host, {}, { DETAIL: child });
  assert.ok(marked.some((w) => w.kind === "insert" && w.call));
  assert.deepStrictEqual(
    stored(call, host, { "details/label.dwg": { drawing: child } }, {}),
    marked.map(({ call: _call, ...warning }) => warning),
  );
  compare("permit set", permit, { intent }, xrefs);
  compare("site", site, { standard, intent: siteIntent });
  compare("shower", shower);
  compare("outdoor kitchen", kitchen);
  guards(api, model);
}
