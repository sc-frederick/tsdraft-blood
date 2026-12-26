// Renders of a DXF or a DWG file, with the files it names, and the review of an authored drawing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as reference from "../src/index.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { BORDER, BORDER_PATH } from "../examples/plan-set/lib/frame.ts";
import { without } from "../cli/src/omit.ts";
import { cadFixtures } from "./check-cad-dxf.mjs";

const { createDrawing, toDWG, toDXF } = reference;

const bytesOf = (file, drawing) =>
  file.toLowerCase().endsWith(".dwg") ? toDWG(drawing) : Buffer.from(toDXF(drawing));

function sheets() {
  const d = createDrawing({ units: "mm" });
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
  const d = createDrawing();
  d.textStyle({ name: "NOTES", font: "romans.shx" });
  d.text([1, 2], "Front", { style: "NOTES", height: 1 });
  d.layout("Detail", { paper: "ANSI A" }, () => d.line([0, 0], [1, 1]));

  const dxf = toDXF(d.build())
    .replace(/romans\.shx/gi, "missing-font.shx")
    .replace(/monochrome\.ctb/gi, "unknown.ctb");

  const at = dxf.indexOf("0\r\nENDSEC", dxf.indexOf("ENTITIES"));
  assert.ok(at > 0);

  const records = ["RAY", "XLINE", "RAY"].map((kind, i) => {
    const type = kind === "RAY" ? "AcDbRay" : "AcDbXline";
    const head = [0, kind, 5, "F00" + i, 330, 1, 100, "AcDbEntity", 8, 0, 100, type];

    return [...head, 10, 1, 20, 2, 30, 0, 11, 0, 21, 1, 31, 0].join("\r\n") + "\r\n";
  });

  return Buffer.from(dxf.slice(0, at) + records.join("") + dxf.slice(at));
}

// Both files are missing, but only the shown image needs its own.
function withHiddenImage() {
  const d = createDrawing();
  d.image("shown.png", [0, 0], { pixels: [24, 8], width: 3 });
  d.image("hidden.png", [0, 5], { pixels: [24, 8], width: 3 });
  const dxf = toDXF(d.build());
  const at = dxf.indexOf("\r\n70\r\n7\r\n", dxf.lastIndexOf("AcDbRasterImage\r\n"));
  assert.ok(at > 0);

  return Buffer.from(dxf.slice(0, at) + "\r\n70\r\n6\r\n" + dxf.slice(at + 9));
}

function withRefs(refs = [], sheet = false) {
  const d = createDrawing({ units: "in" });
  d.line([0, 0], [2, 1]);

  for (const [i, [name, path, attach = true]] of refs.entries()) {
    d.xref(name, path, { attach });
    d.insert(name, [i * 3 + 1, 1]);
  }

  if (sheet)
    d.layout("A-101", { paper: "ANSI A" }, (page) =>
      page.viewport([1, 1], 7, 7, { center: [4, 3], ratio: 1 }),
    );

  return d;
}

// Attachments, an overlay, a file that attaches itself, more than are read, and a chain too deep.
function saveReferences(save) {
  const store = (file, d) => save(file, bytesOf(file, d.build()));
  store("refs/detail=1.DWG", withRefs().circle([2, 4], 1));
  store("refs/overlay.dwg", withRefs().circle([100, 100], 20));
  store(
    "refs/base.dwg",
    withRefs([
      ["Detail", "detail=1.DWG"],
      ["Hide", "overlay.dwg", false],
    ]),
  );
  const hosts = [];

  for (const ext of ["dxf", "dwg"]) {
    hosts.push("refs/host." + ext, "refs/partly." + ext);
    store("refs/host." + ext, withRefs([["Base", "base.dwg", false]], true));
    store(
      "refs/partly." + ext,
      withRefs(
        [
          ["Base", "base.dwg"],
          ["Gone", "missing.dwg"],
        ],
        true,
      ),
    );
  }

  store("refs/other.dwg", withRefs().circle([4, 3], 1));
  store(
    "refs/first.dwg",
    withRefs([
      ["Other", "other.dwg"],
      ["Root", "root.dwg"],
    ]),
  );
  store(
    "refs/root.dwg",
    withRefs([
      ["First", "first.dwg"],
      ["Self", "root.dwg"],
    ]),
  );
  save("refs/bad.dwg", "invalid");
  store(
    "refs/broken.dxf",
    withRefs([
      ["Bad", "bad.dwg"],
      ["Other", "other.dwg"],
    ]),
  );
  const siblings = Array.from({ length: 34 }, (_, i) => ["Near" + i, "other.dwg"]);
  store("refs/wide.dxf", withRefs([["First", "first.dwg"], ...siblings]));

  for (let i = 0; i <= 17; i++) {
    const next = "Level" + (i + 1);
    store("refs/Level" + i + ".dwg", withRefs(i === 17 ? [] : [[next, next + ".dwg"]]));
  }

  return [...hosts, "refs/root.dwg", "refs/broken.dxf", "refs/wide.dxf", "refs/Level0.dwg"];
}

function reviewed() {
  const d = createDrawing({ units: "in" });
  d.rect([40, 40], 20, 20, { id: "LOT" });
  d.rect([41, 41], 4, 4, { id: "SHED" });
  d.text([1, 1], "MAIN", { height: 0.3 });
  d.text([1, 1], "COPY", { height: 0.05 });
  d.layer("Guide", { plot: false }, () => d.text([1, 1], "NP", { height: 0.1 }));
  d.leaderStyle({ name: "L", textHeight: 0.2, arrowSize: 0.12, landing: 0.2, gap: 0.05 });
  d.leader("NOTE", { style: "L", at: [20, 20], to: [[15, 14]] });
  d.layout("Café", { paper: "ANSI A" }, () => d.line([1, 2], [4, 5]));
  d.layout("空白", { paper: "ANSI B" }, () => {});

  return JSON.parse(JSON.stringify(d.build()));
}

