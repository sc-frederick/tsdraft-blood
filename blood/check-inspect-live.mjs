// Exercise the live public boundary, including values absent from JSON.
// Run with node --experimental-ffi blood/check-inspect-live.mjs or append --wasm.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as ts from "../src/index.ts";
import { pictureDrawing } from "../src/read/picture.ts";
import { READ_PAPER, READ_PLOT_SCALE } from "../src/picture-marks.ts";
import { attachTextFont, registerTextFont } from "../src/text-font.ts";
import { outputBytes } from "./export-model.mjs";
import { readOperations } from "./read-operations.mjs";
import { reviewAPI } from "./review.mjs";

function liveDrawingChecks(call, inspectText, drawing) {
  const encoder = new TextEncoder();

  const strict = (model) =>
    outputBytes(
      call,
      JSON.stringify(model),
      undefined,
      { format: "inspect" },
      undefined,
      encoder.encode('{"format":"inspect"}'),
    );

  const text = drawing.entities[0];
  const table = { kind: "table", layer: "0", at: [0, 0], columns: [4], rows: [["CELL"]] };
  const valid = { ...drawing, entities: [text, { ...text, value: "SECOND" }] };
  const clean = ts.inspectText(valid);
  assert.equal(clean[0].rule, "text-overlaps-text");
  assert.deepEqual(JSON.parse(new TextDecoder().decode(strict(valid))), clean);
  assert.deepEqual(inspectText(valid, { scale: undefined, checkTextSize: undefined }), clean);

  for (const ignored of [
    { ...text, value: 3 },
    { ...text, value: undefined },
    { ...text, value: null },
    { ...text, value: ["A"] },
    { ...text, kind: "paragraph", value: false },
    table,
    { ...table, style: "missing" },
    { ...table, style: null },
  ]) {
    const model = { ...drawing, entities: [text, ignored, { ...text, value: "SECOND" }] };
    const found = inspectText(model);
    assert.deepEqual(found, ts.inspectText(model));
    assert.equal(found[0].entity, 2);
    assert.equal(found[0].other.entity, 0);
    assert.equal(strict(model), undefined);
  }

  for (const malformed of [
    { ...valid, layers: [] },
    { ...valid, patterns: [{ name: "EMPTY", lines: [] }] },
    { ...valid, linetypes: [], layers: [{ ...valid.layers[0], linetype: "MISSING" }] },
  ]) {
    assert.deepEqual(inspectText(malformed), ts.inspectText(malformed));
    assert.equal(strict(malformed), undefined);
  }

  const blocks = [
    {
      name: "B",
      entities: [{ ...text, value: 2 }],
      attributes: [{ ...text, kind: "paragraph", tag: "A", width: "12" }],
    },
  ];

  const insert = { kind: "insert", layer: "0", block: "B", at: [0, 0] };
  const placed = { ...drawing, blocks, entities: [insert, { ...text, style: undefined }] };
  assert.deepEqual(inspectText(placed), ts.inspectText(placed));
  assert.equal(strict(placed), undefined);

  const sheet = ts.createDrawing({ units: "in", recordCalls: true });
  sheet.layout("A", { paper: "ARCH D" }, () => {
    sheet.text([10, 10], "A", { height: 1 });
    sheet.text([10, 10], "B", { height: 1 });
    sheet.text([10, 10], "C", { height: 1 });
  });
  const model = sheet.build();
  model.layouts[0].entities[0] = { ...text, value: null };
  const report = inspectText(model);
  assert.deepEqual(report, ts.inspectText(model));
  assert.ok(report[0].call);

  const grid = ts.createDrawing({ units: "in" });
  grid.tableStyle({ name: "S", textHeight: 1 });
  grid.table({ style: "S", at: [0, 0], columns: [10], rows: [["CELL"]] });
  grid.text([0, -1.2], "OVERLAPPING TEXT", { height: 1 });
  const built = grid.build();
  const mixed = { ...built, entities: [table, ...built.entities] };
  const overlaps = inspectText(mixed);
  assert.deepEqual(overlaps, ts.inspectText(mixed));
  assert.equal(overlaps[0].other.entity, 1);
  liveTableChecks(inspectText, built);
}

