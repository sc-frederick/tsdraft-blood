// Inserts of nested blocks that draw nothing, past the blocks a DWG's opening view walks one by
// one. Blood leaves them out of the view. TypeScript maps their empty box, and its writer throws
// a RangeError. Once it leaves them out too, both must write the same bytes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { readDWG, toDWG } from "../src/index.ts";
import { readContainer } from "../src/read/dwg/container.ts";
import { decodeObject, readObjectMap, readRawObject } from "../src/read/dwg/objects.ts";

const insert = (block, at, fields) => ({ kind: "insert", layer: "0", block, at, ...fields });
const line = { kind: "line", layer: "0", from: [0, 0], to: [3, 1] };

// Each block holds the one before it twice, so the last enters 2 ** 24 - 1 of them.
const blocks = [{ name: "B0", entities: [] }];

for (let i = 1; i < 24; i++) {
  blocks.push({
    name: `B${i}`,
    entities: [
      insert(`B${i - 1}`, [1, -0.3], { rotation: 33.3, scale: [0.7, 0.9] }),
      insert(`B${i - 1}`, [-2, i / 7], { scale: [-0.9, 0.8] }),
    ],
  });
}

const drawing = (entities) => ({
  format: 0,
  dxf: "R2018",
  units: "in",
  layers: [{ name: "0", color: 7 }],
  blocks,
  entities,
});

const placed = insert("B23", [5, 5]);

const cases = {
  "nothing alone": [placed],
  "nothing before a line": [placed, line],
  "nothing after a line": [line, placed, insert("B22", [40, 3], { rotation: 12.5 })],
};

const VPORT = 65;

/** The center and the size of the view that model space opens at. */
function openingView(file) {
  const { sections } = readContainer(file);
  const data = (name) => sections.find((section) => section.name === name).data;
  const objects = data("AcDb:AcDbObjects");

  for (const entry of readObjectMap(data("AcDb:Handles")).entries) {
    const raw = readRawObject(objects, entry);

    if (raw.type === VPORT) {
      const { viewCenter, viewHeight, viewWidth } = decodeObject(raw, new Map()).rec;

      return { viewCenter, viewHeight, viewWidth };
    }
  }
}

const places = (entities) =>
  entities.map((e) => (e.kind === "insert" ? [e.block, e.at] : [e.kind, e.from, e.to]));

/** Writes each drawing with `write`, which returns a DWG's bytes, and reads it with TypeScript. */
export async function checkEmptyInserts(write) {
  for (const [name, entities] of Object.entries(cases)) {
    const model = drawing(entities);
    const file = write(model);
    let expected;

    try {
      expected = toDWG(model);
    } catch (error) {
      assert.equal(error.message, "not a decimal number: NaN", name);
    }

    if (expected) assert.deepEqual(Buffer.from(file), Buffer.from(expected), name);

    const read = await readDWG(file, { geometry: true });

    assert.equal(read.blocks.filter((b) => !b.anonymous).length, blocks.length, name);
    assert.deepEqual(places(read.model.entities), places(entities), name);

    // The view is that of the drawing without them.
    const rest = write(drawing(entities.filter((e) => e.kind !== "insert")));
    const view = openingView(file);
    assert.ok(Number.isFinite(view.viewHeight) && view.viewHeight > 0, name);
    assert.deepEqual(view, openingView(rest), `the view of ${name}`);
  }

  return Object.keys(cases).length;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const command = resolve(process.argv[2] ?? "dist/tsdraft-blood");

  const count = await checkEmptyInserts((model) => {
    const run = spawnSync(command, ["write-dwg", "-"], {
      input: JSON.stringify(model),
      maxBuffer: 2 ** 26,
    });

    assert.equal(run.status, 0, run.stderr.toString());

    return new Uint8Array(run.stdout);
  });

  console.log(`Checked ${count} DWG files with inserts of nothing.`);
}
