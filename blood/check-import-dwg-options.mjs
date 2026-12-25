// Read exactly the same synthetic bytes and compare the complete public
// result, including keys omitted for paper spaces outside the selection.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { createDrawing, fromJSON, readDWG, toDWG } from "../src/index.ts";
import site from "../examples/site-plan.ts";
import permit from "../examples/plan-set/set.ts";
import { frameData, linkedFrame } from "../test/ole-drawing.ts";
import {
  withFields,
  withFrame,
  withArrays,
  withSort,
  withLeaders,
} from "./check-import-dwg-fields.mjs";
import { cadFixtures } from "./check-cad-dxf.mjs";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/library-check"));
const temp = mkdtempSync(resolve(tmpdir(), "tsdraft-read-dwg-"));
const settings = resolve(temp, "options.json");
const workshopPath = resolve(import.meta.dirname, "../test/workshop.dwg");
const workshop = readFileSync(workshopPath);
let checked = 0;
let refused = 0;

function run(input, options, file = "-", serialized = JSON.stringify(options)) {
  writeFileSync(settings, serialized);

  return spawnSync(binary, ["read-dwg", "--options", settings, file], {
    input: file === "-" ? input : undefined,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

async function compare(label, input, options, file) {
  // Remove non-JSON properties and prototypes without losing the signed
  // zero of a reflected origin or column spacing.
  const keepSign = (_, value) => (Object.is(value, -0) ? JSON.rawJSON("-0") : value);
  const expected = JSON.parse(JSON.stringify(await readDWG(input, options), keepSign));
  const result = run(input, options, file);
  assert.equal(result.status, 0, label + " " + (result.error?.message ?? result.stderr));
  assert.deepEqual(JSON.parse(result.stdout), expected, label);
  checked++;
}

function reject(label, input, options, serialized) {
  const result = run(input, options, "-", serialized);
  assert.equal(result.signal, null, label);
  assert.ok(result.status === 1 || result.status === 2, label + " " + result.status);
  assert.equal(result.stdout, "", label);
  assert.ok(result.stderr.length > 0, label);
  refused++;
}

try {
  const far = [
    [1e6, 1e6],
    [2e6, 2e6],
  ];

  const near = [
    [20, 9],
    [-10, -10],
  ];

  const area = { geometry: true, only: { areas: [near] } };
  await compare("defaults", workshop, {}, workshopPath);
  await compare("only ignored in census", workshop, { only: { layouts: ["no such layout"] } });
  await compare("canonical handles", workshop, {
    blocks: ["0000ab", "AB", "0", "abcdefabcdefabcd"],
  });
  await compare(
    "disjoint areas",
    workshop,
    { geometry: true, only: { areas: [far, near] } },
    workshopPath,
  );
  await compare("zero-area corner", workshop, {
    geometry: true,
    only: {
      areas: [
        [
          [0, 0],
          [0, 0],
        ],
      ],
    },
  });
  const leaders = withLeaders();
  await compare("classic leaders", leaders, { geometry: true });
  await compare("classic leaders outside", leaders, { geometry: true, only: { areas: [far] } });
  const sorted = withSort();
  const order = await readDWG(sorted, { geometry: true });
  assert.equal(order.model.drawOrder.length, 3);
  assert.notEqual(order.model.drawOrder[0], order.model.entities[0].handle);
  await compare("sort order", sorted, { geometry: true });
  await compare("sort order subset", sorted, area);
  await compare("sort order empty", sorted, { geometry: true, only: { areas: [far] } });
  await compare("sort order omitted without geometry", sorted, {});
  const arrays = withArrays();
  const large = await readDWG(arrays, { geometry: true });
  const over = large.blocks.find((b) => b.other["past the limit"]);
  assert.ok(over);
  assert.equal(large.model.other["past the limit"], 2);
  const requested = { geometry: true, blocks: [over.handle] };
  const separate = await readDWG(arrays, requested);
  assert.equal(separate.blocks.find((b) => b.name === over.name).entities[0].array.rows, 500);
  await compare("ordinary block budget", arrays, { geometry: true });
  await compare("reserved block budget", arrays, requested);
  await compare("reserved block budget in census", arrays, { blocks: requested.blocks });
  await compare("arrays outside the area", arrays, { ...requested, only: { areas: [far] } });
  const reversed = withArrays(true);
  await compare("reflected insert census", reversed, {});
  await compare("reflected insert arrays", reversed, { geometry: true });
  await compare("reflected array selection", reversed, area);
  await compare("reflected zero column spacing", withArrays(true, 0), { geometry: true });
  const picture = withFrame(frameData());
  await compare("frame census", picture, { olePictures: true, oleObjects: true });
  await compare("frame placement", picture, { geometry: true });
  await compare("static frame picture", picture, { geometry: true, olePictures: true });
  await compare("frame identity", picture, { geometry: true, oleObjects: true });
  await compare("frame outside selection", picture, {
    geometry: true,
    olePictures: true,
    only: { areas: [far] },
  });
  await compare("24-bit frame", withFrame(frameData(24)), {
    ...area,
    oleObjects: true,
    olePictures: true,
  });
  await compare("linked frame", withFrame(linkedFrame("C:/Test/notes.xlsx")), {
    geometry: true,
    oleObjects: true,
  });
  const fields = withFields();
  const complete = await readDWG(fields, { geometry: true, fieldText: true });
  assert.equal(complete.fields.length, 2);
  assert.equal(complete.model.entities[0].fieldText.parts.length, 2);
  assert.equal(complete.otherFields["not on an MTEXT"], 1);
  await compare("field census", fields, {});
  await compare("field text off by default", fields, { geometry: true });
  await compare("field text off", fields, { geometry: true, fieldText: false });
  await compare("field text enabled", fields, { geometry: true, fieldText: true });
  await compare("field text in block", withFields({ block: true }), { fieldText: true });
  const paperText = withFields({ paper: true });
  await compare("fields on a selected layout", paperText, {
    geometry: true,
    fieldText: true,
    only: { layouts: ["a-101"] },
  });
  await compare("fields on unselected paper", paperText, { ...area, fieldText: true });
  await compare("overlong field template", withFields({ template: "x".repeat(4097) }), {
    geometry: true,
    fieldText: true,
  });
  await compare("stale template", withFields({ text: "stale" }), {
    geometry: true,
    fieldText: true,
  });

  for (const fieldText of [false, true]) {
    await compare("field reach " + fieldText, fields, {
      geometry: true,
      fieldText,
      only: {
        areas: [
          [
            [300, 0],
            [301, 1],
          ],
        ],
      },
    });
  }

  for (const [name, source] of cadFixtures) {
    const input = toDWG(fromJSON(source));
    await compare(name + " localized", input, area);
    await compare(name + " far away", input, {
      geometry: true,
      only: { areas: [far] },
      fieldText: true,
    });
  }

  const blocks = createDrawing();
  blocks.block("NAME", {}, () => {
    blocks.line([0, 0], [1, 2]);
    blocks.attribute("TAG", [0, 0], { height: 1, value: "A" });
  });
  blocks.insert("NAME", [0, 1], { rotation: 40, scale: [2, 3], attributes: { TAG: "001" } });
  blocks.insert("NAME", [4000, 5000], { rotation: 22, attributes: { TAG: "002" } });
  blocks.paragraph("Saved text", { height: 1, width: 20, at: [5, 6] });
  const tagged = toDWG(blocks.build());
  const read = await readDWG(tagged);
  const handle = read.blocks.find((b) => b.name === "NAME").handle;
  await compare("attributes in a requested block", tagged, {
    ...area,
    fieldText: true,
    blocks: ["00" + handle.toLowerCase(), handle],
  });
  await compare("requested block in census", tagged, { blocks: [handle] });

  for (const [name, drawing] of Object.entries({ site, permit })) {
    const input = toDWG(drawing);
    const full = await readDWG(input);
    const names = full.layouts.map((l) => l.name);
    const layouts = [names[0].toLowerCase(), names[0]];
    await compare(name + " layout", input, { geometry: true, only: { layouts }, fieldText: false });
    await compare(name + " union", input, {
      geometry: true,
      only: { layouts, areas: [far, near] },
      blocks: full.blocks.map((b) => b.handle),
    });
    await compare(name + " all sheets", input, {
      geometry: true,
      only: { layouts: names.toReversed() },
      fieldText: true,
      olePictures: true,
      oleObjects: true,
    });
    await compare(name + " no paper geometry", input, area);
  }

  for (const only of [
    {},
    null,
    [],
    { layouts: ["Model"] },
    { layouts: ["missing"] },
    { layouts: [1] },
    { areas: 17 },
    { areas: [null] },
    { areas: [[[1, 2]]] },
    {
      areas: [
        [
          [1, 2],
          [0, "x"],
        ],
      ],
    },
    { areas: Array(1025).fill(near) },
  ]) {
    const options = { geometry: true, only };
    await assert.rejects(readDWG(workshop, options));
    reject("bad selection", workshop, options);
  }

  for (const list of ["1", [""], ["XYZ"], ["f".repeat(17)], [1], Array(6001).fill("a")]) {
    const options = { blocks: list };
    await assert.rejects(readDWG(workshop, options));
    reject("bad blocks", workshop, options);
  }

  reject("truncated input", workshop.subarray(0, 256), area);
  reject("malformed options", workshop, {}, "{");
  reject("invalid geometry", workshop, { geometry: "yes" });
  reject("unknown option", workshop, { future: true });
  reject("over input limit", Buffer.alloc(64 * 1024 * 1024 + 1), area);
  console.log("Checked " + checked + " DWG option projections and " + refused + " refusals.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