function liveTableChecks(inspectText, drawing) {
  const refused = reviewAPI(() => undefined, ts);
  const problem = new Error("unreadable cell style");

  function observe(inspect, throwing) {
    const reads = [];

    function watch(label, value) {
      return new Proxy(value, {
        ownKeys(target) {
          reads.push("keys");

          return Reflect.ownKeys(target);
        },
        get(target, key) {
          reads.push(label + "." + String(key));

          if (throwing && key === "data") throw problem;

          return target[key];
        },
      });
    }

    const title = watch("title", { textHeight: 1 });
    const first = watch("S", { name: "S", textHeight: 1, title });
    const second = watch("T", { name: "T", textHeight: 2, title });
    const warnings = inspect({ ...drawing, tableStyles: [first, second, first] });

    return { reads, warnings };
  }

  for (const throwing of [false, true]) {
    const expected = observe(ts.inspectText, throwing);
    assert.equal(expected.reads.includes("keys"), false);
    assert.equal(expected.reads.filter((k) => k === "title.textHeight").length, 1);
    assert.equal(expected.warnings.length > 0, !throwing);
    assert.deepEqual(observe(inspectText, throwing), expected);
    assert.deepEqual(observe(refused.inspectText, throwing), expected);
  }

  // A slot getter is outside the style copy. Let the original walk
  // read it once, propagating the thrown value without interception.
  let count = 0;

  const tableStyles = Object.defineProperty([], 0, {
    get() {
      count++;
      throw problem;
    },
  });

  const guarded = reviewAPI(() => assert.fail("Unexpected native call"), ts);
  assert.throws(
    () => guarded.inspectText({ ...drawing, tableStyles }),
    (e) => e === problem,
  );
  assert.equal(count, 1);
}

function liveOptionChecks(inspectText, drawing, read) {
  const invalid = { scale: { units: "ft", ratio: 0.0001 } };
  const tolerance = { checkLeaderTips: true, leaderTipTolerance: -1 };
  const units = { ...read, header: { ...read.header, insunits: 6 } };
  const over = { read: units };

  for (const options of [
    invalid,
    tolerance,
    { ...tolerance, leaderTipTolerance: "1" },
    { ...tolerance, leaderTipTolerance: Infinity },
    { ...tolerance, leaderTipTolerance: NaN },
    { ...invalid, ...tolerance, leaderTipTolerance: -Infinity, over },
    { scale: { units: "ft", ratio: 1 } },
    { scale: { units: "in", ratio: -0 } },
    { scale: { units: "in", ratio: 1e22 } },
    { scale: { units: "in", ratio: "1" } },
    { scale: { ratio: 1 } },
    { ...invalid, ...tolerance },
    { ...invalid, ...tolerance, over },
  ]) {
    assert.throws(
      () => ts.inspectText(drawing, options),
      (expected) => {
        assert.ok(expected instanceof RangeError);
        assert.throws(() => inspectText(drawing, options), {
          name: "RangeError",
          message: expected.message,
        });

        return true;
      },
    );
  }
}

async function livePictureChecks(inspectText, inspectDimensions) {
  const d = ts.createDrawing({ units: "in" });
  d.textStyle({ name: "NOTES", font: "Arial" });
  d.layout("A", { paper: "ARCH D" }, () => {
    d.paragraph("Alpha\nBeta\nGamma", { at: [1, 20], height: 0.1, width: 3, style: "NOTES" });
    d.text([1, 19.56], "Delta", { height: 0.1, style: "NOTES" });
    d.text([32, 23.99], "Off sheet", { height: 0.25 });
  });
  const raw = ts.toDXF(d.build()).replace("Alpha\\PBeta\\PGamma", "Alpha^JBeta^M^JGamma");
  const read = await ts.readDXF(raw, { geometry: true });
  const { drawing } = pictureDrawing(read);
  const sheet = drawing.layouts[0];
  assert.equal(sheet.entities[0].value, "Alpha\nBeta\r\nGamma");

  for (const layout of [
    sheet,
    { ...sheet, paper: "Plotter", [READ_PAPER]: { ...sheet[READ_PAPER], media: "Plotter" } },
  ]) {
    const source = { ...drawing, layouts: [layout] };
    const diagnostics = inspectText(source);
    assert.deepEqual(diagnostics, ts.inspectText(source));
    assert.deepEqual(
      diagnostics.map((d) => d.rule),
      ["text-overlaps-text", "text-off-paper"],
    );
    assert.deepEqual(inspectDimensions(source), ts.inspectDimensions(source));
  }

  const leader = ts.createDrawing({ units: "in" });
  leader.leaderStyle({ name: "L", textHeight: 1, arrowSize: 0.25, landing: 1, gap: 0.1 });
  leader.block("TAG", {}, () => leader.circle([0, 0], 3));
  leader.text([6, 10], "WIDE LABEL", { height: 1 });
  leader.leader(
    { block: "TAG" },
    { style: "L", at: [0, 0], to: [-5, -5], toFarSide: [8, 20], side: "right" },
  );
  const tag = await ts.readDXF(ts.toDXF(leader.build()), { geometry: true });
  const picture = pictureDrawing(tag).drawing;
  assert.equal(picture.blocks[0].entities, picture.blocks[1].entities);
  const crossing = inspectText(picture);
  assert.deepEqual(crossing, ts.inspectText(picture));
  assert.equal(crossing[0].rule, "text-crossed-by-leader");

  return drawing;
}

