// Start the installed-style executable from an unrelated directory. Node
// supplies the reference results only, never the drawing worker or rasterizer.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import * as lib from "../src/index.ts";
import { brief } from "../cli/src/brief.ts";
import { sizesFromReport } from "../cli/src/docs.ts";
import { framed } from "../cli/src/framed.ts";
import { layoutFile } from "../cli/src/sheet-names.ts";
import { drawingSummaries } from "../cli/src/worker/drawing-set.ts";
import { textSizes } from "../cli/src/worker/summaries.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
const cwd = mkdtempSync(join(tmpdir(), "render set "));
const here = (...values) => join(cwd, ...values);

function run(args, input = "", fails = false, path = "") {
  const { status, stderr, stdout, signal } = spawnSync(binary, args, {
    cwd,
    input,
    encoding: "utf8",
    env: { ...process.env, PATH: path },
    maxBuffer: 64 * 1024 * 1024,
  });

  assert.equal(signal, null, args.join(" "));

  if (fails) {
    assert.ok(status === 1 || status === 2, args.join(" "));
    assert.equal(stdout, "");
    assert.match(stderr, /tsdraft-blood/);

    return;
  }

  assert.equal(status, 0, args.join(" ") + " " + stderr);

  return stdout;
}

function render(args, input) {
  return JSON.parse(run(["render", "--json", ...args], input));
}

function compare(path, bytes) {
  const got = readFileSync(path);
  const expected = Buffer.from(bytes);
  assert.ok(
    got.equals(expected),
    basename(path) + " differs (" + got.length + " vs " + expected.length + " bytes)",
  );
}

function sample() {
  const d = lib.createDrawing({ units: "in" });
  d.layer("outline", { color: 3 }, () => d.rect([2, 3], 12, 5));
  d.layout("Café", { paper: "ANSI A" }, () => d.line([1, 2], [4, 5]));
  d.layout("Cafè", { paper: "ANSI A" }, () => d.circle([6, 5], 0.5));
  d.layout("空白", { paper: "ANSI B" }, () => {});

  return d.build();
}

function authored() {
  const drawing = sample();
  const text = lib.toJSON(drawing);
  const name = "Small example";
  const file = name + ".json";
  writeFileSync(here(file), text);

  const args = [
    file,
    "--out",
    "all outputs",
    "--pdf",
    "--drawing-json",
    "--dxf",
    "out.dxf",
    "--dwg",
    "sub/out.dwg",
  ];

  const report = render(args);
  const { drawing: summary, outputs } = report;
  assert.equal(report.ok, true);
  assert.equal(report.schema, 3);
  assert.equal(report.file, here(file));
  assert.equal(report.error, null);
  assert.ok(Number.isFinite(Date.parse(report.finishedAt)));
  assert.equal(summary.counts.entities, drawing.entities.length);
  const { min, max, svg } = framed(lib.toSVG(drawing, { margin: 0 }));
  assert.deepEqual(summary.extents, { min, max });
  compare(outputs.svg, svg);
  compare(outputs.drawingJson, text);
  compare(outputs.dxf, lib.toDXF(drawing));
  compare(outputs.dwg, lib.toDWG(drawing));
  const rows = drawingSummaries(lib, drawing);

  for (const [key, value] of Object.entries(rows))
    assert.deepEqual(summary[key], JSON.parse(JSON.stringify(value)), key);
  assert.deepEqual(
    summary.textSizes,
    textSizes(lib, drawing.units, rows.layouts, undefined, "in", 3 / 32, undefined),
  );
  const pages = [];
  const taken = new Set();
  assert.equal(outputs.layouts.length, 3);

  for (const [i, layout] of drawing.layouts.entries()) {
    const page = lib.toSVG(drawing, { layout: layout.name });
    const made = outputs.layouts[i];
    const stem = layoutFile(name, layout.name, taken);
    assert.equal(made.name, layout.name);
    assert.equal(made.svg, here("all outputs", stem + ".svg"));
    assert.equal(made.pdf, here("all outputs", stem + ".pdf"));
    assert.equal(!!made.blank, i === 2);
    compare(made.svg, page);
    compare(made.pdf, lib.svgToPDF([page]));
    pages.push(page);
  }

  compare(outputs.pdf, lib.svgToPDF(pages));
  const reportName = here("complete.json");
  writeFileSync(reportName, JSON.stringify(report));
  const table = sizesFromReport(reportName);
  assert.ok(table?.includes("0.09375"));
  assert.equal(run(["docs", "text-sizes", reportName]), table);
  assert.equal(run(["docs", "text-sizes", "-"], JSON.stringify(report)), table);
  const short = render([...args, "--brief"]);
  const expected = brief(report, 0, cwd);
  assert.deepEqual(short, { ...expected, ms: short.ms, dwg: "sub/out.dwg" });

  for (const layout of [undefined, "Café"]) {
    const view = [1, 2, 7, 8];

    const result = render(
      ["--out", "clipped", "-", "--view", view.join(","), ...(layout ? ["--layout", layout] : [])],
      text,
    );

    assert.equal(result.outputs.layouts.length, 0);
    assert.equal(result.outputs.svg, null);
    assert.equal(result.outputs.view.layout, layout ?? null);
    assert.deepEqual(result.outputs.view.box, { min: [1, 2], max: [7, 8] });
    compare(result.outputs.view.svg, lib.toSVG(drawing, { view, ...(layout && { layout }) }));
  }

  // Every destination is checked before publishing the first picture.
  const unique = here("untouched");
  const dest = here("copy.dxf");
  writeFileSync(dest, "unchanged");
  symlinkSync(dest, here("link.dxf"));

  for (const bad of [
    ["--dwg", file],
    ["--dxf", "link.dxf"],
    ["--dxf", "copy.dxf", "--dwg", "./copy.dxf"],
    ["--dxf", join(unique, name + ".svg")],
    ["--view", "0,0,0,1"],
    ["--layout", "Café"],
    ["--view", "1,2,3,4", "--pdf"],
    ["--width", "0"],
    ["--input", "ts"],
    ["--compress"],
  ])
    run(["render", "--json", file, "--out", unique, ...bad], "", true);

  run(["render", "-", "--xrefs", "-", "--out", unique], text, true);
  run(["render", "-", "--out", unique], "{}", true);
  assert.equal(existsSync(unique), false);
  compare(dest, "unchanged");
  compare(here(file), text);

  const d = lib.createDrawing({ dxf: "R12" });
  d.line([0, 0], [1, 1]);
  const simple = d.build();
  const r12 = render(["-", "--dxf", "simple.dxf"], lib.toJSON(simple));
  compare(r12.outputs.dxf, lib.toDXF(simple));
  run(["render", "-", "--out", unique, "--pdf"], lib.toJSON(simple), true);
  assert.equal(existsSync(unique), false);
}

