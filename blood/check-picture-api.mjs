import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import site, { images } from "../examples/site-plan.ts";
import {
  createDrawing,
  pictureDrawing,
  readDWG,
  readDXF,
  readPicture,
  readTextFont,
  textFontOf,
  toDWG,
  toDXF,
  withTextFonts,
} from "../src/index.ts";
import {
  READ_SOURCES,
  frameObjects,
  leaderTargets,
  OWN_LINETYPE_SCALE,
} from "../src/picture-marks.ts";
import { FIELD_SPENT } from "../src/read/fields.ts";
import { drawnPicture } from "../src/svg.ts";
import { pictureAPI } from "./picture-api.mjs";

function handles(actual, expected) {
  function walk(a, b) {
    for (let i = 0; i < a.length; i++) {
      assert.equal(actual.handles.get(a[i]), expected.handles.get(b[i]));
      assert.equal(frameObjects.get(a[i]), frameObjects.get(b[i]));
    }
  }

  function check(a, b) {
    walk(a.entities, b.entities);

    for (const k of ["blocks", "layouts"])
      for (let i = 0; i < a[k].length; i++) walk(a[k][i].entities, b[k][i].entities);

    for (let i = 0; i < a.textStyles.length; i++)
      assert.equal(textFontOf(a.textStyles[i]), textFontOf(b.textStyles[i]));
  }

  function children(x, y) {
    for (const [key, entry] of Object.entries(x)) {
      const other = y[key];
      check(entry.drawing ?? entry, other.drawing ?? other);

      if (entry.drawing && entry.xrefs) children(entry.xrefs, other.xrefs);
    }
  }

  check(actual.drawing, expected.drawing);
  children(actual.xrefs, expected.xrefs);
}

