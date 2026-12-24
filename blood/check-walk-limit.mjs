// toSVG refuses a picture that walks more than 2,000,000 blocks and entities it doesn't draw. Blood
// has to stop there too, or the installed library draws what the published one refuses. For each
// kind of drawing, find the most filler toSVG takes. Blood must draw that and decline one step more.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDrawing, readDXF, toDXF, toSVG } from "../src/index.ts";
import { readPictureWithin } from "../src/read/picture.ts";
import { svgWithin } from "../src/svg.ts";
import { outputBytes } from "./export-model.mjs";
import { nativeEngine } from "./native.mjs";
import { wasmEngine } from "./wasm.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const limit = 2_000_000;
const walks = /The picture walks more than toSVG does for one/;
const line = (layer = "0", x = 0) => ({ kind: "line", layer, from: [x, 0], to: [x + 1, 1] });

const insert = (block, x = 0, more = {}) => ({
  kind: "insert",
  block,
  at: [x, 0],
  layer: "0",
  ...more,
});

const block = (name, entities, more = {}) => ({ name, base: [0, 0], entities, ...more });
const hidden = (n) => Array(n).fill(line("Hidden"));

const plain = {
  ...createDrawing({ units: "in" }).build(),
  layers: [
    { name: "0", color: 7 },
    { name: "Hidden", color: 1, off: true },
    { name: "Frozen", color: 2, frozen: true },
    { name: "Notes", color: 3 },
  ],
};

const view = (x = 0, more = {}) => ({
  corner: [1, 1],
  width: 5,
  height: 4,
  ratio: 1,
  center: [x, 0],
  layer: "0",
  ...more,
});

const sheet = (viewports, entities = []) => ({
  name: "Letter",
  paper: "ANSI A",
  entities,
  viewports,
});

// Two inserts that take n steps: each block holds a line that shows and up to 1000 that don't.
function filled(drawing, n, layout) {
  const each = 1002;
  const many = Math.floor((n - 2) / each);

  const blocks = [
    ...(drawing.blocks ?? []),
    block("Fill", [line(), ...hidden(each - 2)]),
    block("Many", Array(many).fill(insert("Fill"))),
    block("Rest", [line(), ...hidden(n - 2 - many * each)]),
  ];

  const more = [insert("Many"), insert("Rest")];

  if (layout === undefined) return { ...drawing, blocks, entities: [...drawing.entities, ...more] };

  const layouts = drawing.layouts.map((l) =>
    l.name === layout ? { ...l, entities: [...l.entities, ...more] } : l,
  );

  return { ...drawing, blocks, layouts };
}

const circle = Array.from({ length: 400 }, (_, i) => [
  Math.round(1e4 * Math.cos((i * Math.PI) / 200)) / 100,
  Math.round(1e4 * Math.sin((i * Math.PI) / 200)) / 100,
]);

const hatch = (more, layer = "0") => ({
  kind: "hatch",
  layer,
  loops: [{ points: circle }],
  ...more,
});

const lines = {
  name: "LINES",
  description: "",
  lines: [
    { angle: 45, base: [0, 0], offset: [0, 0.125], dashes: [0.5, -0.25, 0, -0.25] },
    { angle: 135, base: [0, 0], offset: [0, 0.25] },
  ],
};

const named = { pattern: { name: "LINES", scale: 8, angle: 10 } };
const user = { pattern: { spacing: 2, angle: 30, crossed: true } };

const arcs = {
  loops: [
    { points: circle.slice(0, 200), bulges: Array(200).fill(0.1) },
    {
      points: [
        [-20, -20],
        [20, -20],
        [20, 20],
        [-20, 20],
      ],
    },
  ],
};

const hatches = [hatch(named), hatch(user), hatch({}), hatch({ ...arcs, ...named })];

const tagged = {
  attributes: ["Notes", "Hidden", "0"].map((layer, i) => ({
    kind: "text",
    tag: "T" + i,
    prompt: "",
    layer,
    at: [0, i],
    height: 0.2,
    rotation: 0,
    value: "A",
  })),
};

const nested = {
  ...plain,
  blocks: [
    block("A", [line(), line("Hidden"), line("Frozen"), line("Notes")], tagged),
    block("B", [insert("A"), insert("A", 2), insert("A", 4, { layer: "Frozen" }), ...hidden(3)]),
    block("C", [insert("B"), insert("B", 9), insert("A", 0, { layer: "Hidden" }), line("Notes")]),
  ],
  entities: [insert("C"), insert("C", 5, { layer: "Hidden" }), insert("A", 3, { layer: "Frozen" })],
};

