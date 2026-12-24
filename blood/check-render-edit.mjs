// Compare the standalone command's report and every published file with
// the edit worker. Only the worker can look up attachments beside its input.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import * as lib from "../src/index.ts";
import { storedPng } from "../src/raster.ts";
import { preview } from "../cli/src/worker/preview.ts";
import { layoutFile } from "../cli/src/sheet-names.ts";
import { unsearched } from "./unsearched.mjs";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { BORDER, BORDER_PATH } from "../examples/plan-set/lib/frame.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const cwd = mkdtempSync(join(tmpdir(), "render edits "));
const here = (...parts) => join(cwd, ...parts);

process.env.XDG_CACHE_HOME = cwd;

const plain = (value) => JSON.parse(JSON.stringify(value));
const move = (...handles) => ({ kind: "move", handles, transform: { by: [2, -1] } });
const erase = (...handles) => ({ kind: "erase", handles });
let cases = 0;
let files = 0;

function invoke(args) {
  const result = spawnSync(binary, ["render", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PATH: "" },
    maxBuffer: 64 * 1024 * 1024,
  });

  assert.ifError(result.error);
  assert.equal(result.signal, null, args.join(" "));

  return result;
}

function checkOutputs(label, outputs, expected, dir, root, view, pdf) {
  const written = new Set();

  function compare(path, name, data) {
    assert.equal(path, join(dir, name), label + " path");
    assert.ok(!written.has(name), label + " duplicate " + name);
    written.add(name);
    const actual = readFileSync(path);
    const wanted = Buffer.from(data);

    if (!actual.equals(wanted)) {
      let i = 0;

      while (actual[i] === wanted[i]) i++;
      assert.fail(
        label +
          " " +
          name +
          " differs at byte " +
          i +
          " (" +
          actual.length +
          " vs " +
          wanted.length +
          " bytes)",
      );
    }

    files++;
  }

  if (view) {
    const [x0, y0, x1, y1] = view.box;
    assert.equal(outputs.svg, null);
    assert.equal(outputs.view.layout, expected.view.layout);
    assert.deepEqual(outputs.view.box, { min: [x0, y0], max: [x1, y1] });
    compare(outputs.view.svg, root + ".view.svg", expected.view.svg);
  } else {
    assert.equal(outputs.view, null);
    compare(outputs.svg, root + ".svg", expected.svg);
  }

  const taken = new Set();
  const stems = expected.layouts.map((sheet) => layoutFile(root, sheet.name, taken));

  function sheets(got, wanted, suffix) {
    assert.deepEqual(
      got.map((l) => l.name),
      wanted.map((l) => l.name),
      label + " layout order",
    );

    for (const [i, sheet] of wanted.entries()) {
      compare(got[i].svg, stems[i] + suffix + ".svg", sheet.svg);

      if (!suffix) {
        if (pdf) compare(got[i].pdf, stems[i] + ".pdf", lib.svgToPDF([sheet.svg]));
        else assert.equal(got[i].pdf, null);
      }
    }
  }

  sheets(outputs.layouts, expected.layouts, "");

  if (pdf) compare(outputs.pdf, root + ".pdf", lib.svgToPDF(expected.layouts.map((l) => l.svg)));
  else assert.equal(outputs.pdf, null);

  if (expected.changes) {
    compare(outputs.changes.svg, root + ".changes.svg", expected.changes.svg);
    sheets(outputs.changes.layouts, expected.changes.layouts, ".changes");
  } else assert.equal(outputs.changes, null, label + " has no changes picture");
  assert.deepEqual(readdirSync(dir).sort(), [...written].sort(), label + " output files");
}

