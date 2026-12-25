// Run directly, or pass a second copy of the module from the same folder
// to compare bytes, refusals and omitted-field counts against that version.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { fileOutsideText } from "../src/dimensions.ts";
import { withFace } from "../src/text-font.ts";
import { buildSet, xrefs } from "../examples/plan-set/set.ts";
import site from "../examples/site-plan.ts";
import kitchen from "../examples/outdoor-kitchen.ts";
import { DrawingError } from "../src/lint.ts";
import { createAdapters } from "./engine.mjs";
import { measuredStyle } from "./measured-style.mjs";
import * as current from "./dwg-snapshot.mjs";
import { bloodsJobs as jobsOf, quickest } from "./quickest.mjs";

const baseline = process.argv[2] ? await import(pathToFileURL(process.argv[2])) : undefined;
let compared = 0;

function check(fn, ...args) {
  const result = current[fn](...args);

  if (baseline) {
    const old = baseline[fn](...args);
    assert.deepEqual(result, old, fn + " #" + compared);
    compared++;
  }

  return result;
}

const decode = (bytes) => new TextDecoder().decode(bytes);
const text = (v, opts) => decode(check("drawingBytes", v, opts));
const reject = (v) => assert.equal(check("drawingBytes", v), undefined);
const omit = { omitUndefined: true };
const raw = { n: -0, point: [0, -0], z: 0, word: 'abc"\\\n', angle: "45°", pair: "🚀" };

assert.equal(
  text(raw),
  '{"n":-0,"point":[0,-0],"z":0,"word":"abc\\"\\\\\\n","angle":"45°","pair":"🚀"}',
);

for (const value of [site, kitchen, buildSet()]) {
  const bytes = check("drawingBytes", value, omit);
  assert.ok(bytes?.length);
  assert.equal(JSON.stringify(JSON.parse(decode(bytes))), JSON.stringify(value));
  assert.ok(check("drawingBytes", value, { ...omit, limit: bytes.length }));
  assert.equal(check("drawingBytes", value, { ...omit, limit: bytes.length - 1 }), undefined);
}

assert.ok(check("xrefBytes", xrefs, omit));

const mutable = {
  layer: "A",
  pts: [
    [1, 2],
    [3, 4],
  ],
};

const copy = check("drawingBytes", mutable);

mutable.layer = "B";

mutable.pts[0][0] = -0;

delete mutable.pts[1];

reject(mutable);

mutable.pts[1] = [6, 7];

assert.equal(text(mutable), '{"layer":"B","pts":[[-0,2],[6,7]]}');

assert.equal(decode(copy), '{"layer":"A","pts":[[1,2],[3,4]]}');

const shared = { x: 0, y: 2 };
const repeated = Array(2048).fill(shared);

assert.equal(text(repeated), JSON.stringify(repeated));

assert.equal(check("drawingBytes", repeated, { limit: 10000 }), undefined);

// JSON keeps the point values but erases the repeated-list charge in
// lint and in the DXF extents walk. This example fits the 16 MiB limit.
const points = Array.from({ length: 11_000 }, (_, i) => [i, i % 2]);

const polyline = (points, width) => ({
  kind: "polyline",
  layer: "0",
  points,
  closed: false,
  width,
});

const drawing = {
  format: 0,
  units: "in",
  dxf: "R2018",
  layers: [{ name: "0", color: 7 }],
  entities: Array.from({ length: 100 }, (_, i) => polyline(points, i + 1)),
};

assert.ok(JSON.stringify(drawing).length < current.drawingLimit);

assert.equal(current.drawingBytes(drawing), undefined);

assert.equal(current.drawingBytes(drawing, omit), undefined);

// This script also runs before the native build. Neither live call may
// send a request with the shared list expanded into independent copies.
const engine = createAdapters((name) => assert.fail("unexpected native call " + name));
const capped = (diagnostics) => diagnostics.filter((d) => d.rule === "check-capped");

assert.equal(capped(engine.lint(drawing)).length, 1);

assert.throws(
  () => engine.toDXF(drawing),
  (error) => error instanceof DrawingError && capped(error.diagnostics).length === 1,
);