nested.entities.push(insert("A", 8, { attributes: { T0: "ONE" } }));

const deep = { ...plain, blocks: [block("D0", [line(), line("Hidden")])], entities: [] };

for (let i = 1; i <= 10; i++)
  deep.blocks.push(block("D" + i, [insert("D" + (i - 1)), insert("D" + (i - 1), 2 ** i)]));

deep.entities.push(insert("D10"));

// Only a few of these show in a view. One past the first 64 pays for the look.
const wide = {
  ...plain,
  blocks: [
    ...nested.blocks,
    block(
      "Row",
      Array.from({ length: 50 }, (_, i) => insert("C", i * 20)),
    ),
  ],
  entities: [insert("Row"), ...Array.from({ length: 700 }, (_, i) => line("Notes", i * 3))],
};

const text = { textHeight: 0.1 };
const symbols = createDrawing({ units: "in" });

symbols.block("SYM", {}, () => symbols.circle([0, 0], 0.1));

symbols.tableStyle({ name: "Grid", ...text });

symbols.leaderStyle({ name: "Tag", ...text, arrowSize: 0.1, landing: 0.1, gap: 0.05 });

symbols.table({
  style: "Grid",
  at: [0, 0],
  title: "SCHEDULE",
  header: ["MARK", "NOTE"],
  columns: [1, 3],
  rows: [
    [{ block: "SYM" }, "A note of more than thirty-two letters in a cell"],
    ["B", { text: "Another" }],
    [{ block: "SYM" }, ""],
  ],
});

symbols.leader({ block: "SYM" }, { style: "Tag", at: [2, 2], to: [0, 1] });

const table = { ...symbols.build() };

table.layers = plain.layers;

const attach = { ...plain, xrefs: [{ name: "BASE", path: "base.dwg" }] };

attach.entities = [insert("BASE"), insert("BASE", 9)];

const inBlock = (entities) => ({
  ...plain,
  patterns: [lines],
  blocks: [block("H", entities)],
  entities: [insert("H"), insert("H", 5, { scale: [2, 2] })],
});

const drawings = [
  ["hatches", { ...plain, patterns: [lines], entities: hatches }],
  ["hatches in blocks", inBlock([...hatches, hatch(named, "Hidden")])],
  ["nested blocks", nested],
  ["deep blocks", deep],
  ["view", wide, { view: [0, -5, 30, 5] }],
  ["viewports", { ...wide, layouts: [sheet([view(), view(40)])] }, { layout: "Letter" }],
  [
    "frozen in a viewport",
    { ...wide, layouts: [sheet([view(0, { frozenLayers: ["Notes"] })])] },
    { layout: "Letter" },
  ],
  [
    "many viewports",
    { ...wide, layouts: [sheet(Array.from({ length: 70 }, (_, i) => view(i)))] },
    { layout: "Letter" },
  ],
  ["xref", attach, {}, { BASE: nested }],
  // Blood may stop a step or two early for each of these, and leave the picture to toSVG.
  ["table and leader", table, {}, undefined, 2],
  [
    "table through a view",
    { ...table, layouts: [sheet([view()])] },
    { layout: "Letter" },
    undefined,
    2,
  ],
  ["table in an xref", attach, {}, { BASE: table }, 4],
];

// The largest n that draw takes under the limit. What the drawing itself takes doesn't depend on
// the limit, so it is found under a small one, and then toSVG is held to it at the real one.
function most(draw) {
  const small = 200_000;
  let [low, high] = [2, small];

  while (low < high) {
    const n = Math.ceil((low + high) / 2);

    try {
      draw(n, small);
      low = n;
    } catch (error) {
      assert.match(error.message, walks);
      high = n - 1;
    }
  }

  const n = low + limit - small;
  draw(n, limit);
  assert.throws(() => draw(n + 1, limit), walks);

  return n;
}

const cases = drawings.map(([name, drawing, options = {}, xrefs, early = 0]) => {
  const at = (n) => filled(drawing, n, options.layout);
  const n = most((size, limit) => svgWithin(at(size), { ...options, xrefs }, limit));
  assert.ok(n < limit, name + " takes no step");

  return { name, at, options, xrefs, n, early };
});