export async function checkPictureAPI(call) {
  let completed = 0,
    retries = 0;

  const api = pictureAPI((symbol, input, capacity, optional) => {
    assert.equal(symbol, "tsdraft_picture");
    const result = call(symbol, input, capacity, optional);

    if (result?.length === 4) retries++;
    else if (result) completed++;

    return result;
  });

  function check(name, read, options = {}, render = false) {
    const expected = pictureDrawing(read, options);
    const before = completed;
    const actual = api.pictureDrawing(read, options);
    assert.equal(completed, before + 1, name + " must run in Blood");
    const { handles: map, ...got } = actual;
    const { handles: other, ...wanted } = expected;
    assert(map instanceof WeakMap && other instanceof WeakMap);
    assert.deepEqual(got, wanted, name);
    handles(actual, expected);

    if (render) {
      const parts = {};

      const svg = drawnPicture(
        actual.drawing,
        { ...options, xrefs: actual.xrefs, [READ_SOURCES]: actual.sources },
        parts,
      );

      assert.deepEqual(
        { svg, notes: actual.notes, pieces: parts.pieces ?? [], defs: parts.defs ?? {} },
        readPicture(read, options),
        name + " fragments",
      );
    }

    return actual;
  }

  const base = await readDXF(toDXF(site), { geometry: true });
  check("live site plan", base, { images, layout: base.layouts[0].name }, true);
  const d = createDrawing({ units: "in" });
  d.layer("TRACE", { color: 4 }, () => d.line([0, 0], [2, 1]));
  d.text([2, 3], "Tag", { height: 1 });
  d.leaderStyle({ name: "NOTE", textHeight: 0.25, arrowSize: 0.15, gap: 0.1, landing: 0.4 });
  d.leader("CHECK", { at: [3, 2], to: [1, 1], style: "NOTE" });
  d.block("LABEL", {}, () => {
    d.circle([0, 0], 0.3);
    d.attribute("N", [0, 0], { value: "0", height: 0.15 });
  });
  d.insert("LABEL", [1, 1], { attributes: { N: "5" } });
  d.layout("P", { paper: "ANSI A" }, (s) => s.viewport([1, 1], 8, 5, { ratio: 1, center: [2, 2] }));
  const drawing = d.build();
  const read = await readDXF(toDXF(drawing), { geometry: true });
  check("live DXF", read, { layout: "P" }, true);
  check("live DWG", await readDWG(toDWG(drawing), { geometry: true }), {}, true);
  const leader = read.model.entities.find((e) => e.kind === "multileader");
  leaderTargets.set(leader, "TAG");
  check("leader target", read);
  const from = (...entities) => ({ ...read, model: { ...read.model, entities, drawOrder: [] } });
  const label = read.model.entities.find((e) => e.kind === "text");
  const attributes = Object.assign(Object.create(null), { N: "42" });
  const content = { name: "LABEL", at: [3, 2], scale: 1, rotation: 0, attributes };

  for (const roots of [leader.roots, []]) {
    const mark = { ...leader, block: content, roots, text: "" };
    const [entity] = check("block leader attributes", from(mark)).drawing.entities;
    assert.equal(entity.attributes, attributes);

    if (!roots.length) assert.equal(entity.at, content.at);
  }

  const note = {
    kind: "mtext",
    layer: "0",
    handle: "A2",
    at: [2, 3],
    height: 0.5,
    rotation: 10,
    style: "STANDARD",
    value: "TOP",
    width: 4,
    lineSpacing: 1,
    lineSpacingStyle: "at-least",
    attachment: 3,
  };

  const line = {
    kind: "line",
    handle: "0A",
    from: [1, 2],
    to: [3, 4],
    layer: "TRACE",
    linetype: "TRACE",
    linetypeScale: 2,
    lineweight: -3,
  };

  const lines = from(
    line,
    { ...label, backward: true, linetypeScale: 3, alignAt: [4, 4], align: "fit", widthFactor: 1.2 },
    note,
    { ...label, handle: "A4", value: "", align: "fit", alignAt: [8, 8], rotation: 7 },
    { ...label, handle: "A5", value: "Ink", align: "aligned", alignAt: [8, 8], rotation: 3 },
    {
      kind: "mline",
      layer: "0",
      handle: "B",
      elements: [
        [
          [0, 0],
          [1, 0],
        ],
        [
          [0, 2],
          [1, 2],
        ],
      ],
      closed: false,
    },
  );

  lines.model.drawOrder = ["00b", "a", "0a"];
  lines.linetypes = [
    {
      name: "TRACE",
      pattern: [1, -1],
      marks: [
        { after: 1, text: "G", style: "Standard", height: 0.2, offset: [0, 0], rotation: 45 },
        { after: 2, glyph: 2, file: "symbols.shx", scale: 1 },
      ],
    },
  ];
  const linework = check("source order, text fit and complex marks", lines);
  assert.equal(linework.sources.model[0], linework.sources.model[1]);
  assert.equal(linework.drawing.entities[2][OWN_LINETYPE_SCALE], 2);
  assert.equal(linework.drawing.entities[2].from, line.from);
  const block = read.model.entities.find((e) => e.kind === "insert");

  const mirrored = from({
    ...block,
    attributes: [{ ...label, tag: "N", upsideDown: true, at: [8, 4], handle: "D3" }],
  });

  const placed = check("mirrored attribute", mirrored);
  assert.equal(placed.handles.get(placed.drawing.entities[1]), "D3");

  const grid = from({
    ...block,
    array: { rows: 10, columns: 12, rowSpacing: 1, columnSpacing: 1 },
    rotation: 31,
  });

  const array = check("insert array", grid);
  assert.equal(array.sources.model[0], array.sources.model[119]);
  assert(retries > 0);

  const path = "plots/underlay.pdf";

  const media = from(
    {
      kind: "image",
      layer: "0",
      handle: "10",
      at: [0, 0],
      pixels: [4, 4],
      path: "a.png",
      u: [0.5, 0],
      v: [0, -0.5],
      fade: 30,
      clip: [
        [0, 0],
        [2, -2],
      ],
    },
    { kind: "underlay", layer: "0", path, page: "2", at: [1, 0], scale: [2, 3], rotation: 20 },
    {
      kind: "ole-frame",
      layer: "0",
      corners: [
        [0, 1],
        [1, 0],
      ],
      object: { name: "Sheet" },
      bitmap: { width: 1, height: 1, rgb: "YWJj" },
    },
    {
      kind: "hatch",
      layer: "0",
      style: "outer",
      loops: [
        {
          flags: 17,
          points: [
            [0, 0],
            [2, 1],
            [1, 0],
          ],
        },
      ],
      gradient: { name: "INVSPHERICAL", angle: 0, colors: [0xaaff12], tint: 0.5, centered: true },
    },
  );

  check("frames and missing page", media);
  check("stretched page", media, { pageSizes: { [path]: { 2: [8.5, 11] } } });

  const font = readTextFont(
    "test.ttf",
    readFileSync(new URL("../cli/assets/fonts/JetBrainsMono-Regular.ttf", import.meta.url)),
  );

  const measured = withTextFonts(
    {
      ...from(
        note,
        { ...label, style: "STANDARD", widthFactor: 2 },
        { ...label, handle: "C3", style: "STANDARD", align: "fit", alignAt: [4, 4] },
        {
          ...label,
          handle: "C4",
          style: "STANDARD",
          align: "middle",
          startFrom: "alignment",
          alignAt: [5, 5],
        },
        {
          ...label,
          handle: "C5",
          style: "STANDARD",
          align: "center",
          startFrom: "alignment",
          alignAt: [5, 5],
          value: " unmeasured",
        },
      ),
      textStyles: [{ name: "STANDARD", font: font.file, family: font.family }],
    },
    [font],
  );

  const lettering = check("supplied face and local TEXT width", measured);
  assert.equal(textFontOf(lettering.drawing.textStyles[1]), font);

  const host = {
    ...from({ ...block, block: "BASE", attributes: [] }),
    xrefs: [{ name: "BASE", path: "ref.dwg", overlay: false }],
    layers: [...read.layers, { name: "BASE|TRACE", color: 2, on: true, plot: true, frozen: true }],
  };

  const invalid = { ...read, unread: undefined };
  const omitted = check("invalid read", host, { xrefs: { base: invalid } });
  assert.equal(omitted.notes.notDrawn["an xref whose read is not a DrawingRead"], 1);
  check("invalid unlisted read", host, { xrefs: { OTHER: invalid } });
  check("malformed nested read", host, {
    xrefs: { base: { read: host, xrefs: { BASE: { ...read, layers: 1 } } } },
  });

  const refs = { base: { read, images } };
  const linked = check("host layer override and xref assets", host, { xrefs: refs });
  assert.equal(linked.xrefs.base.images, images);

  const attached = withTextFonts(
    { ...read, textStyles: [{ ...read.textStyles[0], font: font.file, family: font.family }] },
    [font],
  );

  const embedded = check("xref supplied face", host, { xrefs: { BASE: attached } });
  assert.equal(textFontOf(embedded.xrefs.BASE.textStyles[0]), font);

  const title = {
    ...note,
    value: "OLD",
    fieldText: {
      template: "%<\\_FldIdx 0>%",
      parts: [{ code: "\\AcVar ctab", value: "OLD", evaluation: 63 }],
    },
  };

  const updated = check("xref field", host, { xrefs: { BASE: from(title) }, layout: "P" });
  assert.equal(updated.xrefs.BASE.entities[0].value, "P");

  // The host and all attachments share a budget, even in model space.
  // Four of these texts fit. The host takes one, leaving three for BASE.
  const parts = Array.from({ length: 64 }, () => ({
    code: "\\AcVar ctab",
    value: "v".repeat(4096),
    evaluation: 63,
  }));

  const fieldText = {
    template: parts.map((_, i) => `%<\\_FldIdx ${i}>%`).join(""),
    parts,
  };

  const large = { ...note, fieldText, value: parts.map((p) => p.value).join("") };
  const sheets = { ...host, model: { ...host.model, entities: [...host.model.entities, large] } };
  const xrefs = { BASE: from(...parts.slice(0, 4).map((_, i) => ({ ...large, at: [0, i] }))) };
  const model = check("model field budget", sheets, { xrefs });
  const sheet = check("sheet field budget", sheets, { xrefs, layout: "P" });
  assert.equal(model.notes.approximate[FIELD_SPENT], 1);
  assert.equal(sheet.notes.approximate[FIELD_SPENT], 1);
  assert.equal(sheet.xrefs.BASE.entities[2].value, "P".repeat(parts.length));
  assert.equal(sheet.xrefs.BASE.entities[3].value, large.value);

  // Inputs that require the original graph walk or evaluation order.
  const cycle = {};
  cycle.BASE = { read: host, xrefs: cycle };
  const expected = pictureDrawing(host, { xrefs: cycle });
  assert.deepEqual(api.pictureDrawing(host, { xrefs: cycle }).notes, expected.notes);
  let calls = 0;

  const opts = {
    get layout() {
      calls++;

      return "P";
    },
  };

  assert.deepEqual(
    api.pictureDrawing(read, opts).drawing,
    pictureDrawing(read, { layout: "P" }).drawing,
  );
  assert.equal(calls, 1);
}
