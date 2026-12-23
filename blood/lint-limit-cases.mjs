// Drawings near the limits of the checks: the work they may repeat for
// what many places share, and the largest sizes a style may come to.
// Each holds whether the reference stops with a check-capped warning.
const base = {
  format: 0,
  units: "ft",
  dxf: "R2018",
  layers: [{ name: "0", color: 7 }],
  entities: [],
};

const line = { kind: "line", layer: "0", from: [0, 0], to: [1, 1] };

const insert = (block, x = 0, more = {}) => ({
  kind: "insert",
  block,
  layer: "0",
  at: [x, 0],
  ...more,
});

const repeat = (count, make) => Array.from({ length: count }, (_, i) => make(i));

const tag = (name, more = {}) => ({
  tag: name,
  layer: "0",
  at: [0, 0],
  height: 1,
  rotation: 0,
  prompt: "",
  value: "",
  ...more,
});

const tagged = (name, count, more) => ({
  name,
  entities: [line],
  attributes: repeat(count, (i) => tag("T" + i, more)),
});

const dimensions = {
  arrowSize: 1,
  arrowhead: "architectural-tick",
  extensionBeyond: 1,
  extensionOffset: 0.5,
  name: "D",
  precision: 2,
  textGap: 0.5,
  textHeight: 1,
};

const view = {
  layer: "0",
  corner: [1, 1],
  width: 10,
  height: 10,
  center: [5, 5],
  ratio: 48,
};

function points(count, more) {
  return {
    ...base,
    blocks: [tagged("P", 10)],
    entities: repeat(count, (i) => insert("P", i, more(i))),
  };
}

function pattern(dash) {
  const lines = [{ angle: 0, base: [0, 0], offset: [0, 1], dashes: [dash, -1] }];

  const outline = [
    [0, 0],
    [1, 0],
    [1, 1],
  ];

  const hatch = {
    kind: "hatch",
    layer: "0",
    loops: [{ points: outline }],
    pattern: { name: "WIDE" },
  };

  return { ...base, patterns: [{ name: "WIDE", lines }], entities: [hatch] };
}

export function lintLimitCases() {
  const values = (i) => ({ id: "p" + i, attributes: { T3: "N " + i, T7: "" } });
  const nested = { name: "N", entities: repeat(400, (i) => insert("P", i)) };
  const sheet = (name, entities) => ({ name, paper: "ARCH D", viewports: [view], entities });
  const long = (mark) => mark + "A".repeat(20000);

  // Every block of the ring inserts the next one many times over.
  const ring = repeat(60, (i) => ({
    name: "R" + i,
    entities: repeat(300, (x) => insert("R" + ((i + 1) % 60), x)),
  }));

  const table = {
    kind: "table",
    layer: "0",
    style: "S",
    at: [0, 0],
    columns: [4],
    rows: [[{ block: "ROAD" }]],
  };

  const road = { name: "ROAD", entities: [{ ...line, to: [1e8, 0] }] };

  return {
    "ten thousand tagged points": [points(10000, () => ({})), false],
    "ten thousand named points with values": [points(10000, values), false],
    "attributes that run out partway": [
      { ...base, blocks: [tagged("P", 2000)], entities: repeat(400, (i) => insert("P", i)) },
      true,
    ],
    "attributes of nested blocks": [
      { ...base, blocks: [tagged("P", 2000), nested], entities: [insert("N")] },
      true,
    ],
    "attributes shared by the model and its sheets": [
      {
        ...base,
        blocks: [tagged("P", 2000)],
        entities: repeat(150, (i) => insert("P", i)),
        layouts: ["A", "B"].map((name) =>
          sheet(
            name,
            repeat(150, (i) => insert("P", i)),
          ),
        ),
      },
      true,
    ],
    "handles of many named tags": [
      {
        ...base,
        blocks: [tagged("P", 1000)],
        entities: repeat(300, (i) => insert("P", i, { id: "p" + i })),
      },
      true,
    ],
    "long tags and values of many inserts": [
      {
        ...base,
        blocks: [
          {
            name: "P",
            entities: [line],
            attributes: [tag(long("A"), { value: long("v") }), tag("B")],
          },
        ],
        entities: repeat(1000, (i) => insert("P", i)),
      },
      true,
    ],
    "long paragraphs of many inserts": [
      {
        ...base,
        blocks: [tagged("P", 4, { kind: "paragraph", value: long("p") })],
        entities: repeat(300, (i) => insert("P", i)),
      },
      true,
    ],
    "a cycle of many inserts": [{ ...base, blocks: ring, entities: [insert("R0")] }, true],
    "a table symbol scaled to nothing": [
      { ...base, blocks: [road], tableStyles: [{ name: "S", textHeight: 1 }], entities: [table] },
      false,
    ],
    "a style scaled to nothing": [
      { ...base, dimensionStyles: [{ ...dimensions, scale: 0.0001, textHeight: 0.001 }] },
      false,
    ],
    "a style scaled past all sizes": [
      { ...base, dimensionStyles: [{ ...dimensions, scale: 1e99, textHeight: 1e99 }] },
      false,
    ],
    "the longest dash of a pattern": [pattern(9.99999999999999e99), false],
    "a dash past the longest": [pattern(9.999999999999998e99), false],
  };
}
