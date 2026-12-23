// Drawings past the limits the DWG writer has for walking inserts one by one, and paragraphs of
// any size a DWG can hold. Each is quick to write, since the inserts past a limit count as boxes.
const base = (fields) => ({
  format: 0,
  dxf: "R2018",
  units: "in",
  layers: [{ name: "0", color: 7 }],
  entities: [],
  ...fields,
});

const insert = (block, at, fields) => ({ kind: "insert", layer: "0", block, at, ...fields });
const line = (from, to) => ({ kind: "line", layer: "0", from, to });

// Each block holds the one before it twice, so a walk of the last enters 2 ** levels - 1 blocks.
function doubled(levels, first) {
  const blocks = [first];

  for (let i = 1; i < levels; i++) {
    const name = `B${i - 1}`;
    blocks.push({
      name: `B${i}`,
      entities: [
        insert(name, [1, -0.3], { rotation: 33.3, scale: [0.7, 0.9] }),
        insert(name, [-2, i / 7], { scale: [-0.9, 0.8] }),
      ],
    });
  }

  return blocks;
}

const tag = (fields) => ({
  tag: "T",
  prompt: "Tag",
  value: "VALUE",
  layer: "0",
  at: [2, 1],
  height: 0.4,
  rotation: 45,
  ...fields,
});

const outline = [
  line([0, 0], [3, 1]),
  { kind: "circle", layer: "0", center: [9, 1], radius: 2 },
  { kind: "text", layer: "0", at: [2, 5], rotation: 20, height: 0.5, value: "Ab g" },
];

function walked() {
  const blocks = doubled(27, { name: "B0", base: [0.5, 1], entities: outline });
  blocks[12].entities.push(line([-80, 3], [5, 60]));
  const first = insert("B26", [10, 20], { rotation: 12.5, scale: [2, -1.5] });

  return base({
    blocks,
    entities: [first, insert("B4", [300, 5]), insert("B25", [-7, 0])],
    layouts: [{ name: "One", paper: "ANSI B", entities: [first], viewports: [] }],
  });
}

// Many entities in few blocks: past the limit of the extents, and not that of the opening view.
function drawn() {
  const lines = Array.from({ length: 40 }, (_, i) => line([i, 0], [i / 3, 5 - i]));
  const blocks = doubled(16, { name: "B0", entities: lines, attributes: [tag()] });
  blocks[5].attributes = [tag({ at: [30, 4], value: "" })];
  blocks[15].attributes = [tag({ at: [-90, 4] })];

  return base({
    blocks,
    entities: [
      insert("B15", [1, 2], { rotation: 70, attributes: { T: "SET" } }),
      insert("B3", [0, 9]),
    ],
  });
}

function paragraphs() {
  const note = { kind: "paragraph", layer: "0", at: [1, 1], value: "ONE \\H2x;two\\PTHREE" };

  return base({
    blocks: [{ name: "B", entities: [], attributes: [tag({ kind: "paragraph", height: 9e99 })] }],
    entities: [
      { ...note, rotation: 0, height: 1, width: 1e16 },
      { ...note, rotation: 30, height: 2e40, width: 9e40, align: "center", valign: "middle" },
      insert("B", [0, 0]),
    ],
  });
}

export function limitCases() {
  const tagged = { name: "B0", entities: outline, attributes: [tag()] };

  return {
    "inserts past the walks": walked(),
    "inserts past the extents alone": drawn(),
    "attributes past the walks of the checks": base({
      blocks: doubled(27, tagged),
      entities: [insert("B26", [0, 0])],
    }),
    "paragraphs of great size": paragraphs(),
  };
}

/** What Blood still leaves to TypeScript. */
export function declinedCases() {
  const value = Array.from({ length: 65 }, (_, i) => `\\Q${i};A`).join("");

  return {
    "a paragraph of many angles": base({
      entities: [{ kind: "paragraph", layer: "0", at: [0, 0], rotation: 0, height: 1, value }],
    }),
    "inserts past the walks that draw nothing": base({
      blocks: doubled(24, { name: "B0", entities: [] }),
      entities: [insert("B23", [0, 0])],
    }),
  };
}