async function fixture(file, bytes) {
  const source = here(file);
  writeFileSync(source, bytes);
  const reader = file.endsWith(".dwg") ? lib.readDWG : lib.readDXF;
  const read = await reader(bytes, { geometry: true, olePictures: true });
  const header = { name: "R1", file, sha256: read.sha256 };
  const plan = (...statements) => ({ ...header, format: 0, statements });

  async function compare(name, edit, options = {}) {
    const {
      changes = false,
      drawNoPlot = false,
      view,
      pdf = false,
      snapshot,
      refs,
      assets,
      defaultOut,
    } = options;

    const label = file + " " + name;
    const id = ++cases;

    const expected = await preview({
      id,
      type: "preview",
      cwd,
      width: 1600,
      changes,
      drawNoPlot,
      view,
      plan: { source, root: cwd, edit, calls: [], fontFiles: [], sheets: [] },
    });

    assert.ok(expected.ok, label + " " + JSON.stringify(expected.diagnostics));
    const input = snapshot ? "snapshot.json" : file;
    const destination = defaultOut ? "out" : "output " + id;
    const args = [input, "--edit", "plan.json"];

    if (snapshot) {
      args.push("--input", "read");
      writeFileSync(here(input), JSON.stringify(read));
    }

    if (!defaultOut) args.push("--out", destination);

    if (changes) args.push("--changes");

    if (pdf) args.push("--pdf");

    if (drawNoPlot) args.push("--draw-no-plot");

    if (view) {
      args.push("--view", view.box.join(","));

      if (view.layout) args.push("--layout", view.layout);
    }

    for (const [flag, data] of [
      ["xrefs", refs],
      ["assets", assets],
    ]) {
      if (!data) continue;
      const path = flag + ".json";
      writeFileSync(here(path), JSON.stringify(data));
      args.push("--" + flag, path);
    }

    const text = JSON.stringify(edit);
    writeFileSync(here("plan.json"), text);
    const { status, stdout, stderr } = invoke(args);
    const code = expected.drawing.counts.errors > 0 ? 2 : 0;
    assert.equal(status, code, label + " " + stderr + stdout.slice(0, 250));
    const report = JSON.parse(stdout);
    assert.equal(report.schema, 3);
    assert.equal(report.code, code);
    assert.equal(report.ok, true);
    assert.equal(report.error, null);
    assert.equal(report.file, here(input));
    assert.deepEqual(
      report.edit,
      plain({ ...expected.edit, source: here(input) }),
      label + " statements",
    );
    const found = refs ? expected.diagnostics : unsearched(expected.diagnostics, read.xrefs.length);
    assert.deepEqual(report.diagnostics, plain(found), label + " diagnostics");
    assert.deepEqual(report.drawing, plain(expected.drawing), label + " drawing");
    checkOutputs(label, report.outputs, expected, here(destination), parse(input).name, view, pdf);
    assert.equal(readFileSync(here("plan.json"), "utf8"), text);
    assert.ok(readFileSync(source).equals(Buffer.from(bytes)));

    return report;
  }

  return { source, read, header, plan, compare };
}

async function basic() {
  const d = lib.createDrawing({ units: "in" });
  d.line([0, 0], [8, 4]);
  d.circle([3, 1], 1);
  d.text([4, 3], "EXISTING", { height: 0.2 });
  d.layer("Guide", { plot: false }, () => d.line([1, 2], [6, 1]));

  for (const name of ["Café", "Cafè"]) {
    d.layout(name, { paper: "ANSI A" }, (s) => {
      s.viewport([1, 1], 6, 4, { center: [4, 3], ratio: 0.5 });
      d.line([1, 6], [5, 6]);
    });
  }

  d.layout("Blank", { paper: "ANSI B" }, () => {});
  const drawing = d.build();

  for (const ext of ["dxf", "dwg"]) {
    const { read, header, plan, compare } = await fixture(
      "sample-" + ext + "." + ext,
      ext === "dxf" ? lib.toDXF(drawing) : lib.toDWG(drawing),
    );

    const [line, circle, , guide] = read.model.entities.map((e) => e.handle);
    const sheet = read.layouts.find((l) => l.name === "Café");
    const paper = sheet.entities[0].handle;
    const mixed = plan(move(line, paper), erase(circle));

    const result = await compare("mixed", mixed, {
      changes: true,
      pdf: true,
      defaultOut: ext === "dxf",
    });

    assert.equal(result.code, 0);
    assert.equal(result.edit.moved, 2);
    assert.equal(result.edit.erased, 1);

    const add = lib
      .editDrawing(header, (e) => {
        e.model((m) => m.layer("0", () => m.text([4, 3], "ADDED", { height: 0.2 })));
        e.layout("Blank", (m) => m.layer("0", () => m.circle([2, 3], 0.5)));
      })
      .build(read);

    const added = await compare("additions", add, { changes: true });
    assert.ok(added.diagnostics.some((d) => d.rule === "text-overlaps-text"));
    await compare(
      "paper",
      plan(
        { kind: "viewport", handle: sheet.viewports[0].handle, changes: { width: 5 } },
        move(paper),
      ),
      { changes: true },
    );
    // A plan describes its original file. The explicit snapshot is the
    // source even when no such path exists beside the plan.
    await compare(
      "snapshot",
      { ...plan(move(guide)), file: "absent." + ext },
      {
        snapshot: true,
        drawNoPlot: true,
      },
    );
    await compare("model view", mixed, { view: { box: [1, 1, 9, 6] } });
    await compare("layout view", mixed, { view: { box: [0, 0, 9, 7], layout: sheet.name } });
    const stale = await compare("stale", { ...mixed, sha256: "0".repeat(64) }, { changes: true });
    assert.equal(stale.code, 2);
    assert.equal(stale.edit.applied, false);
    assert.ok(stale.diagnostics.some((d) => d.rule === "edit-hash"));

    const missing = await compare("unknown handle", plan(move(line), erase("DEADBEEF")), {
      changes: true,
    });

    assert.equal(missing.code, 2);
    assert.equal(missing.edit.moved, 1);
    assert.ok(missing.diagnostics.some((d) => d.rule === "edit-missing"));
  }
}

