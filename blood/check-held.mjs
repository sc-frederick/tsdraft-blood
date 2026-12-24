// Change one drawing between jobs in every way it can change, and compare each job with TypeScript.
// Blood keeps what it found about the last drawing, so this is where stale output would show.
//
//   node --experimental-ffi check-held.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import * as ts from "../src/index.ts";
import { fileOutsideText } from "../src/dimensions.ts";
import { attachTextFont, readTextFont } from "../src/text-font.ts";
import { drawingBytes, inOneRun, origins } from "./dwg-snapshot.mjs";
import { createEngine } from "./engine.mjs";
import { holding } from "./held.mjs";
import { nativeEngine } from "./native.mjs";
import { wasmEngine } from "./wasm.mjs";

const font = readFileSync(
  new URL("../cli/assets/fonts/JetBrainsMono-Regular.ttf", import.meta.url),
);

function reference() {
  const d = ts.createDrawing({ units: "in" });
  d.rect([0, 0], 3, 2);
  d.text([0.5, 0.5], "DETAIL", { height: 0.25 });

  return d.build();
}

// Long enough for Blood to hold, with something of each kind of list.
function build() {
  const d = ts.createDrawing({ units: "in" });
  d.linetype({ name: "DASHED", description: "Dashed", pattern: [0.5, -0.25] });
  d.textStyle({ name: "Notes", font: "txt.shx" });
  d.dimensionStyle({
    name: "Sizes",
    textHeight: 0.3,
    arrowhead: "architectural-tick",
    arrowSize: 0.2,
    extensionOffset: 0.1,
    extensionBeyond: 0.1,
    textGap: 0.1,
    precision: 2,
  });
  d.layer("Walls", { color: 3 });
  d.layer("Notes", { color: 5 });
  d.layer("Dashed", { color: 1, linetype: "DASHED" });
  d.xref("REF", "ref.dwg");
  d.block("DOOR", {}, () => {
    d.line([0, 0], [1, 0]);
    d.arc([0, 0], 1, 0, 90);
  });
  d.layer("Walls", () => {
    for (let i = 0; i < 1100; i++) d.line([i % 40, i / 30], [(i % 40) + 0.75, i / 30 + 0.5]);
    d.polyline([
      [1, 1],
      [5, 1],
      [5, 4],
    ]);
    d.circle([20, 10], 2);
    d.insert("DOOR", [3, 3]);
  });
  d.layer("Dashed", () => d.line([0, 36], [40, 36]));
  d.layer("Notes", () => {
    d.text([2, 2], "PLAN", { height: 0.5, style: "Notes" });
    d.insert("REF", [30, 5]);
    d.linearDimension([0, 0], [6, 0], [0, -2], { style: "Sizes" });
  });

  for (const name of ["A1", "A2"])
    d.layout(name, { paper: "ANSI B" }, (s) => {
      s.viewport([1, 1], 12, 8, { center: [20, 18], ratio: 1 / 4 });
      d.text([1, 0.5], "SHEET " + name, { height: 0.2 });
    });

  // The builder may freeze or share what it returns. A caller's own drawing does neither.
  return structuredClone(d.build());
}

const line = (d) => d.entities.find((e) => e.kind === "line");
const text = (d) => d.entities.find((e) => e.kind === "text");
const poly = (d) => d.entities.find((e) => e.kind === "polyline");
const layer = (d) => d.layers.find((l) => l.name === "Walls");

