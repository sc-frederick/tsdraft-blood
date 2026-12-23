// Compare the complete public read result for files emitted by this project.
// Rebuild the container around inner corruption to exercise the record checks.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createDrawing, fromJSON, readDWG, toDWG } from "../src/index.ts";
import { readContainer } from "../src/read/dwg/container.ts";
import { buildContainer } from "../src/write/dwg/container.ts";
import kitchen from "../examples/outdoor-kitchen.ts";
import site from "../examples/site-plan.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import * as shower from "../examples/shower/shower.ts";
import { cadFixtures } from "./check-cad-dxf.mjs";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
let count = 0;

function run(input, geometry, path = "-") {
  const args = ["read-dwg", ...(geometry ? ["--geometry"] : []), path];

  return spawnSync(binary, args, {
    input: path === "-" ? input : undefined,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

async function compare(name, input, path) {
  for (const geometry of [false, true]) {
    const expected = JSON.parse(JSON.stringify(await readDWG(input, { geometry })));
    const label = name + (geometry ? " with geometry" : " census");
    const result = run(input, geometry, path);
    assert.equal(result.status, 0, label + " " + (result.error?.message ?? result.stderr));
    assert.deepEqual(JSON.parse(result.stdout), expected, label);
    count++;
  }
}

for (const [name, source] of cadFixtures) {
  await compare(name, toDWG(fromJSON(source)));
}

const notes = createDrawing();

notes.dimensionStyle({
  name: "JOG",
  textHeight: 1,
  arrowSize: 1,
  extensionOffset: 0.5,
  extensionBeyond: 1,
  textGap: 0.5,
  precision: 2,
  jogAngle: 30,
  radialText: "horizontal",
});

notes.joggedRadiusDimension([0, 0], [30, 40], [20, 20], [24, 30], { style: "JOG" });

notes.linearDimension([0, 0], [20, 0], [0, -4], {
  style: "JOG",
  textPlacement: "centered",
  scale: 1.25,
  textMove: "leader",
  text: "<> Ø",
});

notes.layer("RGB", { color: 24, off: true }, () => {
  notes.text([0, 0], "⅜ Café Σ", { height: 0.5, rotation: 30, color: [27, 113, 62] });
});

for (const [i, columns] of [
  { count: 2, height: 3 },
  { height: 2 },
  { heights: [2, 3], gutter: 0.5 },
].entries()) {
  notes.paragraph("FIRST\\NSECOND", { at: [0, i * 5], height: 0.2, width: 5, columns });
}

await compare("dimension overrides and columns", toDWG(notes.build()));

const path = resolve(import.meta.dirname, "../test/workshop.dwg");
const workshop = readFileSync(path);

await compare("workshop", workshop, path);

for (const [name, drawing] of Object.entries({
  site,
  kitchen,
  shower: shower.default,
  bonded: shower.makeShower(true),
  permit,
  ...xrefs,
})) {
  await compare(name, toDWG(drawing));
}

function reject(input, name) {
  const result = run(input, true);
  assert.ok(result.status > 0, name);
  assert.equal(result.stdout, "", name);
  assert.match(result.stderr, /DWG|AC1032/i, name);
}

reject(new Uint8Array(), "empty input");

reject(workshop.subarray(0, 256), "truncated DWG");

const damaged = Uint8Array.from(workshop);

damaged[0x90] ^= 1;

reject(damaged, "header CRC");

const sections = readContainer(workshop).sections.map((s) => ({
  id: s.id,
  name: s.name,
  pageSize: s.maxPageSize,
  compressed: s.compressed === 2,
  data: s.data,
}));

await compare("rebuilt container", buildContainer(sections));

for (const [name, offset] of [
  ["AcDb:Handles", 2],
  ["AcDb:Header", 0],
  ["AcDb:Header", 28],
  ["AcDb:Classes", 28],
  ["AcDb:AcDbObjects", 10],
]) {
  const section = sections.find((s) => s.name === name);
  section.data[offset] ^= 1;
  reject(buildContainer(sections), name);
  section.data[offset] ^= 1;
}

console.log("Checked " + count + " standalone DWG reads and 8 rejected files.");

await import("./check-import-dwg-options.mjs");