async function suppliedFiles() {
  const under = lib.createDrawing();
  under.line([1, 2], [6, 7]);
  const border = lib.toDWG(under.build());
  const png = storedPng(2, 1, 3, new Uint8Array([33, 44, 55, 66, 77, 88]));
  const d = lib.createDrawing();
  d.line([0, 0], [5, 6]);
  d.image("tile.png", [0, 1], { width: 3, pixels: [2, 1] });
  d.xref("Base", "base.dwg");
  d.insert("Base", [1, 2]);
  const { read, plan, compare } = await fixture("host.dxf", lib.toDXF(d.build()));
  const edit = plan(move(read.model.entities[0].handle));
  const absent = await compare("no maps", edit);
  writeFileSync(here("tile.png"), png);
  writeFileSync(here("base.dwg"), border);
  // Leave both neighbors in place. Repeating the render without maps
  // must keep the missing-file diagnostics and picture until maps arrive.
  const second = invoke(["host.dxf", "--edit", "plan.json", "--out", "neighbors"]);
  assert.equal(second.status, absent.code, second.stderr);
  const without = JSON.parse(second.stdout);
  assert.deepEqual(without.diagnostics, absent.diagnostics);
  assert.deepEqual(readFileSync(without.outputs.svg), readFileSync(absent.outputs.svg));

  const maps = {
    refs: { Base: { read: await lib.readDWG(border, { geometry: true }) } },
    assets: { images: { "tile.png": Buffer.from(png).toString("base64") } },
  };

  const attached = await compare("explicit maps", edit, { ...maps, changes: true });
  assert.match(readFileSync(attached.outputs.svg, "utf8"), /data:image\/png/);

  const repath = await compare(
    "repath",
    plan({ kind: "xref", name: "Base", changes: { path: "other.dwg" } }),
    { ...maps, changes: true },
  );

  assert.equal(repath.outputs.changes, null);
  assert.ok(repath.diagnostics.some((d) => d.rule === "edit-xref"));
}

async function planSet() {
  const border = lib.toDWG(xrefs[BORDER]);
  mkdirSync(dirname(here(BORDER_PATH)), { recursive: true });
  writeFileSync(here(BORDER_PATH), border);
  const refs = { [BORDER]: { read: await lib.readDWG(border, { geometry: true }) } };
  const { read, plan, compare } = await fixture("Permit.dxf", lib.toDXF(permit));
  const line = read.model.entities.find((e) => e.kind === "line" && e.handle);
  const result = await compare("permit set", plan(move(line.handle)), { refs, changes: true });
  assert.equal(result.outputs.layouts.length, 15);
  assert.equal(result.edit.moved, 1);
}

// The preview draws the file as it was before the edit, so toSVG refuses one that walks too much
// even where the edit takes that out or a view leaves it out.
async function tooMuch() {
  const drawing = lib.createDrawing({ units: "in" }).build();
  const line = { kind: "line", layer: "0", from: [0, 0], to: [1, 1] };
  const insert = (block) => ({ kind: "insert", block, at: [0, 0], layer: "0" });

  const blocks = [
    { name: "Fill", base: [0, 0], entities: Array(1000).fill({ ...line, layer: "Hidden" }) },
    { name: "Many", base: [0, 0], entities: Array(2100).fill(insert("Fill")) },
  ];

  const { source, read, plan } = await fixture(
    "Many.dxf",
    lib.toDXF({
      ...drawing,
      layers: [...drawing.layers, { name: "Hidden", color: 1, off: true }],
      blocks,
      entities: [insert("Many"), line],
    }),
  );

  const first = read.model.entities.find((e) => e.kind === "insert");
  const shown = { kind: "layer", name: "0", changes: { color: 3 } };
  writeFileSync(here("plan.json"), JSON.stringify(plan(erase(first.handle), shown)));

  for (const view of [undefined, { box: [0, 0, 2, 2] }]) {
    const label = view ? "view past the limit" : "original past the limit";

    await assert.rejects(
      preview({
        id: ++cases,
        type: "preview",
        cwd,
        width: 1600,
        changes: false,
        drawNoPlot: false,
        view,
        plan: {
          source,
          root: cwd,
          edit: JSON.parse(readFileSync(here("plan.json"), "utf8")),
          calls: [],
          fontFiles: [],
          sheets: [],
        },
      }),
      /The picture walks more than toSVG does for one/,
      label,
    );

    const args = ["Many.dxf", "--edit", "plan.json", "--out", "past"];
    const result = invoke(view ? [...args, "--view", view.box.join(",")] : args);
    assert.notEqual(result.status, 0, label);
    assert.match(result.stderr, /walks more than toSVG/, label);
    assert.equal(existsSync(here("past")), false, label);
  }
}

try {
  await basic();
  await suppliedFiles();
  await planSet();
  await tooMuch();
  const target = here("invalid");
  writeFileSync(here("bad.json"), "{");

  for (const args of [
    ["sample-dxf.dxf", "--edit", "bad.json"],
    ["sample-dwg.dwg", "--changes"],
    ["snapshot.json", "--input", "json", "--edit", "plan.json"],
  ]) {
    const bad = invoke([...args, "--out", target]);
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /tsdraft-blood/);
    assert.equal(bad.stdout, "");
    assert.equal(existsSync(target), false);
  }

  console.log("Matched", cases, "standalone edit previews and", files, "files");
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
