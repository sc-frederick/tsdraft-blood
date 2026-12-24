import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  createDrawing,
  dwgEditor,
  dxfEditor,
  editDrawing,
  inspectReadDimensions,
  inspectReadText,
  readPicture,
  rasterSize,
  readDXF,
  readDWG,
  toDXF,
  toDWG,
  toPDF,
  toSVG,
  withTextFonts,
  readTextFont,
} from "../src/index.ts";
import { leaderTargets } from "../src/picture-marks.ts";
import { createAdapters } from "./engine.mjs";

const fontFile = readFileSync(
  new URL("../cli/assets/fonts/JetBrainsMono-Regular.ttf", import.meta.url),
);

// The font with its PostScript name written over in place.
function renamed(font, name) {
  const file = Buffer.from(font);
  const tables = Array.from({ length: file.readUInt16BE(4) }, (_, i) => 12 + 16 * i);
  const table = tables.find((at) => file.toString("latin1", at, at + 4) === "name");
  const start = file.readUInt32BE(table + 8);
  const strings = start + file.readUInt16BE(start + 4);

  for (let i = 0; i < file.readUInt16BE(start + 2); i++) {
    const record = start + 6 + 12 * i;

    if (file.readUInt16BE(record + 6) !== 6) continue;
    const at = strings + file.readUInt16BE(record + 10);
    assert.ok(2 * name.length <= file.readUInt16BE(record + 8));

    for (let k = 0; k < name.length; k++) file.writeUInt16BE(name.charCodeAt(k), at + 2 * k);
  }

  return file;
}

