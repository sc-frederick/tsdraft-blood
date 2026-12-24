import assert from "node:assert/strict";
import { checkLintOdd } from "./check-lint-odd.mjs";
import { checkLintWalk } from "./check-lint-walk.mjs";
import { BUILT_IN_STANDARD, createDrawing, lint } from "../src/index.ts";
import { lintAPI } from "./lint.mjs";
import { lintContext } from "./lint-context.mjs";

const empty = {
  format: 0,
  units: "in",
  dxf: "R2018",
  layers: [{ name: "0", color: 7 }],
  entities: [],
};

const ref = (name, attach = false) => ({ name, path: "base.dwg", attach });
const site = { ...empty, xrefs: [ref("Map"), ref("City")] };

const sheet = {
  name: "A",
  paper: "ANSI A",
  viewports: [],
  entities: [],
  links: [
    { at: [0, 0, 2, 1], layout: "other", view: [0, 0, 100, 100] },
    { at: "unknown", layout: "B", view: [1, 1, 1, 1] },
    { at: [0, 0, 1, 1], layout: "a", view: [0, 0, 100, 100] },
  ],
};

const sheets = { ...empty, layouts: [sheet] };

// A synthetic compiled shape with one displacement and an end code.
function compiled(id) {
  return new Uint8Array([
    ...new TextEncoder().encode("Test-86 shapes 1.0\r\n\x1a"),
    id,
    0,
    id,
    0,
    1,
    0,
    id,
    0,
    4,
    0,
    65,
    0,
    0x10,
    0,
  ]);
}

const marks = [
  { after: 0, glyph: 22, file: "PIPE.shx", scale: 1 },
  { after: 1, glyph: 23, file: "MAINS", scale: 1 },
];

const water = { name: "Water", description: "", pattern: [1, -1], marks };

const pipes = {
  ...empty,
  linetypes: [water],
  layers: [{ name: "0", color: 7, linetype: "WATER" }],
};

function standardChecks(check) {
  const standard = BUILT_IN_STANDARD;
  const options = { standard, sheets: [] };
  const d = createDrawing({ units: "ft", standard });
  const south = d.view("south", { scale: "1in-10ft" });
  const east = d.view("east", { scale: "1in-10ft" });
  d.layer("C-BLDG", () => {
    d.line([-30, 0], [30, 0], { view: south, id: "wall" });
    d.rect([-2, -1], 4, 2, { view: south, id: "door" });
    d.arc([25, 0], 6, 90, 270, { view: south, id: "return" });
    d.arc([25, 0], 6, 270, 90, { view: south, id: "outside" });
    d.polyline(
      [
        [-30, 11],
        [30, 11],
      ],
      false,
      { width: 4, view: south, id: "wide" },
    );
    d.donut([0, 0], 60, { inside: 50, view: south, id: "hollow" });
    d.donut([0, 0], 60, { inside: 40, view: south, id: "rim" });
    d.polyline(
      [
        [-30, 11],
        [30, 11],
      ],
      false,
      { widths: [[1, 4]], bulges: [-0.25], view: south, id: "taper" },
    );
  });
  d.layout("A-1", (sheet) =>
    d.layer("G-ANNO-NPLT", () => {
      sheet.viewport([1, 1], 4, 2, { view: east, center: [0, 0] });
      sheet.viewport([1, 6], 4, 2, { view: south, center: [100, 0] });
    }),
  );
  const walls = JSON.parse(JSON.stringify(d.build()));
  check("standard viewport band and rim", walls, options);
  walls.layouts[0].viewports[0].frozenLayers = ["c-bldg"];
  check("standard frozen walls", walls, options);
  const long = "A".repeat(10000);

  for (const [label, value, prefix, layer] of [
    ["text", long, "", "C-PROP"],
    ["names", "A", long, "L-" + long],
    ["line", "", "", "C-PROP"],
  ]) {
    const leaf = value
      ? { kind: "text", layer: "0", at: [0, 0], height: 1, value, rotation: 0, style: "NOTE" }
      : { kind: "line", layer: "0", from: [0, 0], to: [1, 1] };

    const blocks = [{ name: prefix + "B0", base: [0, 0], entities: [leaf] }];

    for (let i = 1; i < 25; i++) {
      const insert = { kind: "insert", layer, block: blocks.at(-1).name, at: [0, 0] };
      blocks.push({
        name: prefix + "B" + i,
        base: [0, 0],
        entities: [insert, { ...insert, at: [1, 0] }],
      });
    }

    const top = { kind: "insert", layer: "C-PROP", block: blocks.at(-1).name, at: [0, 0] };
    const drawing = { ...empty, blocks, entities: [top], layouts: [] };
    check("standard repeated " + label, drawing, options);

    if (label === "line")
      check(
        "standard paper line tree",
        { ...drawing, entities: [], layouts: [{ ...sheet, links: [], entities: [top] }] },
        options,
      );
  }
}

