// blood build tsdraft.edit_pictures_check.main --dev -o dist/edit-pictures-check
// Uses the actual CLI preview worker and its built-in readers from pnpm build.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import * as core from "../src/index.ts";
import { storedPng } from "../src/raster.ts";
import { framed } from "../cli/src/framed.ts";
import { preview } from "../cli/src/worker/preview.ts";
import { mtextHandles, withFields } from "../test/fields-dxf.ts";

const driver = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/edit-pictures-check"));
const dir = mkdtempSync(join(import.meta.dirname, "dist/preview-"));

process.env.XDG_CACHE_HOME = dir;

let count = 0;
const move = (...handles) => ({ kind: "move", handles, transform: { by: [16, -7] } });

function match(label, actual, expected) {
  assert.equal(actual.layouts.length, expected.layouts.length, label);
  assert.equal(actual.svg ? framed(actual.svg).svg : null, expected.svg, label + " model");

  for (const [i, { name, svg }] of expected.layouts.entries()) {
    assert.equal(actual.layouts[i].name, name, label + " sheet order");
    assert.equal(actual.layouts[i].svg, svg, label + " " + name);
  }
}

async function fixture(file, bytes, refs = {}, assets) {
  const source = join(dir, file);
  writeFileSync(source, bytes);
  const reader = file.endsWith(".dwg") ? core.readDWG : core.readDXF;
  const read = await reader(bytes, { geometry: true, olePictures: true });
  const header = { name: "R1", sha256: read.sha256, file };

  async function compare(name, steps, { changes = true, drawNoPlot = false } = {}) {
    const edit = Array.isArray(steps) ? { ...header, format: 0, statements: steps } : steps;
    const label = file + " " + name;

    const expected = await preview({
      id: ++count,
      type: "preview",
      cwd: dir,
      changes,
      drawNoPlot,
      plan: { source, root: dir, edit, calls: [], fontFiles: [], sheets: [] },
    });

    assert.ok(expected.ok, label + " " + JSON.stringify(expected.diagnostics));
    const repath = edit.statements.some((s) => s.kind === "xref");

    const result = spawnSync(driver, [], {
      input: JSON.stringify({
        read: edit.only
          ? await reader(bytes, { geometry: true, olePictures: true, only: edit.only })
          : read,
        edit,
        refs,
        assets,
        options: { file, drawNoPlot },
        changes: changes && !repath,
      }),
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });

    assert.ifError(result.error);
    assert.equal(result.status, 0, label + " " + result.stderr);
    const [normal, marked] = JSON.parse(result.stdout);
    match(label, normal, expected);

    if (expected.changes) match(label + " changes", marked, expected.changes);
    else assert.deepEqual(marked, { svg: "", layouts: [] }, label);

    return { normal, marked };
  }

  return { read, compare, header };
}

async function drawings() {
  const d = core.createDrawing({ units: "in" });
  d.line([0, 0], [7, 2]);
  d.circle([3, 4], 1);
  d.layer("Guide", { plot: false }, () => d.line([0, 1], [6, 7]));
  d.block("Part", {}, () => d.line([0, 0], [1, 2]));
  d.insert("Part", [1, 1]);

  for (const name of ["Plan", "Étage"]) {
    d.layout(name, { paper: "ARCH D" }, (s) => {
      s.viewport([1, 1], 11, 11, { center: [4, 3], ratio: 1 });
      d.text([14, 7], name, { height: 0.35 });
    });
  }

  d.layout("Blank", { paper: "ANSI A" }, () => {});
  const drawing = d.build();

  for (const ext of ["dxf", "dwg"]) {
    const { read, compare, header } = await fixture(
      "plan." + ext,
      ext === "dxf" ? core.toDXF(drawing) : core.toDWG(drawing),
    );

    const [line, circle, guide] = read.model.entities.map((e) => e.handle);
    const member = read.blocks.find((b) => b.name === "Part").entities[0].handle;
    const paper = read.layouts.find((l) => l.name === "Plan");
    const erase = { kind: "erase", handles: [circle] };
    const unchanged = await compare("unchanged", []);
    assert.equal(unchanged.normal.svg, core.readPicture(read, { margin: 0 }).svg);
    const sparse = await compare("sparse", [move(line, paper.entities[0].handle), erase]);
    assert.match(sparse.marked.svg, /data-change="erased"/);
    assert.match(sparse.marked.svg, /data-change="moved-from"/);
    assert.match(sparse.marked.svg, /data-change="moved"/);
    await compare("no changes requested", [erase], { changes: false });
    await compare("insert", [move(read.model.entities.find((e) => e.kind === "insert").handle)]);

    const partial = await compare("partial", {
      ...header,
      format: 0,
      statements: [move(paper.entities[0].handle)],
      only: { layouts: ["Plan"] },
    });

    assert.deepEqual(
      partial.normal.layouts.map((l) => l.name),
      ["Plan"],
    );
    await compare("viewport", [
      { kind: "viewport", handle: paper.viewports[0].handle, changes: { width: 8 } },
      move(line),
    ]);
    await compare("block", [move(member), erase]);
    await compare("whole without changes", [move(member)], { changes: false });
    await compare("redrawn and added", [
      { kind: "viewport", handle: paper.viewports[0].handle, changes: { height: 9 } },
      { ...move(line), kind: "copy" },
    ]);
    await compare("layer", [
      { kind: "layer", name: "Guide", changes: { plot: true } },
      move(guide),
    ]);
    await compare("non-plotting", [move(guide)], { drawNoPlot: true });
    await compare("stale", { ...header, format: 0, sha256: "a".repeat(64), statements: [erase] });

    const add = core
      .editDrawing(header, (e) => {
        e.model((m) => m.layer("0", () => m.line([1, 2], [7, 3])));
        e.layout("Blank", (m) => m.layer("0", () => m.circle([1, 1], 0.5)));
      })
      .build(read);

    const added = await compare("additions", add);
    assert.match(added.marked.svg, /data-change="added"/);
  }
}