const read = (drawing) => readDXF(toDXF(drawing), { geometry: true });
const arrays = await read({ ...nested, layouts: [sheet([view()])] });

// The array of an insert, as a file's MINSERT holds it.
arrays.model.entities[0].array = { columns: 30, rows: 20, columnSpacing: 1, rowSpacing: 1 };

// A file may hold a linetype of any number of lengths.
const long = {
  ...arrays,
  linetypes: [
    ...arrays.linetypes,
    {
      name: "LONG",
      description: "",
      complex: false,
      pattern: circle.slice(0, 70).map((_, i) => (i % 2 ? -1 : 1)),
    },
  ],
};

long.model = {
  ...arrays.model,
  entities: [{ ...line(), handle: "FFF0", to: [900, 0], linetype: "LONG" }],
};

const files = [
  ["read model", arrays],
  ["read sheet", arrays, "Letter"],
  ["read long linetype", long],
];

const reads = files.map(([name, file, layout]) => {
  const space = layout === undefined ? file.model : file.layouts[0];
  const [first] = arrays.model.entities;
  const own = arrays.blocks.find((b) => b.name === "A");
  const off = own.entities.find((e) => e.layer === "Hidden");
  const on = own.entities.find((e) => e.layer === "0");
  const { array: _, ...single } = first;

  const made = (name, entities) => ({
    ...own,
    attributeDefinitions: [],
    drawOrder: [],
    name,
    entities,
  });

  const place = (name) => ({ ...single, block: name, layer: "0" });

  const at = (n) => {
    const many = Math.floor((n - 2) / 1002);
    const rest = [on, ...Array(n - 2 - many * 1002).fill(off)];

    const blocks = [
      ...arrays.blocks,
      made("Fill", [on, ...Array(1000).fill(off)]),
      made("Many", Array(many).fill(place("Fill"))),
      made("Rest", rest),
    ];

    const more = { ...space, entities: [...space.entities, place("Many"), place("Rest")] };

    return layout === undefined
      ? { ...file, blocks, model: more }
      : { ...file, blocks, layouts: [more] };
  };

  const options = { ...(layout && { layout }) };
  const n = most((size, limit) => readPictureWithin(at(size), options, limit));

  return { name, at, options, n, early: 0, read: true };
});

function check(driver, call) {
  const draw = (json, format, options = {}, xrefs) => {
    const settings = { format, ...options };
    const refs = xrefs && JSON.stringify(xrefs);
    const flags = encoder.encode(JSON.stringify(settings));

    return outputBytes(call, JSON.stringify(json), refs, settings, undefined, flags);
  };

  for (const { name, at, options, xrefs, n, early, read } of [...cases, ...reads]) {
    const format = read ? "svg-read" : "svg";
    const fits = at(n - early);
    const drawn = draw(fits, format, options, xrefs);
    assert.ok(drawn, driver + " declined " + name + " under the limit");
    assert.equal(decoder.decode(drawn), toSVG(fits, { ...options, xrefs }), name);
    assert.ok(
      !draw(at(n + 1), format, options, xrefs),
      driver + " drew " + name + " past the limit",
    );
  }

  // Each picture of a set has the whole limit, and one past it leaves the set to TypeScript.
  const both = { ...filled(nested, 1_500_000), layouts: [sheet([], [insert("Many")])] };
  assert.ok(draw(both, "pictures"), driver + " counted a set as one picture");
  assert.ok(draw(both, "pdf"), driver + " counted the pages of a PDF as one");
  const over = [insert("Many"), insert("Many", 1)];

  for (const format of ["pictures", "pdf"])
    assert.ok(!draw({ ...both, layouts: [sheet([], over)] }, format), driver + " drew " + format);

  // Model space past the limit doesn't stop a sheet that looks elsewhere.
  const away = { ...filled(nested, 2_500_000), layouts: [sheet([view(5000)], [line()])] };
  const far = draw(away, "svg", { layout: "Letter" });
  assert.ok(far, driver + " declined a sheet for what it doesn't show");
  assert.equal(decoder.decode(far), toSVG(away, { layout: "Letter" }));
  assert.throws(() => toSVG(away), walks);
  assert.ok(!draw(away, "svg"), driver + " drew the model");
}

check(
  "native",
  nativeEngine((call) => call),
);

const wasm = readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url));

check("wasm", await wasmEngine(wasm, (call) => call));

console.log("Blood and toSVG stop at the same step in", cases.length + reads.length, "drawings.");