// The package gives each job of a drawing to the quicker engine. It decides that without packing
// the drawing or running its code.
const plain = (entities, viewports = 0) => ({
  ...drawing,
  entities,
  blocks: [],
  layouts: [{ name: "A", entities: [], viewports: Array(viewports).fill({}) }],
  xrefs: [],
});

const some = (length, item) => Array.from({ length }, () => ({ layer: "0", at: [0, 0], ...item }));
const texts = (length) => some(12_000, { kind: "text", value: "x".repeat(length) });

const table = {
  kind: "table",
  columns: Array(5).fill(1),
  rows: Array(1000).fill(Array(5).fill("A")),
};

const dimensions = some(2000, { kind: "linear-dimension" });

const mixed = [
  ...dimensions.slice(0, 200),
  ...some(200, { kind: "leader" }),
  { ...table, rows: table.rows.slice(0, 280) },
];

const lines = (length) => some(length, { kind: "line" });

const square = (size) => [
  {
    points: [
      [0, 0],
      [size, 0],
      [size, size],
      [0, size],
    ],
  },
];

const hatches = (length, size, pattern) =>
  some(length, { kind: "hatch", loops: square(size), pattern });

const wall = { name: "WALL", lines: [{ angle: 45, base: [0, 0], offset: [0, 0.1] }] };
const dashed = { name: "WALL", lines: [{ ...wall.lines[0], dashes: [0.1, -0.1] }] };
const filled = (pattern, ...given) => ({ ...plain(hatches(...given)), patterns: [pattern] });
const [bloods, ours] = [true, false];

// The jobs in turn: lint, toDXF, pictures and the text and dimension checks.
const cases = [
  ["plain texts", plain(texts(1)), [ours, ours, ours, ours]],
  ["lines in many viewports", plain(lines(12_000), 9), [ours, ours, bloods, ours]],
  ["texts over the limit", plain(texts(1500), 9), [ours, ours, ours, ours]],
  ["a table", plain([table]), [bloods, bloods, bloods, bloods]],
  ["some dimensions", plain(dimensions.slice(0, 1200)), [ours, bloods, ours, ours]],
  ["dimensions", plain(dimensions.concat(dimensions)), [bloods, bloods, ours, ours]],
  ["dimensions in many viewports", plain(dimensions, 12), [bloods, bloods, bloods, ours]],
  ["few dimensions", plain(dimensions.slice(0, 600)), [ours, ours, ours, ours]],
  [
    "dimensions and a viewport",
    plain(dimensions.concat(dimensions), 1),
    [ours, bloods, ours, ours],
  ],
  ["a few of each", plain(mixed, 1), [bloods, bloods, bloods, ours]],
  ["some leaders", plain(some(1000, { kind: "leader" })), [ours, bloods, ours, ours]],
  ["leaders", plain(some(3000, { kind: "leader" })), [bloods, bloods, bloods, bloods]],
  ["patterns of few lines", filled(wall, 200, 1, { name: "WALL" }), [ours, ours, ours, ours]],
  ["patterns of many", filled(wall, 200, 50, { name: "WALL" }), [ours, ours, bloods, ours]],
  [
    "a scale of many",
    filled(wall, 200, 1, { name: "WALL", scale: 0.01 }),
    [ours, ours, bloods, ours],
  ],
  ["a pattern of dashes", filled(dashed, 5, 50, { name: "WALL" }), [ours, ours, bloods, ours]],
  ["spaced lines", plain(hatches(200, 50, { spacing: 0.1 })), [ours, ours, bloods, ours]],
  [
    "a pattern that is missing",
    plain(hatches(200, 50, { name: "WALL" })),
    [ours, ours, ours, ours],
  ],
  ["a pattern of wrong values", plain(hatches(9, 5, { spacing: 1n })), [ours, ours, ours, ours]],
  ["solid hatches", plain(some(3000, { kind: "hatch" })), [ours, ours, ours, ours]],
  ["one long polyline", plain([polyline(points, 1)], 9), [ours, ours, ours, ours]],
  ["an xref in many viewports", { ...plain([], 9), xrefs: [{}] }, [ours, ours, bloods, bloods]],
];