function completeSet() {
  const border = lib.toJSON(xrefs["TB-ARCHD"]);
  writeFileSync(here("refs.json"), '{"TB-ARCHD":' + border + "}");
  const model = lib.toJSON(permit);
  writeFileSync(here("permit.json"), model);

  const report = render([
    "--xrefs",
    "refs.json",
    "--out",
    "permit",
    "--compress",
    "--pdf",
    "permit.json",
  ]);

  assert.equal(report.ok, true);
  assert.equal(report.drawing.counts.entities, permit.entities.length);
  assert.equal(report.outputs.layouts.length, 15);
  assert.equal(readdirSync(here("permit")).length, 32);
  compare(report.outputs.svg, framed(lib.toSVG(permit, { margin: 0, xrefs })).svg);

  for (const sheet of report.outputs.layouts) {
    compare(sheet.svg, lib.toSVG(permit, { layout: sheet.name, xrefs }));
    assert.match(readFileSync(sheet.pdf, "latin1"), /^%PDF-1\.7/);
  }

  const built = spawnSync(binary, ["plot", "--xrefs", "refs.json", "--compress", "permit.json"], {
    cwd,
    maxBuffer: 4 * 1024 * 1024,
  });

  assert.equal(built.status, 0);
  compare(report.outputs.pdf, built.stdout);
  const module = resolve(import.meta.dirname, "../examples/plan-set/set.ts");

  const loaded = JSON.parse(
    run(
      ["render", module, "--input", "module", "--out", "from-module", "--pdf", "--compress"],
      "",
      false,
      dirname(process.execPath),
    ),
  );

  assert.deepEqual(loaded.drawing, report.drawing);

  for (const kind of ["svg", "pdf"]) {
    compare(loaded.outputs[kind], readFileSync(report.outputs[kind]));

    for (const [index, layout] of report.outputs.layouts.entries()) {
      const page = loaded.outputs.layouts[index];
      assert.equal(page.name, layout.name);
      compare(page[kind], readFileSync(layout[kind]));
    }
  }
}

try {
  authored();
  completeSet();
  console.log(
    "Standalone authored render matched model and sheet SVGs, plots, CAD, paths, views and reports.",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