export function lintContextCases(check) {
  standardChecks(check);
  check("external targets", sheets, { sheets: ["OTHER", "a"] });
  check("target spelling", sheets, { sheets: ["B", "OTHER", "Other"] });
  check("extra sheet names", sheets, { sheets: ["X".repeat(256), "", null, 1] });
  check("target override", sheets, { sheets: ["OTHER"], version: "R12" });
  const external = { ...empty, xrefs: [ref("Front"), ref("Back", true)] };
  const nested = { drawing: external, xrefs: { FRONT: empty, back: 23 } };
  check("given xrefs", site, { xrefs: { map: empty, city: { drawing: empty, xrefs: {} } } });
  check("unknown xrefs", site, { xrefs: { other: 23 } });
  check("nested xrefs", site, { xrefs: { map: nested, city: {} } });
  check("nested invalid files", site, {
    xrefs: { map: { drawing: empty, images: 1 }, city: { drawing: empty, underlays: null } },
  });
  check(
    "numeric keys",
    { ...empty, xrefs: [ref("100"), ref("1"), ref("2")] },
    { xrefs: { 100: null, 2: 12, 1: false } },
  );
  check("duplicate spelling", site, { xrefs: { map: null, City: 17, MAP: nested } });
  check("malformed xref list", site, { xrefs: [] });
  check("null xrefs", site, { xrefs: null });
  check("malformed nested list", site, { xrefs: { Map: { drawing: empty, xrefs: 1 } } });
  check("nested array", site, {
    xrefs: { Map: { drawing: { ...empty, xrefs: [ref("0")] }, xrefs: [23] } },
  });
  check("partial drawing", site, { xrefs: { Map: { layers: [], entities: [], units: "xx" } } });
  check("xref version", site, { version: "R12", xrefs: { Map: 17 } });
  check("xref relevance", site, {
    xrefs: {
      Map: { drawing: { ...empty, xrefs: [null, ref("A"), ref("a", true)] }, xrefs: { a: empty } },
    },
  });
  let chain = empty;

  for (let i = 0; i < 17; i++)
    chain = { drawing: { ...empty, xrefs: [ref("Next", true)] }, xrefs: { NEXT: chain } };
  check("depth cap", site, { xrefs: { Map: chain } });
  const names = Array.from({ length: 80 }, (_, i) => "X" + i);

  const many = {
    drawing: { ...empty, xrefs: names.map((name, i) => ref(name, i % 2 === 0)) },
    xrefs: Object.fromEntries(names.map((name) => [name, null])),
  };

  check("problem cap", site, { xrefs: { Map: many, City: 42 } });
  check("lookup cap", site, {
    xrefs: {
      Map: {
        ...many,
        xrefs: Object.fromEntries(Array.from({ length: 4097 }, (_, i) => ["X" + i, 1])),
      },
      City: 12,
    },
  });
  const pipe = compiled(22);
  const mains = compiled(23);
  check("unused shapes", { ...empty, linetypes: [water] }, { shx: { pipe } });
  check("missing file", pipes, { shx: {} });
  check("missing second file", pipes, { shx: { pipe } });
  check("missing glyph", pipes, { shx: { PIPE: mains } });
  check("empty file", pipes, { shx: { PIPE: new Uint8Array() } });
  check("truncated file", pipes, { shx: { pipe, mains: mains.subarray(0, 12) } });
  check("both glyphs", pipes, { shx: { pipe, "mains.SHX": mains } });
  check("same bytes", pipes, { shx: { pipe, MAINS: pipe } });
  check("duplicate file", pipes, { shx: { pipe, "Pipe.SHX": mains } });
  check("duplicates without marks", empty, { shx: { pipe, "Pipe.shx": pipe } });
  check("duplicate files in R12", pipes, { version: "R12", shx: { pipe, "Pipe.shx": pipe } });
  check(
    "invalid mark",
    { ...pipes, linetypes: [{ ...water, marks: [marks[0], { ...marks[1], glyph: 0 }] }] },
    { shx: { pipe } },
  );
  check(
    "marks on an entity",
    {
      ...empty,
      linetypes: [water],
      entities: [{ kind: "line", layer: "0", linetype: "Water", from: [0, 0], to: [5, 2] }],
    },
    { shx: { pipe } },
  );
  check(
    "standard order",
    { ...pipes, xrefs: site.xrefs, layouts: [sheet] },
    {
      standard: BUILT_IN_STANDARD,
      discipline: "mechanical",
      xrefs: { map: nested, city: null },
      sheets: ["B"],
      shx: { pipe },
    },
  );
  check(
    "standard and version",
    { ...pipes, dxf: "R12", layouts: [sheet], xrefs: site.xrefs },
    {
      version: "R2018",
      standard: BUILT_IN_STANDARD,
      xrefs: { map: nested },
      sheets: ["OTHER"],
      shx: { pipe },
    },
  );
}