export async function checkImported(call) {
  // Pictures, PDFs and edits Blood took part in, rather than TypeScript alone.
  let pictures = 0;

  const engine = createAdapters((name, ...args) => {
    const result = call(name, ...args);

    if (name === "tsdraft_output" && result && result.length !== 4) pictures++;

    if (/^tsdraft_(rewrite_dwg|dxf_document)$/.test(name) && result) pictures++;

    return result;
  });

  function check(label, run, expected) {
    const before = pictures;
    const result = run();
    assert.equal(pictures, before + 1, label + " must run in Blood");
    assert.deepEqual(result, expected, label);
  }

  const marked = createDrawing({ units: "in" });
  marked.line([0, 0], [1, 1]);
  marked.leaderStyle({ name: "NOTES", textHeight: 1.25, arrowSize: 1, landing: 2, gap: 0.5 });
  marked.leader("BREAKER", { style: "NOTES", at: [12, 10], to: [0, 0] });
  const preview = await readDXF(toDXF(marked.build()), { geometry: true });
  const leader = preview.model.entities.find((e) => e.kind === "multileader");
  leaderTargets.set(leader, "FEDCBA");

  const tips = {
    scale: { units: "in", ratio: 12 },
    checkLeaderTips: true,
    handles: new Set([leader.handle]),
  };

  const warnings = inspectReadText(preview, tips);
  assert.ok(
    warnings.some((w) => w.rule === "leader-tip-off-target" && w.message.includes("FEDCBA")),
  );
  check("preview target", () => engine.inspectReadText(preview, tips), warnings);

  const drawing = createDrawing({ units: "in" });
  drawing.line([0, 0], [4, 3]);
  drawing.text([1, 1], "SHOP", { height: 0.2 });
  drawing.text([1, 1], "PLAN", { height: 0.2 });
  drawing.layout("P-1", { paper: "ANSI A" }, () => drawing.circle([3, 3], 0.5));
  const sheet = drawing.build();

  for (const file of [
    await readDXF(toDXF(sheet), { geometry: true }),
    await readDWG(toDWG(sheet), { geometry: true }),
  ]) {
    const json = JSON.stringify(file);
    const copy = JSON.parse(json);

    for (const options of [
      { ink: [36, 27, 22], margin: 1 },
      { layout: "P-1", file: "plan.dwg" },
    ]) {
      const picture = readPicture(copy, options);
      check("read SVG snapshot", () => engine.svgReadJSON(json, options), picture.svg);
      check("read picture snapshot", () => engine.readPictureJSON(json, options), picture);
      check("toSVG read", () => engine.toSVG(file, options), toSVG(file, options));
      check("live picture", () => engine.readPicture(file, options), readPicture(file, options));
    }

    // The CLI worker passes these maps even when it finds no referenced
    // files. Exercise the public live APIs, including toSVG's dispatch.
    for (const empty of [() => ({}), () => Object.create(null)]) {
      const cli = Object.freeze({
        file: "plan.dwg",
        drawNoPlot: false,
        xrefs: Object.freeze(empty()),
        pageSizes: Object.freeze(empty()),
      });

      const model = { ...cli, margin: 0 };
      const paper = { ...cli, layout: "P-1" };
      const text = { ...cli, scale: { ratio: 12, units: "in" } };
      check("CLI model", () => engine.readPicture(file, model), readPicture(file, model));
      check("CLI layout", () => engine.readPicture(file, paper), readPicture(file, paper));
      check("CLI SVG", () => engine.toSVG(file, paper), toSVG(file, paper));
      check("CLI read text", () => engine.inspectReadText(file, text), inspectReadText(file, text));
      check(
        "CLI read dimensions",
        () => engine.inspectReadDimensions(file, cli),
        inspectReadDimensions(file, cli),
      );
    }

    const handles = new Set([file.model.entities[1].handle]);

    for (const options of [
      {},
      { handles },
      { handles, added: handles, scale: { ratio: 12, units: "in" } },
    ]) {
      const text = inspectReadText(copy, options);
      const dimensions = inspectReadDimensions(copy, options);
      check("text on a read", () => engine.inspectReadTextJSON(json, options), text);
      check(
        "dimensions on a read",
        () => engine.inspectReadDimensionsJSON(json, options),
        dimensions,
      );
      check(
        "live text",
        () => engine.inspectReadText(file, options),
        inspectReadText(file, options),
      );
      check(
        "live dimensions",
        () => engine.inspectReadDimensions(file, options),
        inspectReadDimensions(file, options),
      );
    }

    assert.throws(() => engine.svgReadJSON("{}"), RangeError);
    assert.throws(() => engine.readPictureJSON("{"), SyntaxError);
    assert.throws(() => engine.readPicture({ ...file, unexpected: undefined }), RangeError);
    assert.deepEqual(engine.inspectReadText(file, { handles: new Set() }), []);
  }

  const host = createDrawing({ units: "in" });
  host.xref("BASE", "base.dwg", { attach: true });
  host.insert("BASE", [10, 10]);
  const source = await readDXF(toDXF(host.build()), { geometry: true });
  const base = await readDWG(toDWG(sheet), { geometry: true });
  const xrefs = { BASE: base };
  const options = { xrefs: JSON.stringify(xrefs), assets: JSON.stringify({ pageSizes: {} }) };
  const json = JSON.stringify(source);
  check(
    "nested read sections",
    () => engine.readPictureJSON(json, options),
    readPicture(source, { xrefs }),
  );

  // The reference has no linetypes of its own: its layer 0 takes the dashes
  // of the host's layer, each line at its own scale. Its texts stand furthest
  // out on every side, and its sheet is plotted at 270 degrees.
  const plain = createDrawing({ units: "in" });
  plain.line([0, 0], [6, 0], { linetypeScale: 0.5 });
  plain.line([0, 0], [0, 6]);

  for (const [i, rotation] of [0, 40, 130, 200, 290].entries()) {
    const at = [9 * Math.cos(1.3 * i), 9 * Math.sin(1.3 * i)];
    plain.text(at, "Room", { height: 0.3, rotation });
  }

  const dashed = createDrawing({ units: "in" });
  dashed.linetype({ name: "DASHY", pattern: [0.5, -0.25] });
  dashed.xref("BASE", "base.dwg", { attach: true });
  dashed.layer("WALLS", { linetype: "DASHY", color: 3 }, () => dashed.insert("BASE", [5, 5]));
  dashed.layout("P-1", { paper: "ANSI B" }, () => dashed.circle([3, 3], 0.5));
  const outer = await readDXF(toDXF(dashed.build()), { geometry: true });
  const inner = await readDXF(toDXF(plain.build()), { geometry: true });
  const turned = { ...outer, layouts: outer.layouts.map((l) => ({ ...l, plotRotation: 3 })) };

  for (const layout of [undefined, "P-1"]) {
    const options = { xrefs: { BASE: inner }, layout };
    check("dashes", () => engine.readPicture(turned, options), readPicture(turned, options));
  }

  const single = createDrawing({ units: "in" });
  single.textStyle({ name: "BODY", font: "Arial" });
  single.layout("A", { paper: "ANSI A" }, () => single.text([1, 2], "45° Ø", { style: "BODY" }));
  const noted = single.build();
  const fonts = { Arial: renamed(fontFile, "Jet Bräins(M)/") };
  check("font name", () => engine.toPDF(noted, { fonts }), toPDF(noted, { fonts }));

  // A note keeps the paragraph and font codes its new text gives, and words
  // replaced in a paragraph stay words. Blood writes a DWG that it has read,
  // and lists a DXF's records for the editor.
  marked.paragraph("SEE PLANS", { at: [1, 20], height: 0.5 });
  const marks = marked.build();
  const path = { replace: ["PLANS", "C:\\Plans {A}"] };

  const dxf = new TextEncoder().encode(toDXF(marks));

  for (const [name, host, bytes, kind, text] of [
    ["dxfEditor", dxfEditor, dxf, "multileader", "\\pi1;NEW"],
    ["dxfEditor", dxfEditor, dxf, "multileader", "\\fArial|b1;NEW"],
    ["dxfEditor", dxfEditor, dxf, "mtext", path],
    ["dwgEditor", dwgEditor, toDWG(marks), "mtext", path],
  ]) {
    const editor = engine[name];
    const read = await editor.read(bytes);
    const { handle } = read.model.entities.find((e) => e.kind === kind);
    const from = { file: "plan", name: "revision", sha256: read.sha256 };
    const edit = editDrawing(from, (e) => e.change(handle, { text })).build(read);
    check(name + " " + kind, () => editor.edit(bytes, edit, read), host.edit(bytes, edit, read));
  }

  const map = readFileSync(new URL("../examples/vicinity-map.png", import.meta.url));
  const maps = { xrefs: {}, pageSizes: Object.create(null) };
  const photo = createDrawing();
  photo.image("vicinity-map.png", [0, 0], { pixels: rasterSize(map), width: 2 });
  const withMap = await readDXF(toDXF(photo.build()), { geometry: true });

  for (const file of [map, new Uint8Array(map)]) {
    const withImage = { ...maps, images: { "vicinity-map.png": file } };
    const picture = readPicture(withMap, withImage);
    assert(picture.svg.includes("base64,"));
    check("CLI file bytes", () => engine.readPicture(withMap, withImage), picture);
  }

  function live(label, read, options) {
    check(label + " picture", () => engine.readPicture(read, options), readPicture(read, options));
    check(label + " SVG", () => engine.toSVG(read, options), toSVG(read, options));
    check(
      label + " text",
      () => engine.inspectReadText(read, options),
      inspectReadText(read, options),
    );
    check(
      label + " dimensions",
      () => engine.inspectReadDimensions(read, options),
      inspectReadDimensions(read, options),
    );
  }

  live("bare read", source, { xrefs });

  const override = {
    ...source,
    layers: [
      ...source.layers,
      {
        name: "BASE|TRACE",
        color: 2,
        on: true,
        plot: true,
        frozen: false,
        locked: false,
        xref: true,
      },
    ],
  };

  const traced = {
    ...base,
    layers: [...base.layers, { ...base.layers[0], name: "TRACE" }],
    model: { ...base.model, entities: base.model.entities.map((e) => ({ ...e, layer: "TRACE" })) },
  };

  const folded = { xrefs: { base: traced } };
  assert.notEqual(readPicture(override, folded).svg, readPicture(source, folded).svg);
  live("host layer override", override, folded);
  live("xref image", source, {
    xrefs: { base: { read: withMap, images: { "vicinity-map.png": map } } },
  });

  // As in the CLI's walkXrefs, every entry holds the same dictionary.
  function library(reads) {
    const all = Object.create(null);

    for (const [key, entry] of Object.entries(reads)) all[key] = { ...entry, xrefs: all };

    return all;
  }

  const pages = createDrawing({ units: "in" });
  pages.underlay("plan.pdf", [0, 0], { pageSize: [16, 12], scale: 0.2, page: "3" });
  pages.line([0, 0], [4, 3]);
  pages.text([1, 1], "SUBJECT", { height: 0.2 });
  const page = pages.build();

  const measurements = {
    pageSizes: { "plan.pdf": { 3: [16, 12] } },
    underlays: { "plan.pdf": { 3: map } },
  };

  const measured = createDrawing({ units: "in" });
  measured.xref("BASE", "base.dwg", { attach: true });
  measured.insert("BASE", [0, 0]);
  measured.text([1, 1], "HOST", { height: 0.2 });
  measured.dimensionStyle({
    name: "D",
    textHeight: 0.125,
    arrowSize: 0.1,
    extensionOffset: 0.04,
    extensionBeyond: 0.08,
    textGap: 0.04,
    precision: 3,
  });
  measured.linearDimension([0, 0], [4, 3], [0, -1], { style: "D" });
  const model = measured.build();
  const nested = createDrawing({ units: "in" });
  nested.xref("SUB", "sub.dwg", { attach: true });
  nested.insert("SUB", [0, 0]);
  const linked = nested.build();

  for (const [format, load] of [
    ["DXF", (d) => readDXF(toDXF(d), { geometry: true })],
    ["DWG", (d) => readDWG(toDWG(d), { geometry: true })],
  ]) {
    const read = await load(page);
    const parent = await load(model);
    const cli = { drawNoPlot: false, file: "host.dwg", pageSizes: Object.create(null) };
    const supplied = { ...cli, xrefs: library({ base: { read, ...measurements } }) };
    assert.ok(readPicture(read, measurements).svg.includes("base64,"));
    live(format + " PDF", read, { ...cli, ...measurements });
    live(format + " xref", parent, supplied);
    const scaled = { ...supplied, scale: { units: "in", ratio: 12 } };
    check(
      format + " CLI text",
      () => engine.inspectReadText(parent, scaled),
      inspectReadText(parent, scaled),
    );
    const sized = { ...cli, pageSizes: measurements.pageSizes };
    check(
      format + " page without PNG",
      () => engine.readPicture(read, sized),
      readPicture(read, sized),
    );
    assert.notDeepEqual(inspectReadText(parent, supplied), inspectReadText(parent));
    assert.notDeepEqual(inspectReadDimensions(parent, supplied), inspectReadDimensions(parent));
    live(format + " nested", parent, {
      ...cli,
      xrefs: library({ BASE: { read: await load(linked) }, SUB: { read, ...measurements } }),
    });
  }

  if (process.argv.includes("--examples")) {
    const example = await import("../examples/plan-set/set.ts");
    const files = Object.create(null);
    const load = (drawing) => readDXF(toDXF(drawing), { geometry: true });

    for (const [name, drawing] of Object.entries(example.xrefs))
      files[name] = { read: await load(drawing) };

    const plan = await load(example.default);
    const cli = { file: "plan-set.dxf", drawNoPlot: false, pageSizes: {}, xrefs: library(files) };
    const cover = { ...cli, layout: example.default.layouts[0].name };
    check("plan set cover", () => engine.readPicture(plan, cover), readPicture(plan, cover));
    const text = { ...cli, scale: { units: "in", ratio: 48 } };
    check("plan set text", () => engine.inspectReadText(plan, text), inspectReadText(plan, text));
    check(
      "plan set dimensions",
      () => engine.inspectReadDimensions(plan, cli),
      inspectReadDimensions(plan, cli),
    );
  }

  const twins = { ...source, xrefs: [...source.xrefs, { ...source.xrefs[0], name: "TWIN" }] };
  const shared = { xrefs: { BASE: base, TWIN: base } };
  check("shared raw read", () => engine.readPicture(twins, shared), readPicture(twins, shared));

  // Hidden keys, custom prototypes and accessors stay on the live route.
  const before = pictures;
  const expected = readPicture(source, { xrefs });
  const hidden = Object.defineProperty({}, "plan.pdf", { value: {} });

  for (const pageSizes of [hidden, new Map(), Object.create({ inherited: true })]) {
    assert.deepEqual(engine.readPicture(base, { pageSizes }), readPicture(base, { pageSizes }));
  }

  const font = readTextFont("test.ttf", fontFile);

  const attached = withTextFonts(
    {
      ...base,
      textStyles: base.textStyles.map((style) => ({
        ...style,
        font: font.file,
        family: font.family,
      })),
    },
    [font],
  );

  const recursive = library({ BASE: { read: { ...source } } });

  const wrapped = { read: base };
  const repeated = { xrefs: { BASE: wrapped, TWIN: wrapped } };
  assert.deepEqual(engine.readPicture(twins, repeated), readPicture(twins, repeated));

  const scaled = {
    scale: { ratio: 12, units: "in" },
    xrefs: library({
      BASE: { read: await readDXF(toDXF(linked), { geometry: true }) },
      SUB: { read: base },
    }),
  };

  assert.deepEqual(engine.inspectReadText(source, scaled), inspectReadText(source, scaled));
  const targeted = { ...tips, xrefs: { BASE: preview } };
  assert.deepEqual(engine.inspectReadText(source, targeted), inspectReadText(source, targeted));

  for (const xrefs of [
    recursive,
    { BASE: { read: attached } },
    { BASE: base, base: withMap },
    { BASE: { read: base, fonts: {} } },
  ]) {
    assert.deepEqual(engine.readPicture(source, { xrefs }), readPicture(source, { xrefs }));
    assert.deepEqual(engine.inspectReadText(source, { xrefs }), inspectReadText(source, { xrefs }));
    assert.deepEqual(
      engine.inspectReadDimensions(source, { xrefs }),
      inspectReadDimensions(source, { xrefs }),
    );
  }

  let reads = 0;

  function unused() {
    reads++;
    throw new Error("unexpected access to an unused image");
  }

  const proxy = new Proxy({}, { getPrototypeOf: unused });
  assert.deepEqual(engine.readPicture(base, { xrefs: proxy }), readPicture(base));
  assert.equal(reads, 0);

  class CustomBytes extends Uint8Array {
    get byteLength() {
      return unused();
    }
  }

  const unusedFiles = ["buffer", "byteLength", "byteOffset"].map((key) =>
    Object.defineProperty(new Uint8Array(map), key, { get: unused }),
  );

  for (const image of [...unusedFiles, new CustomBytes(map)]) {
    const options = { ...maps, images: { unused: image } };
    assert.deepEqual(engine.readPicture(base, options), readPicture(base));
    assert.equal(reads, 0);
  }

  const sizes = {
    "plan.pdf": {
      get 3() {
        return unused();
      },
    },
  };

  const nestedPages = { BASE: { read: base, pageSizes: sizes } };
  assert.deepEqual(engine.readPicture(source, { xrefs: nestedPages }), expected);
  assert.deepEqual(
    engine.inspectReadText(source, { xrefs: nestedPages }),
    inspectReadText(source, { xrefs }),
  );
  assert.equal(reads, 0);

  const getter = {
    get BASE() {
      reads++;

      return base;
    },
  };

  assert.deepEqual(engine.readPicture(source, { xrefs: getter }), expected);
  assert.equal(reads, 1);
  const trap = new Error("option getter");

  const accessor = {
    get xrefs() {
      reads++;
      throw trap;
    },
  };

  for (const read of [engine.readPicture, engine.inspectReadText, engine.inspectReadDimensions]) {
    const calls = reads;
    assert.throws(
      () => read(source, accessor),
      (error) => error === trap,
    );
    assert.equal(reads, calls + 1);
  }

  assert.equal(pictures, before);

  const fallback = createAdapters(() => undefined);
  assert.deepEqual(fallback.readPictureJSON(json, options), readPicture(source, { xrefs }));
}