const bloodsJobs = (value) => jobsOf(value, () => current);

for (const [name, value, expected] of cases) {
  const { lint, toDXF, pictures, checks } = bloodsJobs(value);
  assert.deepEqual([lint, toDXF, pictures, checks], expected, name);
}

assert.equal(bloodsJobs(plain(lines(8000), 1)).plot, ours);

assert.equal(bloodsJobs(plain(lines(8000), 2)).plot, bloods);

assert.equal(bloodsJobs(plain(some(8000, { kind: "insert" }))).plot, ours);

assert.equal(bloodsJobs(plain(some(2000, { kind: "insert" }), 1)).plot, bloods);

const guarded = {
  ...plain([]),
  get entities() {
    return assert.fail("ran a getter");
  },
};

assert.ok(Object.values(bloodsJobs(guarded)).every(Boolean));

assert.ok(current.drawingBytes(plain(texts(1000), 9), omit));

assert.equal(current.drawingBytes(cases[2][1], omit), undefined);

// Without the engine's files no job is Blood's.
for (const [name, value] of cases)
  assert.ok(!Object.values(jobsOf(value, () => undefined)).some((job, i) => job && i < 4), name);

const calls = [];
const record = (name) => (_library, _drawing, _given, job) => (calls.push(name), job?.());

const recorded = {
  ...engine,
  drawingBytes: current.drawingBytes,
  inOneRun: record("inOneRun"),
  dimensionWarnings: record("dimensionWarnings"),
  drawingSummaries: record("drawingSummaries"),
  lint: () => "engine",
};

let loads = 0;

const routed = quickest(() => (loads++, recorded), ["lint"], ["inOneRun"]);

// Not a drawing: the engine says what is wrong with it.
assert.equal(routed.lint(undefined), "engine");

// A drawing is judged again once its model has grown.
const growing = plain(lines(10));

loads = 0;

assert.notEqual(routed.lint(growing), "engine");

assert.equal(loads, 0, "a small drawing loaded the engine");

growing.entities.push(...dimensions, ...dimensions);

assert.equal(routed.lint(growing), "engine");

for (const [, value] of [cases[0], cases[2], cases[6]]) {
  routed.inOneRun(undefined, value, [], () => {
    routed.dimensionWarnings(undefined, value, {}, false, () => calls.push("ours"));
    routed.drawingSummaries(undefined, value, () => calls.push("ours"));
  });
}

assert.deepEqual(calls, ["ours", "ours", "ours", "ours", "inOneRun", "ours", "drawingSummaries"]);

const short = points.slice(0, 63);
const edge = points.slice(0, 64);
const ordinary = { ...drawing, entities: [polyline(short, 1), polyline(short, 2)] };

assert.equal(text(ordinary), JSON.stringify(ordinary));

// Distinct lists of the same point tuples retain their ordinary JSON.
const separate = { ...drawing, entities: [polyline(edge, 1), polyline([...edge], 2)] };

assert.equal(text(separate), JSON.stringify(separate));

const one = [polyline(short, 1)];

const aliases = {
  ...drawing,
  entities: one,
  blocks: [{ name: "B", entities: one }],
};

assert.equal(current.drawingBytes(aliases), undefined);

assert.equal(decode(check("plainBytes", aliases)), JSON.stringify(aliases));

assert.equal(decode(check("readBytes", aliases)), JSON.stringify(aliases));

for (const field of ["points", "bulges", "widths", "clip", "heights", "loops", "lines", "dashes"]) {
  const item = { [field]: edge };

  assert.equal(current.drawingBytes({ entities: [item, item] }), undefined, field);
}

for (const field of [
  "attributes",
  "links",
  "frozenLayers",
  "fitPoints",
  "controlPoints",
  "knots",
  "weights",
]) {
  const item = { [field]: [1] };

  assert.equal(current.drawingBytes({ entities: [item, item] }), undefined, field);
}

const row = ["A"];

const shaft = [
  [1, 2],
  [3, 4],
];