async function fields() {
  const d = core.createDrawing({ units: "in" });
  d.paragraph("Sheet Model", { at: [2, 1], height: 0.2 });
  const dxf = core.toDXF(d.build());
  const handle = mtextHandles(dxf).get("Sheet Model");

  const title = withFields(dxf, {
    [handle]: {
      template: "Sheet %<\\_FldIdx 0>%",
      parts: [{ code: "\\AcVar Ctab", evaluation: 63, value: "Model" }],
    },
  });

  const { read, compare } = await fixture("title.dxf", title);
  assert.ok(read.model.entities[0].fieldText);
  await compare("move field", [move(handle)]);
  const copy = await compare("copy field", [{ ...move(handle), kind: "copy" }]);
  // The edit checker refuses copies of field-bearing text.
  assert.doesNotMatch(copy.marked.svg, /data-change="added"/);
  const host = core.createDrawing({ units: "in" });
  host.xref("TB", "title.dwg");
  host.line([0, 0], [3, 2]);

  for (const name of ["First", "Second"])
    host.layout(name, { paper: "ARCH D" }, () => host.insert("TB", [0, 0]));

  const sheet = await fixture(
    "sheets.dxf",
    core.toDXF(host.build()).replace("title.dwg", "title.dxf"),
    { TB: { read } },
  );

  const result = await sheet.compare("dynamic fields", [move(sheet.read.model.entities[0].handle)]);

  for (const { name, svg } of result.normal.layouts) assert.ok(svg.includes("Sheet " + name));
  await sheet.compare("repath", [{ kind: "xref", name: "TB", changes: { path: "new.dxf" } }]);
}

// More field checks than the per-picture budget force a whole redraw.
// A moved line beyond the original frame distinguishes it from a merge.
async function spentFields() {
  const d = core.createDrawing({ units: "in" });
  d.line([0, 0], [4, 4]);

  const parts = Array.from({ length: 64 }, () => ({
    code: "\\AcVar Ctab",
    evaluation: 63,
    value: "x",
  }));

  const slots = parts.map((_, i) => "%<\\_FldIdx " + i + ">%").join("");
  const texts = Array.from({ length: 36 }, (_, i) => i + " " + "x".repeat(parts.length));

  for (const [i, text] of texts.entries()) d.paragraph(text, { at: [0, i], height: 0.2 });
  const initial = core.toDXF(d.build());
  const handles = mtextHandles(initial);

  const specs = Object.fromEntries(
    texts.map((text, i) => [handles.get(text), { template: i + " " + slots, parts }]),
  );

  const { read, compare } = await fixture("budget.dxf", withFields(initial, specs));
  const before = core.readPicture(read, { margin: 0 });
  assert.ok(before.notes.approximate["a field drawn as saved past the picture's limit"] > 0);
  const moved = await compare("exhausted field budget", [move(read.model.entities[0].handle)]);
  assert.match(moved.marked.svg, /data-change="moved"/);
  assert.notEqual(moved.normal.svg.split(">")[0], before.svg.split(">")[0]);
}

async function media() {
  const d = core.createDrawing({ units: "in" });

  const gradient = {
    name: "linear",
    colors: [
      [255, 0, 0],
      [0, 0, 255],
    ],
  };

  d.hatch(
    [
      {
        points: [
          [0, 0],
          [4, 0],
          [4, 2],
          [0, 2],
        ],
      },
    ],
    { gradient },
  );
  d.image("sample.png", [0, 0], { width: 2, pixels: [2, 1] });
  const png = storedPng(2, 1, 3, new Uint8Array([12, 23, 34, 56, 67, 78]));
  writeFileSync(join(dir, "sample.png"), png);
  const images = { "sample.png": Buffer.from(png).toString("base64") };
  const { read, compare } = await fixture("images.dxf", core.toDXF(d.build()), {}, { images });
  const [hatch, image] = read.model.entities.map((e) => e.handle);
  const result = await compare("keep and redraw definitions", [move(image)]);
  assert.match(result.normal.svg, /data:image\/png/);
  assert.match(result.marked.svg, /linearGradient/);
  await compare("remove gradient", [{ kind: "erase", handles: [hatch] }]);
}

async function workshop() {
  const { read, compare } = await fixture(
    "workshop.dwg",
    readFileSync(new URL("../test/workshop.dwg", import.meta.url)),
  );

  const [path, circle, text] = read.model.entities.map((e) => e.handle);
  await compare("mixed", [move(path, text), { kind: "erase", handles: [circle] }]);
  await compare("copies", [
    {
      kind: "copy",
      handles: [path, circle, text],
      transform: { rotate: 25, about: [1, 2], by: [8, 1] },
    },
  ]);
  await compare("erase all", [{ kind: "erase", handles: [text, path, circle] }]);
}

try {
  await drawings();
  await workshop();
  await media();
  await fields();
  await spentFields();
  console.log("Matched", count, "CLI edit previews and change pictures");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