export function checkLintContext(call) {
  checkLintWalk(call);
  checkLintOdd(call);
  let completed = 0;

  const api = lintAPI((name, ...args) => {
    assert.equal(name, "tsdraft_output");
    const output = call(name, ...args);

    if (output?.length && output.length !== 4) completed++;

    return output;
  });

  lintContextCases((label, drawing, options) => {
    const before = completed;
    const expected = lint(drawing, options);
    assert.deepEqual(api.lint(drawing, options), expected, label);
    assert.deepEqual(api.lintJSON(JSON.stringify(drawing), options), expected, label + " JSON");
    assert.equal(completed, before + 2, label + " should run in Blood");
  });
  let reads = 0;

  const accessor = Object.defineProperty({}, "shx", {
    enumerable: true,
    get() {
      reads++;

      return {};
    },
  });

  assert.equal(lintContext(accessor), undefined);
  assert.equal(lintContext({ shx: accessor }), undefined);
  assert.equal(lintContext({ xrefs: accessor }), undefined);

  const proxy = new Proxy(
    {},
    {
      ownKeys() {
        reads++;

        return [];
      },
    },
  );

  assert.equal(lintContext({ sheets: proxy }), undefined);

  const tampered = Object.setPrototypeOf(
    new Uint8Array(1),
    new Proxy(
      {},
      {
        getPrototypeOf() {
          reads++;

          return null;
        },
      },
    ),
  );

  assert.equal(lintContext({ shx: { pipe: tampered } }), undefined);
  assert.equal(reads, 0, "unsafe options stay untouched");
  const options = { xrefs: { Map: site } };
  const before = completed;
  assert.deepEqual(api.lint(site, options), lint(site, options));
  const inner = { ...empty, xrefs: [ref("inner", true)] };
  const nested = { xrefs: { Map: { drawing: inner, xrefs: { inner } } } };
  assert.deepEqual(api.lint(site, nested), lint(site, nested));
  assert.deepEqual(
    api.lintJSON(JSON.stringify(site), options),
    lint(JSON.parse(JSON.stringify(site)), options),
  );
  assert.equal(completed, before + 3, "preserve live xref identity separately from lintJSON");
}