const cell = { text: "ABC" };
const values = { A: "1" };
const empty = [];

assert.equal(
  text({ entities: empty, blocks: [{ entities: empty }] }),
  '{"entities":[],"blocks":[{"entities":[]}]}',
);

for (const entities of [
  [{ rows: [row] }, { header: row }],
  [{ rows: empty }, { rows: empty }],
  [{ attributes: values }, { attributes: values }],
  [{ text: row }, { text: row }],
  [{ rows: [[cell]] }, { title: cell }],
  [{ shafts: [shaft] }, { farShafts: [shaft] }],
]) {
  assert.equal(current.drawingBytes({ entities }), undefined);
}

const dict = Object.create(null);

dict["__proto__"] = true;

dict[3] = "three";

dict[1] = null;

dict.omitted = undefined;

reject(dict);

const stats = {};
const read = current.readBytes(dict, true, stats);

assert.equal(decode(read), JSON.stringify(dict));

assert.equal(stats.omitted, 1);

if (baseline) {
  const prior = {};
  assert.deepEqual(read, baseline.readBytes(dict, true, prior));
  assert.deepEqual(stats, prior);
}

assert.equal(text(dict, { dictionaries: true, ...omit }), JSON.stringify(dict));

for (const value of [
  -Infinity,
  NaN,
  Infinity,
  3n,
  Symbol(),
  new Date(),
  new Map(),
  new Set(),
  new Uint8Array(1),
  [undefined],
  { x: undefined },
  "é\ud800",
  "\udfff",
  { "\ud800": 1 },
  Object.create({ layer: "off" }),
  { [Symbol()]: undefined },
  Object.defineProperty({}, "nonenum", { value: 2 }),
  Object.defineProperty([1, 2], "x", { value: 3 }),
  Object.assign([1, 2], { [Symbol()]: true }),
  Object.defineProperty([1, 2], 0, { enumerable: false }),
  Object.assign(Array(1), { x: 2 }),
])
  reject(value);

const cycle = {};

cycle.self = cycle;

reject(cycle);

assert.equal(check("plainBytes", cycle), undefined);

let nested = 0;

for (let i = 0; i < 32; i++) nested = [nested];

assert.ok(check("drawingBytes", nested));

reject([nested]);

let touched = 0;

const getter = () => {
  touched++;
  throw Error("unreachable getter");
};

reject({
  get layer() {
    return getter();
  },
});

reject({ toJSON: getter });

reject(Object.defineProperty([0, 1], "1", { get: getter }));

reject(Object.defineProperty({}, "x", { set: getter, enumerable: true }));

const proxy = new Proxy(
  {},
  { get: getter, ownKeys: getter, getOwnPropertyDescriptor: getter, getPrototypeOf: getter },
);

if (current.isProxy) reject({ proxy });

assert.equal(touched, 0);

const revoke = Proxy.revocable({}, {});

revoke.revoke();

reject(revoke.proxy);

function override(target, key, value, run) {
  const old = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { value, configurable: true });

  try {
    return run();
  } finally {
    if (old) Object.defineProperty(target, key, old);
    else delete target[key];
  }
}
// On hosts missing this builtin even an ASCII string must take the
// fallback. An optimization that defers the check until escaping loses it.

override(String.prototype, "isWellFormed", undefined, () => reject("ASCII"));

for (const key of ["toJSON", "hidden", Symbol()])
  override(Object.prototype, key, getter, () => reject({ x: "a" }));

const expected = current.drawingBytes(raw);

for (const [target, key] of [
  [Array.prototype, "toJSON"],
  [Reflect, "ownKeys"],
  [Reflect, "getOwnPropertyDescriptor"],
  [Object, "getOwnPropertyNames"],
  [Object, "getOwnPropertySymbols"],
  [JSON, "stringify"],
]) {
  const result = override(target, key, getter, () => current.drawingBytes(raw));
  assert.deepEqual(result, expected);
}

assert.equal(touched, 0);

let inner;

const outer = check(
  "drawingBytes",
  { x: 1, gone: undefined },
  {
    ...omit,
    stats: {
      set omitted(n) {
        inner = check("drawingBytes", { n });
      },
    },
  },
);