// Name, change and, where no job shows it, "same". Changes add up, so each starts from the last.
const changes = [
  ["a coordinate", (d) => (line(d).from[0] = 0.125)],
  ["a coordinate to a negative zero", (d) => (line(d).from[1] = -0)],
  ["a number of the same length", (d) => (line(d).from[0] = 0.375)],
  ["a point", (d) => (line(d).to = [7, 7])],
  ["a point to an equal one", (d) => (line(d).to = [7, 7]), "same"],
  ["text of the same length", (d) => (text(d).value = "PLAT")],
  ["text outside ASCII", (d) => (text(d).value = "PLÄT")],
  ["a new field", (d) => (line(d).color = 6)],
  ["a deleted field", (d) => delete line(d).color],
  ["a field set to undefined", (d) => (line(d).color = undefined), "same"],
  ["a list's new item", (d) => poly(d).points.push([1, 4])],
  ["a list's length", (d) => (poly(d).points.length = 3)],
  ["a list's order", (d) => poly(d).points.reverse()],
  ["a new entity", (d) => d.entities.push({ ...line(d), from: [9, 9], to: [12, 30] })],
  ["a removed entity", (d) => d.entities.splice(5, 1)],
  ["the order of entities", (d) => d.entities.reverse()],
  ["the list of entities", (d) => (d.entities = d.entities.slice(1))],
  ["a layer's color", (d) => (layer(d).color = 2)],
  ["a frozen layer", (d) => (d.layers.find((l) => l.name === "Notes").frozen = true)],
  ["a thawed layer", (d) => delete d.layers.find((l) => l.name === "Notes").frozen],
  ["a linetype", (d) => (d.linetypes[0].pattern[0] = 1.5)],
  ["the linetype scale", (d) => (d.linetypeScale = 2)],
  ["a text style", (d) => (d.textStyles.find((s) => s.name === "Notes").widthFactor = 0.8)],
  ["a block's entity", (d) => (d.blocks[0].entities[0].to[0] = 1.5)],
  ["a block's base point", (d) => (d.blocks[0].base = [0.5, 0])],
  ["an xref's path", (d) => (d.xrefs[0].path = "sub/ref.dwg")],
  ["a viewport's center", (d) => (d.layouts[0].viewports[0].center = [18, 17])],
  ["a viewport's frozen layers", (d) => (d.layouts[1].viewports[0].frozenLayers = ["Walls"])],
  ["a sheet's text", (d) => (d.layouts[1].entities[0].value = "SHEET A9")],
  ["a sheet's name", (d) => (d.layouts[1].name = "A9")],
  ["a removed sheet", (d) => d.layouts.pop()],
  ["the units", (d) => (d.units = "ft")],
  ["an undefined layer", (d) => (line(d).layer = "GONE")],
  ["a defined layer", (d) => (line(d).layer = "Walls")],
  ["a number that isn't finite", (d) => (line(d).from[0] = NaN)],
  ["a finite number", (d) => (line(d).from[0] = 0.25)],
  [
    "a getter",
    (d) => Object.defineProperty(line(d), "to", { get: () => [8, 1], configurable: true }),
  ],
  [
    "a value in place of a getter",
    (d) =>
      Object.defineProperty(line(d), "to", {
        value: [8, 2],
        writable: true,
        enumerable: true,
        configurable: true,
      }),
  ],
  ["a getter in a list", (d) => Object.defineProperty(line(d).to, 0, { get: () => 6 })],
  ["a list without a getter", (d) => (line(d).to = [6, 3])],
  ["a proxy", (d) => (line(d).to = new Proxy([5, 3], {}))],
  ["a list without a proxy", (d) => (line(d).to = [5, 4])],
  ["an inherited field", (d) => Object.setPrototypeOf(line(d), { color: 4 })],
  ["no inherited field", (d) => Object.setPrototypeOf(line(d), Object.prototype)],
  [
    "a list that many entities share",
    (d) => {
      const points = Array.from({ length: 64 }, (_, i) => [i / 8, i % 2]);

      for (let i = 0; i < 3; i++) d.entities.push({ ...poly(d), points });
    },
  ],
  ["a rule kept beside a style", (d) => fileOutsideText.add(d.dimensionStyles[0]), "same"],
  [
    "a font kept beside a style",
    (d) =>
      attachTextFont(
        d.textStyles.find((s) => s.name === "Notes"),
        readTextFont("JetBrainsMono-Regular.ttf", font),
      ),
  ],
  ["the DXF version", (d) => (d.dxf = "R12")],
];

const xrefs = { REF: structuredClone(reference()) };
const fonts = {};

// What the jobs are given besides the drawing can change as well.
const givenChanges = [
  ["an xref's entity", () => (xrefs.REF.entities[0].points[0] = [-1, -1])],
  ["an xref's drawing", () => (xrefs.REF = structuredClone(reference()))],
  ["a missing xref", () => delete xrefs.REF],
  ["a returned xref", () => (xrefs.REF = structuredClone(reference()))],
];

const jobs = {
  lint: (e, d) => e.lint(d),
  "lint with xrefs": (e, d) => e.lint(d, { xrefs }),
  "lint for R12": (e, d) => e.lint(d, { version: "R12" }),
  PDF: (e, d) => e.toPDF(d, { xrefs, fonts }),
  DWG: (e, d) => e.toDWG(d),
  DXF: (e, d) => e.toDXF(d),
  SVG: (e, d) => e.toSVG(d, { xrefs }),
  "SVG of a view": (e, d) => e.toSVG(d, { view: [0, 0, 10, 10] }),
  "SVG of sheets": (e, d) => d.layouts.map(({ name }) => e.toSVG(d, { layout: name, xrefs })),
};

function answer(job, engine, drawing) {
  try {
    return structuredClone(job(engine, drawing));
  } catch (error) {
    return { name: error.name, message: error.message, diagnostics: error.diagnostics };
  }
}

const answers = (engine, drawing) =>
  Object.fromEntries(
    Object.entries(jobs).map(([name, job]) => [name, answer(job, engine, drawing)]),
  );

let held = 0;

// The loader's own wrapper hides its calls, so this puts another one in front of it to count them.
const counted = (call) =>
  createEngine(
    holding((symbol, ...rest) => {
      if (symbol === "tsdraft_held") held++;

      return call(symbol, ...rest);
    }),
  );

const bytes = readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url));
const engines = { wasm: await wasmEngine(bytes, counted), native: nativeEngine(counted) };

// An assertion would describe the difference between two whole plots.
function same(actual, expected, what) {
  for (const name of Object.keys(jobs))
    assert.ok(isDeepStrictEqual(actual[name], expected[name]), name + " after " + what);
}

const drawing = build();

assert.ok(drawingBytes(drawing).length > 65536);

