// Ask the raw export first. Calling just lintAPI would let the reference
// supply a matching diagnostic when the native decoder declined the input.
import assert from "node:assert/strict";
import { fromJSON, lint } from "../src/index.ts";
import { lintAPI } from "./lint.mjs";
import { requestBytes } from "./response.mjs";

const zero = { name: "0", color: 7 };
const base = { format: 0, units: "in", dxf: "R2018", layers: [zero], entities: [] };

const image = {
  kind: "image",
  layer: "0",
  at: [0, 0],
  path: "mark.png",
  pixels: [2, 2],
  width: 1,
  height: 1,
};

const underlay = {
  kind: "underlay",
  layer: "0",
  at: [0, 0],
  path: "base.pdf",
  pageSize: [8, 11],
};

const line = { kind: "line", from: [0, 0], to: [4, 5], layer: "0" };

export function* malformed() {
  yield* [null, false, 42, [], "Not a Drawing", {}];
  yield { ...base, units: 42, dxf: [], unreachable: "?" };
  yield { ...base, format: 1, layers: null, entities: {} };
  yield { ...base, format: "0", imageFrame: "yes", wipeoutFrame: 1 };
  yield { ...base, layers: [zero, { name: "INK", off: 1, locked: "no" }, null] };
  yield {
    ...base,
    linetypes: [
      {
        name: "FENCE",
        pattern: [1, -1],
        description: "",
        marks: [{ after: 0, file: "fence.shx", glyph: 25, scale: 1, extra: true }],
      },
    ],
  };
  const family = { angle: 45, base: [0, 0], offset: [0, 1] };

  yield {
    ...base,
    patterns: [
      null,
      { name: false, lines: {} },
      { name: "FENCE", description: [], lines: [null] },
      { name: "fence", lines: [{ ...family, offset: [3, "1"], dash: [] }] },
      { name: "STONE", line: [], lines: [family, { ...family, dashes: [0, false] }] },
      { name: "TILES", lines: [{ ...family, offset: [1, 0], dashes: false }] },
    ],
  };
  yield { ...base, dxf: "R12", patterns: [null, { name: "bad", lines: {} }] };
  yield { ...base, blocks: [{ name: "ROOM", base: 1e103, entities: [line] }] };

  const view = { layer: "0", center: [0, 0], corner: [0, 0], width: 3, height: 3, ratio: 2 };
  const sheet = { name: "S", paper: "ANSI A", entities: [], viewports: [view] };

  yield {
    ...base,
    layouts: [sheet],
    entities: [
      { kind: "arc", id: 2, center: [15, 10], radius: 3, startAngle: 0, endAngle: 90, layer: "0" },
      {
        kind: "polyline",
        points: [
          [10, 10],
          [14, 10],
        ],
        closed: false,
        width: 1,
        layer: "0",
      },
    ],
  };
  yield {
    ...base,
    layouts: [sheet],
    entities: [{ kind: "text", layer: "0", at: [0, 0], value: "ROOM", height: 1, view: [] }],
  };

  const paragraph = { kind: "paragraph", layer: "0", at: [0, 0], value: "A", height: 1, width: 8 };

  for (const columns of [false, { count: "2", gutter: null }, { heights: {}, extra: [] }]) {
    yield { ...base, entities: [{ ...paragraph, columns }] };
  }

  yield { ...base, xrefs: [false, { name: "SKETCH", path: 5, units: "mm" }] };
  yield {
    ...base,
    blocks: [{ name: "SECTION", attributes: [null, { tag: "TAG", value: false }], entities: [] }],
  };
  yield {
    ...base,
    blocks: [{ name: "A", entities: [] }],
    entities: [{ kind: "insert", layer: "0", block: "A", at: [0, 0], attributes: [] }],
  };
  yield {
    ...base,
    layouts: [{ name: "A", paper: "ANSI A", viewports: [null], entities: [false] }],
  };
  yield {
    ...base,
    entities: [
      { ...line, linetypeScale: "2" },
      { ...line, from: null },
      { ...line, to: [0, 0] },
    ],
  };
  yield { ...base, entities: [null, 3, "circle", [], {}, { kind: 22 }, { kind: "plank" }, line] };
  yield { ...base, entities: [{ kind: "line", layr: "0", from: ["4", 0], start: 1 }] };
  yield {
    ...base,
    entities: [{ ...line, id: 5, layer: "absent", colour: 7, color: [false, 0, 0] }],
  };
  yield { ...base, entities: [{ ...line, to: [0, 0], lineweight: false, transparency: null }] };
  yield {
    ...base,
    xrefs: [{ name: "BASE", path: "base.dwg" }],
    entities: [{ kind: "insert", layer: "0", block: "BASE", at: null }],
  };
  yield {
    ...base,
    blocks: [
      { name: "MARK", entities: [{ ...image, layer: "A", widht: 1, transparent: 0 }, line] },
    ],
  };

  const invalid = [
    ["path", false],
    ["path", undefined],
    ["at", ["x", 1]],
    ["layer", null],
    ["rotation", "45"],
    ["clip", {}],
    [
      "clip",
      [
        [2, 1],
        [0, null],
      ],
    ],
    [
      "clip",
      [
        [1, 2],
        [1, 2],
        [4, 5, 6],
      ],
    ],
    ["invertClip", "yes"],
  ];

  const specific = [
    [
      image,
      [
        ["pixels", [2, 2, 2]],
        ["pixels", null],
        ["width", undefined],
        ["height", "1"],
        ["transparent", 1],
      ],
    ],
    [
      underlay,
      [
        ["pageSize", [2, 2, 2]],
        ["pageSize", []],
        ["scale", false],
        ["fade", "50"],
        ["contrast", "30"],
        ["page", 1],
        ["on", 0],
        ["monochrome", null],
      ],
    ],
  ];

  for (const [sample, fields] of specific) {
    for (const [field, value] of [...invalid, ...fields]) {
      const broken = { ...sample, [field]: value };
      yield { ...base, entities: [broken] };
      yield {
        ...base,
        layouts: [
          { name: "A", paper: "ANSI A", entities: [], viewports: [] },
          { name: "B", paper: "ANSI B", entities: [line, broken], viewports: [] },
        ],
      };
    }
  }
}