assert.equal(decode(inner), '{"n":1}');

assert.equal(decode(outer), '{"x":1}');

for (const kind of ["dimensionStyles", "textStyles"]) {
  const style = { name: "Example" };
  const drawing = { [kind]: [style] };
  assert.ok(check("drawingBytes", drawing));

  if (kind === "dimensionStyles") fileOutsideText.add(style);
  else withFace(style, measuredStyle);

  reject(drawing);
  const refs = { A: { drawing: {}, xrefs: { B: drawing } } };
  assert.equal(check("xrefBytes", refs), undefined);
  assert.equal(check("inspectionBytes", { xrefs: refs }), undefined);
}

// Simulate a browser with no Node proxy detection, without changing any
// process globals. In that case the order and number of traps are visible.
const url = new URL("./dwg-snapshot.mjs?browser", import.meta.url).href;

const hook = registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    const detects = context.parentURL === url && specifier === "./proxy.mjs";

    return detects ? { ...found, url: found.url + "?browser" } : found;
  },
  load(specifier, context, next) {
    if (!specifier.endsWith("?browser")) return next(specifier, context);
    const loaded = next(specifier, context);

    return { ...loaded, source: "const globalThis = {};\n" + loaded.source };
  },
});

try {
  const browser = await import(url);
  assert.equal(browser.isProxy, undefined);
  const seen = [];

  const observe = (target) =>
    new Proxy(target, {
      ownKeys(t) {
        seen.push("keys");

        return Reflect.ownKeys(t);
      },
      getOwnPropertyDescriptor(t, key) {
        seen.push(key);
        assert.equal(decode(browser.plainBytes({ inner: 1 })), '{"inner":1}');

        return Reflect.getOwnPropertyDescriptor(t, key);
      },
    });

  assert.equal(decode(browser.drawingBytes(observe({ x: 1, y: [2, 3] }))), '{"x":1,"y":[2,3]}');
  assert.deepEqual(seen, ["keys", "x", "y"]);
  const sym = Symbol();
  assert.equal(browser.drawingBytes(observe({ x: 1, [sym]: 0 })), undefined);
  assert.deepEqual(seen, ["keys", "x", "y", "keys", "x"]);
} finally {
  hook.deregister();
}

// A deterministic mix of records, holes, descriptors, numeric keys,
// non-ASCII strings, overflow, and escapes near output buffer boundaries.
let seed = 1234;

function pick(list) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

  return list[seed % list.length];
}

function sample(depth) {
  const type = pick([0, 1, 2, 3, 4, 5, 6]);

  if (depth === 0 || type < 3)
    return pick([
      0,
      -0,
      1e-8,
      1e23,
      -3,
      Math.PI,
      false,
      true,
      null,
      undefined,
      "",
      "x",
      "漢字",
      '"',
      "\\",
      "hi\n",
      "🚀",
      "end\ud800",
    ]);

  if (type === 3) return [sample(depth - 1), sample(depth - 1)];

  if (type === 4) return Object.freeze({ key: sample(depth - 1), v: sample(depth - 1) });
  const obj = {};

  for (let j = 0; j < 3; j++) {
    const key = pick(["a", "b", "2", "0", "雪", "\\\\", 'quote"', "", Symbol()]);
    Object.defineProperty(obj, key, {
      value: sample(depth - 1),
      enumerable: pick([true, true, true, false]),
      configurable: true,
    });
  }

  return obj;
}

for (let i = 0; i < 1000; i++) {
  const value = sample(4);
  check("drawingBytes", value, { omitUndefined: i % 2 === 0, limit: pick([10, 64, 4096]) });
  check("plainBytes", value);
}

for (const n of [0, 1, 63, 65532, 65533, 65534, 65535, 65536, 131071]) {
  const row = { ["x".repeat(n)]: "ascii" + "z".repeat(n) + "🚀\\" };
  assert.equal(text(row), JSON.stringify(row));
}

console.log("Snapshot checks passed" + (baseline ? " with " + compared + " comparisons" : ""));