function broken() {
  const view = { layer: "0", corner: [1, 1], width: 10, height: 8, center: [5, 0], ratio: 12 };
  const line = { kind: "line", layer: "0", from: [0, 0], to: [10, 0] };

  return {
    format: 0,
    units: "ft",
    dxf: "R2018",
    layers: [{ name: "0", color: 7 }],
    entities: [null, { kind: "wedge" }, line],
    layouts: [
      null,
      {
        name: "Kept",
        paper: "ANSI B",
        viewports: [{ ...view, ratio: "x" }, view],
        entities: [null, line],
      },
      { name: "Bad", paper: 5, viewports: [], entities: [] },
    ],
  };
}

async function reviews({ library, record }) {
  const checks = await import("../cli/src/worker/diagnostics.ts");
  const set = await import("../cli/src/worker/drawing-set.ts");
  const { textSizes } = await import("../cli/src/worker/summaries.ts");
  const drawing = reviewed();
  const other = createDrawing({ units: "in" });
  other.text([1, 1], "EXISTING", { height: 0.3 });
  const read = await library.readDXF(toDXF(other.build()), { geometry: true });

  for (const [name, over, drawNoPlot] of [
    ["alone", undefined, false],
    ["over a file", { read }, false],
    ["over a skipped layer", { read, skipLayers: ["0"] }, true],
  ]) {
    const found = await record("review " + name, () => [
      ...checks.textWarnings(library, drawing, {}, drawNoPlot, {
        scale: { ratio: 1, units: drawing.units },
        leaderLayers: ["Guide", "Columns"],
        checkLeaderTips: true,
        checkTextSize: true,
        ...(over && { over }),
      }),
      ...checks.dimensionWarnings(library, drawing, {}, drawNoPlot),
    ]);

    assert.ok(found.some((w) => w.rule === "leader-tip-off-target"));
    assert.equal(
      found.some((w) => w.overHandle),
      name === "over a file",
    );
  }

  const intent = { setbacks: [{ property: "LOT", footprints: ["SHED"], distance: 5 }] };
  await record("review intent", () => checks.intentWarnings(library, drawing, intent));

  for (const [name, whole] of [
    ["review", drawing],
    ["broken", broken()],
    ["permit", permit],
  ]) {
    const found = await record(name + " lint", () => library.lint(whole));
    const omitted = new Set(found.filter((d) => d.severity === "error").map((d) => d.item));
    const shown = omitted.size > 0 ? without(whole, omitted) : whole;
    const refs = name === "permit" ? xrefs : {};
    assert.equal(omitted.size > 0, name === "broken");
    await record(name + " diagnostics", () => set.drawingDiagnostics(library, shown, refs, found));
    await record(name + " pictures", () => set.drawingPictures(library, shown, refs, true));
    const rows = await record(name + " summaries", () => set.drawingSummaries(library, shown));
    await record(name + " text sizes", () =>
      textSizes(library, shown.units, rows.layouts, undefined, "in", 3 / 32, undefined),
    );
  }
}

export async function cases(bench) {
  const { library, record, save, path, folder } = bench;
  const { buildRead } = await import("../cli/src/worker/reads.ts");
  const { collect } = await import("../cli/src/worker/imports.ts");
  const samples = new Map(cadFixtures);
  const files = [];

  function both(name, drawing) {
    for (const file of [name + ".dxf", name + ".dwg"]) {
      save(file, bytesOf(file, drawing));
      files.push(file);
    }
  }

  for (const name of [
    "empty",
    "geometry",
    "fixed and fitted blocks in model and a second sheet",
    "shared PDF definitions",
  ])
    both(name, reference.fromJSON(samples.get(name)));
  both("Plans été", sheets());
  both("Permit", permit);
  save(BORDER_PATH, toDWG(xrefs[BORDER]));
  save("warnings.dxf", withWarnings());
  save("hidden image.dxf", withHiddenImage());
  save("workshop.dwg", readFileSync(new URL("../test/workshop.dwg", import.meta.url)));
  files.push("warnings.dxf", "hidden image.dxf", "workshop.dwg", ...saveReferences(save));

  async function render(label, file, options = {}) {
    return record(label, async () => {
      collect([]);
      const request = { type: "build", file: path(file), root: folder, cwd: folder, ...options };
      const { files: _, timings, ...result } = await buildRead(request);
      assert.ok(Object.keys(timings).length > 0);
      assert.ok(result.ok, label + " " + result.error?.message);

      return result;
    });
  }

  for (const file of files) {
    const reader = /\.dwg$/i.test(file) ? library.readDWG : library.readDXF;
    const options = { geometry: true, olePictures: true };
    await record("read " + file, () => reader(readFileSync(path(file)), options));
    await render("render " + file, file);
  }

  const rule = (result, part) => result.diagnostics.some((d) => d.message.includes(part));
  const warned = await render("render again", "warnings.dxf", { drawNoPlot: true });
  assert.ok(rule(warned, "missing-font.shx") && rule(warned, '2 of "RAY"'));

  for (const file of ["Plans été.dxf", "Permit.dwg"]) {
    await render("no plot " + file, file, { drawNoPlot: true });
    await render("text check " + file, file, { textCheck: { ratio: 48 } });
    await render("model view " + file, file, { view: { box: [0, 0, 30, 20] } });
  }

  await render("layout view", "Plans été.dwg", { view: { box: [0, 0, 90, 70], layout: "Détail" } });
  await reviews(bench);
}