function read(fn, input) {
  try {
    return fn(input);
  } catch (error) {
    return { name: error.name, message: error.message, diagnostics: error.diagnostics };
  }
}

export function checkLintInput(call) {
  const api = lintAPI(call);
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let count = 0;

  function compare(text) {
    const bytes = encoder.encode(text);
    const expected = lint(JSON.parse(text));
    assert.ok(expected.length, text);
    const data = requestBytes(call, "tsdraft_lint_input", bytes, 4, 32 * 1024 * 1024);
    assert.ok(data, "declined " + text);
    assert.deepStrictEqual(JSON.parse(decoder.decode(data)), expected, text);
    assert.deepStrictEqual(api.lintJSON(text), expected, text);
    assert.deepStrictEqual(api.lint(JSON.parse(text)), expected, text);
    assert.deepStrictEqual(read(api.fromJSON, text), read(fromJSON, text), text);
    count++;
  }

  for (const sample of malformed()) compare(JSON.stringify(sample));

  // JSON.parse accepts overflowing exponents as numbers. A live rule
  // can diagnose those even though the strict decoder must refuse them.
  for (const bad of [
    { ...image, width: "overflow", rotation: "overflow" },
    { ...image, pixels: [1, "overflow"] },
    {
      ...image,
      clip: [
        [1, 1],
        ["overflow", 2],
      ],
    },
    { ...underlay, pageSize: ["overflow", 2] },
    { ...underlay, at: [1, "overflow"] },
  ]) {
    compare(JSON.stringify({ ...base, entities: [bad] }).replaceAll('"overflow"', "-1e999"));
  }

  console.log("Matched " + count + " malformed drawings through lint and strict decoding.");
}
