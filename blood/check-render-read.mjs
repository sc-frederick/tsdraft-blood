// Standalone read-file renders, compared to the worker's actual drawing
// summary, sheet selection, model framing and per-sheet SVGs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import * as library from "../src/index.ts";
import { collect } from "../cli/src/worker/imports.ts";
import { framed } from "../cli/src/framed.ts";
import { pictured, readContext, readSummary } from "../cli/src/worker/reads.ts";
import { unsearched } from "./unsearched.mjs";
import permit from "../examples/plan-set/set.ts";
import { cadFixtures } from "./check-cad-dxf.mjs";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
const root = mkdtempSync(join(tmpdir(), "render-read-"));
let count = 0;
let pictures = 0;
let notes = 0;

function compareSVG(out, path, expected, label) {
  assert.ok(isAbsolute(path), label + " needs an absolute path");
  const local = relative(out, path);
  assert.ok(!isAbsolute(local) && !local.startsWith(".." + sep), label + " outside --out");
  const actual = readFileSync(path, "utf8");

  if (actual !== expected) {
    let pos = 0;

    while (actual[pos] === expected[pos]) pos++;
    const start = Math.max(0, pos - 40);
    assert.fail(
      label +
        " differs at " +
        pos +
        "\nactual " +
        actual.slice(start, pos + 100) +
        "\nexpected " +
        expected.slice(start, pos + 100),
    );
  }

  pictures++;
}

async function compare(label, data) {
  const dwg = label.endsWith(".dwg");
  const file = join(root, label);
  const out = join(root, "out " + count);
  writeFileSync(file, data);

  const read = await (dwg ? library.readDWG : library.readDXF)(data, {
    geometry: true,
    olePictures: true,
  });

  // The temp project has no external files, so the worker reports each
  // missing reference and never needs a reader for another drawing.
  const readers = { readerOf: () => assert.fail("Unexpected xref file") };
  const { options, shown, diagnostics } = await readContext(library, readers, file, read, false);
  const { svg, min, max } = framed(library.readPicture(read, { ...options, margin: 0 }).svg);
  const names = pictured(read);

  const run = spawnSync(binary, ["render", file, "--out", out], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });

  assert.equal(
    run.status,
    0,
    label + " " + (run.error?.message ?? run.stderr) + run.stdout?.slice(0, 500),
  );
  const state = JSON.parse(run.stdout);
  assert.equal(state.schema, 3, label);
  assert.equal(state.ok, true, label);
  const findings = state.diagnostics.filter((item) => item.rule !== "picture-far-from-origin");
  const wanted = unsearched(diagnostics, read.xrefs.length);
  assert.deepEqual(findings, wanted, label + " read diagnostics");
  notes += findings.length;

  if (label === "warnings.dxf") {
    assert.ok(findings.some(({ message }) => message.includes("missing-font.shx")));
    assert.ok(findings.some(({ message }) => message.includes('2 of "RAY"')));
    assert.ok(findings.some(({ message }) => message.includes("only nearly")));
  }

  const warnings = state.diagnostics.filter((item) => item.severity === "warning").length;
  const expected = readSummary(library, read, shown, { min, max }, warnings);
  assert.deepEqual(state.drawing, JSON.parse(JSON.stringify(expected)), label);
  compareSVG(out, state.outputs.svg, svg, label);
  const sheets = state.outputs.layouts;
  assert.deepEqual(
    sheets.map((entry) => entry.name),
    names,
    label,
  );
  assert.equal(
    new Set([state.outputs.svg, ...sheets.map((sheet) => sheet.svg)]).size,
    names.length + 1,
    label,
  );

  for (const sheet of sheets) {
    const picture = library.readPicture(read, { ...options, layout: sheet.name });
    compareSVG(out, sheet.svg, picture.svg, label + " " + sheet.name);
  }

  count++;
}

async function both(name, drawing) {
  await compare(name + ".dxf", Buffer.from(library.toDXF(drawing)));
  await compare(name + ".dwg", library.toDWG(drawing));
}

function sheets() {
  const d = library.createDrawing({ units: "mm" });
  d.layer("Window", { plot: false });
  d.layer("Frame", { color: 3 }, () => d.line([0, 0], [35, 20]));
  d.layout("Détail", { paper: "ISO A4" }, (sheet) => {
    d.layer("Window", () =>
      sheet.viewport([20, 15], 160, 100, { center: [12, 8], ratio: 2, twist: 15 }),
    );
    d.line([10, 10], [180, 10]);
  });
  d.layout("Blank", { paper: "ANSI B" }, () => {});
  d.layout("Notes", { paper: "ANSI A" }, () => d.circle([1, 2], 0.5));

  return d.build();
}

function withWarnings() {
  const d = library.createDrawing();
  d.textStyle({ name: "NOTES", font: "romans.shx" });
  d.text([1, 2], "Front", { style: "NOTES", height: 1 });
  d.layout("Detail", { paper: "ANSI A" }, () => d.line([0, 0], [1, 1]));

  const dxf = library
    .toDXF(d.build())
    .replace(/romans\.shx/gi, "missing-font.shx")
    .replace(/monochrome\.ctb/gi, "unknown.ctb");

  const at = dxf.indexOf("0\r\nENDSEC", dxf.indexOf("ENTITIES"));
  assert.ok(at > 0);

  const records = ["RAY", "XLINE", "RAY"].map(
    (kind, i) =>
      [
        0,
        kind,
        5,
        "F00" + i,
        330,
        1,
        100,
        "AcDbEntity",
        8,
        0,
        100,
        kind === "RAY" ? "AcDbRay" : "AcDbXline",
        10,
        1,
        20,
        2,
        30,
        0,
        11,
        0,
        21,
        1,
        31,
        0,
      ].join("\r\n") + "\r\n",
  );

  return Buffer.from(dxf.slice(0, at) + records.join("") + dxf.slice(at));
}

// Both files are missing, but only the shown image needs its own.
function withHiddenImage() {
  const d = library.createDrawing();
  d.image("shown.png", [0, 0], { pixels: [24, 8], width: 3 });
  d.image("hidden.png", [0, 5], { pixels: [24, 8], width: 3 });
  const dxf = library.toDXF(d.build());
  const at = dxf.indexOf("\r\n70\r\n7\r\n", dxf.lastIndexOf("AcDbRasterImage\r\n"));
  assert.ok(at > 0);

  return Buffer.from(dxf.slice(0, at) + "\r\n70\r\n6\r\n" + dxf.slice(at + 9));
}

// Collect file observations locally when calling the worker outside its process.
collect([]);

try {
  const samples = new Map(cadFixtures);

  for (const name of [
    "empty",
    "geometry",
    "fixed and fitted blocks in model and a second sheet",
    "shared PDF definitions",
  ]) {
    await both(name, library.fromJSON(samples.get(name)));
  }

  await compare("warnings.dxf", withWarnings());
  await compare("hidden image.dxf", withHiddenImage());
  await compare("workshop.dwg", readFileSync(new URL("../test/workshop.dwg", import.meta.url)));
  await both("Plans été", sheets());
  await both("Permit", permit);

  assert.ok(notes > 0);
  console.log(
    "read-file renders matched",
    count,
    "files,",
    pictures,
    "SVGs and",
    notes,
    "diagnostics",
  );
} finally {
  collect(undefined);
  rmSync(root, { recursive: true, force: true });
}
