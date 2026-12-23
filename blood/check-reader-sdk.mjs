// Run from blood/ after building tsdraft.reader.main. The example uses only
// the public native API. All comparisons use our own drawings and readers.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  createDrawing,
  editDrawing,
  editDXF,
  editDWG,
  inspectReadDimensions,
  inspectReadText,
  nearPoint,
  readDXF,
  readDWG,
  readPicture,
  sheetShows,
  svgToPDF,
  toDXF,
  toDWG,
} from "../src/index.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/reader"));
let checks = 0;

function run(input, args, reject = false, file = "-") {
  const [op, ...rest] = args;
  const result = spawnSync(binary, [op, file, ...rest], { input, maxBuffer: 64 * 1024 * 1024 });

  if (result.error) throw result.error;
  assert.equal(result.signal, null, args.join(" "));

  if (reject) {
    assert.ok(result.status > 0, "Expected refusal for " + args.join(" "));
    assert.equal(result.stdout.length, 0);
    assert.ok(result.stderr.length > 0);
  } else {
    assert.equal(result.status, 0, args.join(" ") + " " + result.stderr);
  }

  checks++;

  return result.stdout;
}

function compare(actual, expected, label) {
  const bytes = Buffer.from(expected);

  if (actual.equals(bytes)) return;
  let at = 0;

  while (at < Math.min(actual.length, bytes.length) && actual[at] === bytes[at]) at++;
  const context = (b) => b.subarray(Math.max(0, at - 16), at + 48).toString();
  assert.fail(
    label + " differs at byte " + at + "\n" + JSON.stringify([context(actual), context(bytes)]),
  );
}

const rows = (entities) =>
  entities.map(({ handle, kind, layer }) => [handle ?? "", kind, layer].join("\t") + "\n").join("");

const json = (value) => JSON.parse(JSON.stringify(value));

function checkRead(input, read, label) {
  assert.deepEqual(json(JSON.parse(run(input, ["json"]))), json(read));
  compare(run(input, ["list"]), rows(read.model.entities), label + " list");
  assert.match(run(input, ["summary"]).toString(), /AC1032/);
  const first = read.model.entities[0].layer;
  compare(
    run(input, ["list", first.toLowerCase()]),
    rows(read.model.entities.filter((e) => e.layer === first)),
    label + " layer",
  );
  const nearby = nearPoint(read, [2, 3], { within: 25 });
  compare(run(input, ["near", "2", "3", "25"]), rows(nearby.entities), label + " near");
  const issues = [...inspectReadText(read), ...inspectReadDimensions(read)];
  compare(
    run(input, ["inspect"]),
    issues.map((i) => i.rule + "\t" + i.message + "\n").join(""),
    label + " inspection",
  );
  compare(run(input, ["svg"]), readPicture(read, { file: "-" }).svg, label + " model");

  const sheets = read.layouts.map(({ name }) => {
    compare(
      run(input, ["sheet", name]),
      rows(sheetShows(read, name).entities),
      label + " shown " + name,
    );
    const svg = readPicture(read, { layout: name, file: "-" }).svg;
    compare(run(input, ["svg", name]), svg, label + " " + name);

    return svg;
  });

  compare(run(input, ["pdf"]), svgToPDF(sheets), label + " PDF");
}

const d = createDrawing({ units: "in" });

d.layer("Notes", { color: 3 });

d.line([0, 0], [5, 7]);

d.circle([10, 6], 3);

d.layer("Notes", () => {
  d.text([4, 2], "Café");
  d.text([4, 2], "North");
});

d.block("Station", {}, () => d.circle([0, 0], 1));

d.insert("Station", [18, 8]);

d.polyline([
  [1, 2],
  [2, 2],
  [4, 4],
]);

d.layout("A-101", { paper: "ANSI A" }, (s) => {
  d.line([1, 1], [8, 1]);
  s.viewport([1, 1], 7, 5, { ratio: 0.25, center: [6, 5] });
});

const drawing = d.build();