let before = answers(ts, drawing);

for (const [name, engine] of Object.entries(engines)) {
  same(answers(engine, drawing), before, "a first run on " + name);
  held = 0;
  same(answers(engine, drawing), before, "a second run on " + name);
  assert.ok(held > 5, "The jobs reach the held drawing on " + name);
}

for (const [what, change, effect] of [...givenChanges, ...changes]) {
  change(drawing);
  const expected = answers(ts, drawing);

  for (const engine of Object.values(engines)) same(answers(engine, drawing), expected, what);

  assert.equal(isDeepStrictEqual(expected, before), effect === "same", "Output after " + what);
  before = expected;
}

// The loaders hold a drawing without being asked to.
{
  const Registry = globalThis.FinalizationRegistry;
  const d = build();
  const expected = answers(ts, d);
  let registered = 0;

  globalThis.FinalizationRegistry = class extends Registry {
    register(...given) {
      registered++;
      super.register(...given);
    }
  };

  try {
    for (const engine of [await wasmEngine(bytes), nativeEngine()]) {
      registered = 0;
      same(answers(engine, d), expected, "loading an engine");
      same(answers(engine, d), expected, "a second run on it");
      assert.equal(registered, 1);
    }
  } finally {
    globalThis.FinalizationRegistry = Registry;
  }
}

// A run gives the same answers from one snapshot.
{
  const d = build();
  const expected = answers(ts, d);

  for (const engine of Object.values(engines)) {
    const [found, first, second] = engine.inOneRun(engine, d, [xrefs], () => [
      answers(engine, d),
      drawingBytes(d),
      drawingBytes(d, { checkSharedSplines: true }),
    ]);

    same(found, expected, "one run");
    assert.equal(first, second);
    const { model, layouts } = engine.drawingPictures(d, { xrefs });
    assert.equal(model, expected.SVG);
    assert.deepEqual(
      layouts.map((sheet) => sheet.svg),
      expected["SVG of sheets"],
    );
  }

  const shares = (given) =>
    inOneRun(undefined, d, given, () => drawingBytes(d) === drawingBytes(d));

  assert.equal(shares([undefined, { a: [1] }]), true);
  assert.equal(shares([{ a: [new Proxy([], {})] }]), false);
  assert.equal(shares([Object.defineProperty({}, "a", { get: () => 1, enumerable: true })]), false);
  assert.equal(shares([{ a: () => 1 }]), false);
  assert.notEqual(drawingBytes(d), drawingBytes(d));

  // The limit and the counts are those of the call that asks.
  inOneRun(undefined, d, [], () => {
    const { length } = drawingBytes(d);
    const [picture, stats] = [{ inserts: 0 }, {}];
    assert.equal(drawingBytes(d, { limit: length - 1 }), undefined);
    assert.ok(drawingBytes(d, { picture, stats, liveLint: true, omitUndefined: true }));
    assert.deepEqual([picture.inserts, stats], [2, { omitted: 0, exceptional: 0 }]);
  });

  // What starts in a run and goes on after it sees later changes.
  const late = inOneRun(undefined, d, [], async () => {
    const first = drawingBytes(d);
    await undefined;

    return [first, drawingBytes(d)];
  });

  line(d).from[0] = 0.625;
  const [first, last] = await late;
  assert.notDeepEqual(first, last);

  // A field that some callers leave out isn't shared with those that don't.
  line(d).color = undefined;
  inOneRun(undefined, d, [], () => {
    assert.ok(drawingBytes(d, { omitUndefined: true }));
    assert.equal(drawingBytes(d), undefined);
  });
  assert.throws(() => inOneRun(undefined, d, [], () => assert.fail("a job's own error")));
  assert.notEqual(
    drawingBytes(d, { omitUndefined: true }),
    drawingBytes(d, { omitUndefined: true }),
  );
}

// The place is freed once its drawing is gone, and not while a later drawing uses it.
{
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc");
  const sent = [];

  const call = holding((symbol, input) => {
    const job = input[8];
    sent.push(symbol === "tsdraft_held" ? job : symbol);

    return job === 0 ? new Uint8Array(8).fill(7) : new Uint8Array(1);
  });

  const ask = (owner) => {
    const input = new Uint8Array(100);

    if (owner) origins.set(input, owner);
    call("tsdraft_dwg", input, 10, true);
  };

  const collected = async () => {
    for (let i = 0; i < 20; i++) {
      gc();
      await new Promise((done) => setTimeout(done, 5));
    }
  };

  ask();
  assert.deepEqual(sent.splice(0), ["tsdraft_dwg"]);
  const kept = {};
  ask({});
  ask(kept);
  assert.deepEqual(sent.splice(0), [0, 3, 3]);
  await collected();
  assert.deepEqual(sent.splice(0), []);
  ask(kept);
  ask({});
  await collected();
  assert.deepEqual(sent.splice(0), [3, 3, 1]);
  ask(kept);
  assert.deepEqual(sent.splice(0), [0, 3]);
}

console.log(
  "Held drawings follow " + (changes.length + givenChanges.length) + " changes on both backends",
);