function liveListChecks(inspectText, drawing) {
  const text = drawing.entities[0];
  const more = { ...text, value: "Overlapping" };

  for (const holes of [new Array(1), new Array(2 ** 32 - 1)]) {
    const blank = { ...drawing, entities: holes };
    assert.deepEqual(inspectText(blank), ts.inspectText(blank));

    for (const lists of [
      { layers: holes },
      { textStyles: holes },
      { patterns: [{ name: "HOLE", lines: holes }] },
    ]) {
      const model = { ...drawing, entities: [text, more], ...lists };
      const found = inspectText(model);
      assert.deepEqual(found, ts.inspectText(model));
      assert.equal(found[0].rule, "text-overlaps-text");
    }

    for (const blankFigure of [
      { kind: "polyline", points: holes, closed: true },
      { kind: "wipeout", points: holes },
      { kind: "hatch", loops: holes },
      { kind: "hatch", loops: [{ points: holes }] },
    ]) {
      const model = { ...drawing, entities: [text, { ...blankFigure, layer: "0" }, more] };
      const found = inspectText(model);
      assert.deepEqual(found, ts.inspectText(model));
      assert.equal(found[0].entity, 2);
      assert.equal(found[0].other.entity, 0);
    }
  }
}

export async function checkInspectLive(call) {
  const unexpected = () => assert.fail("Unexpected fallback to the host");

  const reference = {
    ...ts,
    inspectText: unexpected,
    inspectDimensions: unexpected,
    placeCallouts: unexpected,
  };

  const { inspectText, inspectDimensions } = reviewAPI(call, reference);
  const { placeCallouts } = readOperations(call, reference);
  const over = async (builder) => ts.readDXF(ts.toDXF(builder.build()), { geometry: true });
  const d = ts.createDrawing({ units: "in", recordCalls: true });
  d.text([1, 1], "NEW", { height: 0.25 });
  const drawing = d.build();
  const file = ts.createDrawing({ units: "in" });
  file.leaderStyle({ name: "N", textHeight: 0.1, arrowSize: 0.05, landing: 0.1, gap: 0.05 });
  file.text([1, 1], "EXISTING", { height: 0.25 });
  const read = await over(file);
  liveDrawingChecks(call, inspectText, drawing);
  liveListChecks(inspectText, drawing);
  const imported = await livePictureChecks(inspectText, inspectDimensions);
  liveOptionChecks(inspectText, drawing, read);
  const options = { over: { read }, scale: { units: "in", ratio: 1 } };
  const warning = inspectText(drawing, options);
  const expected = ts.inspectText(drawing, options);
  assert.deepEqual(warning, expected);
  assert.equal(warning[0].overHandle, read.model.entities[0].handle);
  assert.ok(warning[0].call);
  options.over.skipLayers = ["0"];
  assert.deepEqual(inspectText(drawing, options), []);

  const old = ts.createDrawing({ units: "in" });
  old.leaderStyle({ name: "N", textHeight: 1, arrowSize: 0, landing: 0, gap: 0 });
  const bare = (tip, at) => ({ kind: "leader", layer: "0", style: "N", shafts: [[tip]], at });

  const crossed = {
    ...old.build(),
    entities: [bare([0, 0], [10, 0]), bare([5, -3], [5, 3])],
  };

  const report = inspectText(crossed);
  assert.deepEqual(report, ts.inspectText(crossed));
  assert.equal(report[0].rule, "leader-crosses-leader");

  const dimension = {
    kind: "linear-dimension",
    layer: "0",
    style: "D",
    from: [0, 0],
    to: [10, 0],
    line: [0, -1],
  };

  const style = {
    name: "D",
    textHeight: 0.125,
    arrowSize: 0.1,
    extensionOffset: 0.04,
    extensionBeyond: 0.08,
    textGap: 0.04,
    precision: 3,
  };

  const insert = (i) => ({ kind: "insert", layer: "0", block: "B" + i, at: [0, 0] });
  const line = { kind: "line", layer: "0", from: [0, 0], to: [10, 0] };

  const blocks = Array.from({ length: 512 }, (_, i) => ({
    name: "B" + i,
    base: [0, 0],
    entities: [i ? insert(i - 1) : line],
  }));

  const chained = {
    ...ts.createDrawing({ units: "in" }).build(),
    dimensionStyles: [style],
    blocks,
    entities: [dimension, insert(blocks.length - 1), { ...dimension, to: [40, 0] }],
  };

  const gaps = inspectDimensions(chained);
  assert.deepEqual(gaps, ts.inspectDimensions(chained));
  assert.equal(gaps.length, 1);

  const optional = {
    ...chained,
    entities: chained.entities.map((e) => ({ ...e, color: undefined })),
  };

  assert.deepEqual(inspectDimensions(optional), ts.inspectDimensions(optional));
  const twice = { ...chained, dimensionStyles: [{ ...style, textHeight: 0.01 }, style] };
  assert.deepEqual(inspectText(twice), ts.inspectText(twice));

  const note = { id: "a", style: "N", text: "NOTE", to: [5, 5] };
  const notes = [];
  notes[1] = note;
  const extra = ts.createDrawing({ units: "in" });
  extra.xref("BASE", "base.dwg");
  const config = { ratio: 1, drawing: extra.build() };
  const result = placeCallouts(read, notes, config);
  assert.deepEqual(result, ts.placeCallouts(read, notes, config));
  assert.equal(result[0].code, "bad-input");
  assert.equal(result[1].path[0], result[1].leader.to);
  assert.equal(result[1].path[1], result[1].leader.at);

  const sparseLines = [];
  sparseLines[1] = "NOTE";

  const malformed = [
    note,
    null,
    { ...note, id: "lines", text: sparseLines },
    { ...note, id: "landing", landing: Number.NaN },
    { ...note, id: "range", within: Infinity },
  ];

  assert.deepEqual(
    placeCallouts(read, malformed, config),
    ts.placeCallouts(read, malformed, config),
  );

  const standard = ts.BUILT_IN_STANDARD;
  const view = ts.createDrawing({ standard, units: "ft" }).view("plan", { scale: "1in-10ft" });
  const plan = await over(ts.createDrawing({ units: "ft" }));
  const request = [{ ...note, style: "notes", view }];
  const settings = { standard, ratio: 120 };
  const placed = placeCallouts(plan, request, settings);
  assert.deepEqual(placed, ts.placeCallouts(plan, request, settings));
  assert.equal(placed[0].leader.view, view);

  const attached = ts.createDrawing({ units: "in" });
  attached.xref("SURVEY", "survey.dwg", { attach: true });
  attached.insert("SURVEY", [0, 0]);
  const host = await over(attached);
  const withRefs = { ratio: 1, drawing: file.build(), xrefs: { SURVEY: { read } } };
  assert.deepEqual(placeCallouts(host, [note], withRefs), ts.placeCallouts(host, [note], withRefs));

  const back = ts.createDrawing({ units: "in" });
  back.xref("BASE", "base.dwg", { attach: true });
  back.insert("BASE", [0, 0]);
  back.line([5, 5], [5, 8]);
  const xrefs = {};
  xrefs.SURVEY = { read: await over(back), xrefs };
  xrefs.BASE = { read: host, xrefs };
  const cycle = { ...withRefs, xrefs };
  assert.deepEqual(placeCallouts(host, [note], cycle), ts.placeCallouts(host, [note], cycle));
  assert.equal(xrefs.BASE.read.xrefs[0].overlay, false);

  // The fallback alone can observe a getter or consume attached metrics.
  const marker = {};
  const fallback = { ...ts, inspectText: () => marker, placeCallouts: () => marker };
  const review = reviewAPI(unexpected, fallback);
  const operations = readOperations(unexpected, fallback);

  const getter = {
    get read() {
      return unexpected();
    },
  };

  assert.equal(review.inspectText(drawing, { over: getter }), marker);
  assert.equal(review.inspectText(drawing, { leaderTipTolerance: Infinity }), marker);
  assert.equal(review.inspectText({ ...drawing, tableStyles: [getter] }), marker);

  // A failed probe can catch a throwing getter. Count reads independently
  // to ensure a refusal leaves all observable work to the JS caller.
  let reads = 0;

  const observed = () => {
    reads++;

    return unexpected();
  };

  const customSlice = Object.defineProperty(new Array(1), "slice", { get: observed });
  const accessor = Object.defineProperty(new Array(2), "1", { get: observed });

  const inherited = Object.setPrototypeOf(
    new Array(1),
    Object.create(Array.prototype, {
      0: { get: observed },
    }),
  );

  class OtherList extends Array {}

  for (const entities of [
    customSlice,
    Object.defineProperty(new Array(1), "slice", { value: observed }),
    Object.defineProperty(new Array(1), "constructor", {
      value: {
        get [Symbol.species]() {
          return observed();
        },
      },
    }),
    Object.defineProperty(new Array(1), "0", { get: observed }),
    accessor,
    inherited,
    new OtherList(1),
    new Proxy(new Array(1), {
      get: observed,
      getPrototypeOf: observed,
      ownKeys: observed,
      getOwnPropertyDescriptor: observed,
    }),
  ]) {
    assert.equal(review.inspectText({ ...drawing, entities }), marker);
  }

  const decorated = Object.assign(new Array(1), { note: "unexpected" });
  assert.equal(review.inspectText({ ...drawing, entities: decorated }), marker);
  assert.equal(
    review.inspectText({ ...drawing, entities: new Array(1) }, { checkLeaderTips: true }),
    marker,
  );

  const sparse = { ...drawing, entities: new Array(2 ** 32 - 1) };
  const charged = reviewAPI(unexpected, ts).inspectDimensions(sparse);
  assert.deepEqual(charged, ts.inspectDimensions(sparse));
  assert.equal(charged[0].rule, "dimension-check-capped");
  const scaled = { ...imported.layouts[0], [READ_PLOT_SCALE]: 2 };
  assert.equal(review.inspectText({ ...imported, layouts: [scaled] }), marker);
  const hidden = { ...imported.layouts[0] };
  Object.defineProperty(hidden, READ_PAPER, { get: observed });
  assert.equal(review.inspectText({ ...imported, layouts: [hidden] }), marker);
  assert.equal(reads, 0);
  assert.equal(
    operations.placeCallouts(
      read,
      [
        {
          ...note,
          get view() {
            return unexpected();
          },
        },
      ],
      config,
    ),
    marker,
  );
  assert.equal(
    operations.placeCallouts(host, [note], { ratio: 1, xrefs: { SURVEY: getter } }),
    marker,
  );

  const face = registerTextFont({ file: "test.shx" }, {});
  attachTextFont(read.textStyles[0], face);
  assert.equal(review.inspectText(drawing, options), marker);
  assert.equal(operations.placeCallouts(host, [note], withRefs), marker);

  const guarded = reviewAPI(call, fallback);
  assert.equal(guarded.inspectText(crossed, { drawNoPlot: "true" }), marker);
  const bad = { ...drawing.entities[0], value: null, height: -1 };
  // Blood inspects what `lint` refuses, as the library does.
  const refused = { ...drawing, entities: [bad] };
  assert.deepEqual(guarded.inspectText(refused), ts.inspectText(refused));

  for (const empty of [{ shafts: [] }, { text: [] }]) {
    const odd = { ...crossed, entities: [{ ...crossed.entities[0], ...empty }] };
    const found = guarded.inspectText(odd);
    if (found !== marker) assert.deepEqual(found, ts.inspectText(odd));
  }
}

if (import.meta.main) {
  const raw = (call) => call;

  const call = process.argv.includes("--wasm")
    ? await (
        await import("./wasm.mjs")
      ).wasmEngine(readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url)), raw)
    : (await import("./native.mjs")).nativeEngine(raw);

  await checkInspectLive(call);
  console.log("Live inspection and callout checks passed");
}