for (const [format, encode, decode, rewrite] of [
  ["dxf", toDXF, readDXF, editDXF],
  ["dwg", toDWG, readDWG, editDWG],
]) {
  const input = Buffer.from(encode(drawing));
  const read = await decode(input, { geometry: true });
  checkRead(input, read, format);
  const [line, circle, text] = read.model.entities.map((e) => e.handle);
  const path = read.model.entities.find((e) => e.kind === "polyline").handle;
  const viewport = read.layouts[0].viewports[0].handle;

  const edits = [
    [["copy", line, "2", "3"], (e) => e.copy([line], { by: [2, 3] })],
    [
      ["stretch", line, "4", "6", "7", "9", "1", "3"],
      (e) =>
        e.stretch([line], {
          window: [
            [4, 6],
            [7, 9],
          ],
          by: [1, 3],
        }),
    ],
    [
      ["vertices", path, "1", "1", "3", "2", "4", "4"],
      (e) =>
        e.vertices(path, {
          points: [
            [1, 1],
            [3, 2],
            [4, 4],
          ],
        }),
    ],
    [["hide", "Notes"], (e) => e.layer("Notes", { on: false })],
    [["view", viewport, "3", "1"], (e) => e.viewport(viewport, { center: [3, 1] })],
    [["move", line, "2", "-3"], (e) => e.move([line], { by: [2, -3] })],
    [["text", text, "Révision"], (e) => e.change(text, { text: "Révision" })],
    [["erase", circle], (e) => e.erase(circle)],
    [
      ["note", "9", "12", "New"],
      (e) => e.model((m) => m.layer("0", () => m.text([9, 12], "New", { height: 0.125 }))),
    ],
  ];

  for (const [args, draw] of edits) {
    const edit = editDrawing({ file: "-", name: "revision", sha256: read.sha256 }, draw).build(
      read,
    );

    if (args[0] === "move") {
      const plan = JSON.parse(run(input, ["plan", ...args.slice(1)]));
      assert.equal(plan.sha256, read.sha256);
      assert.deepEqual(plan.statements, json(edit.statements));
    }

    const bytes = run(input, args);
    compare(bytes, rewrite(input, edit, read), format + " " + args[0]);
    const revised = await decode(bytes, { geometry: true });
    assert.notEqual(revised.sha256, read.sha256);
    compare(run(bytes, ["list"]), rows(revised.model.entities), format + " reread");
  }

  for (const args of [
    ["move", "bad-handle", "1", "1"],
    ["erase", "DEADBEEF"],
    ["text", line, "oops"],
    ["near", "0", "0", "-1"],
    ["svg", "missing"],
  ])
    run(input, args, true);
}

const fixture = resolve(import.meta.dirname, "../test/workshop.dwg");
const bytes = readFileSync(fixture);
const workshop = await readDWG(bytes, { geometry: true });

checkRead(bytes, workshop, "workshop");

compare(run(undefined, ["list"], false, fixture), rows(workshop.model.entities), "file input");

const host = createDrawing({ units: "in" });

host.xref("Base", "base.dwg");

host.insert("Base", [0, 0]);

host.layout("Sheet", { paper: "ARCH D" }, (s) =>
  s.viewport([1, 1], 30, 20, { center: [0, 0], ratio: 0.01 }),
);

const hostBytes = Buffer.from(toDXF(host.build()));
const hostRead = await readDXF(hostBytes, { geometry: true });
const sheet = sheetShows(hostRead, "Sheet", { xrefs: { Base: workshop } });

assert.ok(sheet.entities.length > 0);

compare(
  run(hostBytes, ["sheet", "Sheet", "Base", fixture]),
  rows(sheet.entities),
  "explicit sheet reference",
);

const repath = editDrawing({ file: "-", name: "revision", sha256: hostRead.sha256 }, (e) =>
  e.xref("Base", { path: "moved.dwg" }),
).build(hostRead);

compare(
  run(hostBytes, ["xref", "Base", "moved.dwg"]),
  editDXF(hostBytes, repath, hostRead),
  "xref path",
);

run(Buffer.alloc(0), ["json"], true);

run(Buffer.from("AC1032"), ["json"], true);

console.log(checks + " public reader SDK checks passed");
