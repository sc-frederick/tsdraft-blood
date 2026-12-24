// Check the full command, including the process status, diagnostic order and
// what it writes when only part of the user's drawing can be pictured.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as lib from "../src/index.ts";
import { isString } from "../src/guards.ts";
import { readDXFNow } from "../src/read/dxf.ts";
import { brief } from "../cli/src/brief.ts";
import { framed } from "../cli/src/framed.ts";
import { without } from "../cli/src/omit.ts";
import { dimensionWarnings, intentWarnings, textWarnings } from "../cli/src/worker/diagnostics.ts";
import { drawingDiagnostics, drawingPictures } from "../cli/src/worker/drawing-set.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
const cwd = mkdtempSync(join(tmpdir(), "review drawings "));

const save = (file, value) =>
  writeFileSync(join(cwd, file), isString(value) ? value : JSON.stringify(value));

const plain = (input) => JSON.parse(JSON.stringify(input));

function command(args, status) {
  const run = spawnSync(binary, ["render", "--json", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, PATH: "" },
    maxBuffer: 64 << 20,
  });

  if (run.error) throw run.error;
  assert.equal(run.signal, null);
  assert.equal(run.status, status, args.join(" ") + " " + run.stderr + run.stdout.slice(0, 240));

  if (status === 1) {
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /tsdraft-blood/);

    return;
  }

  return JSON.parse(run.stdout);
}

function inspect() {
  const d = lib.createDrawing({ units: "in" });
  d.rect([40, 40], 20, 20, { id: "LOT" });
  d.rect([41, 41], 4, 4, { id: "SHED" });
  d.text([1, 1], "MAIN", { height: 0.3 });
  d.text([1, 1], "COPY", { height: 0.05 });
  d.layer("Guide", { plot: false }, () => d.text([1, 1], "NP", { height: 0.1 }));
  d.leaderStyle({ name: "L", textHeight: 0.2, arrowSize: 0.12, landing: 0.2, gap: 0.05 });
  d.leader("NOTE", { style: "L", at: [20, 20], to: [[15, 14]] });
  const drawing = plain(d.build());
  const intent = { setbacks: [{ property: "LOT", footprints: ["SHED"], distance: 5 }] };
  const other = lib.createDrawing({ units: "in" });
  other.text([1, 1], "EXISTING", { height: 0.3 });
  const dxf = lib.toDXF(other.build());
  const read = readDXFNow(dxf, { geometry: true });
  save("check.json", drawing);
  save("over.dxf", dxf);
  save("over.json", read);
  save("intent.json", intent);
  save(
    "standard.json",
    lib.defineStandard({ id: "review", version: "1", extends: lib.BUILT_IN_STANDARD }),
  );
  const found = drawingDiagnostics(lib, drawing, {}, lib.lint(drawing));

  const base = [
    "check.json",
    "--intent",
    "intent.json",
    "--leader-layers",
    "Guide,Columns",
    "--ratio",
    "1",
  ];

  for (const suffix of [
    [],
    ["--over", "over.dxf"],
    ["--over", "over.json", "--over-skip", "0", "--draw-no-plot"],
  ]) {
    const skip = suffix.includes("--over-skip");
    const drawNoPlot = suffix.includes("--draw-no-plot");

    const expected = [
      ...found,
      ...textWarnings(lib, drawing, {}, drawNoPlot, {
        scale: { ratio: 1, units: drawing.units },
        leaderLayers: ["Guide", "Columns"],
        checkLeaderTips: true,
        checkTextSize: true,
        ...(suffix.length > 0 && { over: { read, ...(skip && { skipLayers: ["0"] }) } }),
      }),
      ...dimensionWarnings(lib, drawing, {}, drawNoPlot),
      ...intentWarnings(lib, drawing, intent),
    ];

    const report = command([...base, ...suffix], 0);
    assert.deepEqual(report.diagnostics, plain(expected));
    assert.ok(expected.some((w) => w.rule === "leader-tip-off-target"));
    assert.ok(expected.some((w) => w.kind === "polyline"));
    assert.equal(report.drawing.counts.warnings, expected.length);
    assert.equal(
      expected.some((w) => w.overHandle),
      suffix.length > 0 && !skip,
    );
  }

  // A reference for a check cannot be a destination even when the caller
  // gives it a different relative spelling.
  for (const extra of [
    ["--ratio", "0"],
    ["--ratio", "1e999"],
    ["--over-skip", "0"],
    ["--discipline", "x"],
    ["--over", "check.json"],
    ["--over", "over.dxf", "--dxf", "./over.dxf"],
    ["--intent", "intent.json", "--dwg", "./intent.json"],
    ["--standard", "standard.json", "--dxf", "./standard.json"],
  ])
    command(["check.json", ...extra], 1);
  assert.equal(readFileSync(join(cwd, "over.dxf"), "utf8"), dxf);
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, "intent.json"), "utf8")), intent);
}

function refused() {
  const view = { layer: "0", corner: [1, 1], width: 10, height: 8, center: [5, 0], ratio: 12 };
  const line = { kind: "line", layer: "0", from: [0, 0], to: [10, 0] };

  const drawing = {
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

  save("repair.json", drawing);
  save("prior.dxf", "preserve");
  save("prior.dwg", "preserve");

  const args = [
    "repair.json",
    "--out",
    "partial",
    "--pdf",
    "--drawing-json",
    "--dwg",
    "prior.dwg",
    "--dxf",
    "prior.dxf",
  ];

  const result = command(args, 2);
  const { outputs, diagnostics, drawing: summary } = result;
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.code, 2);
  assert.equal(result.error, null);
  const found = lib.lint(drawing);

  const omitted = [
    ...new Set(found.filter((d) => d.severity === "error").map((d) => d.item)),
  ].sort();

  assert.deepEqual(summary.omitted, omitted);
  const shown = without(drawing, new Set(omitted));
  assert.deepEqual(diagnostics, plain(drawingDiagnostics(lib, shown, {}, found)));
  assert.equal(summary.counts.entities, 3);
  assert.equal(summary.counts.layouts, 3);
  assert.equal(summary.counts.errors, found.filter((d) => d.severity === "error").length);
  const pictures = drawingPictures(lib, shown, {}, true);
  const svg = readFileSync(outputs.svg, "utf8");
  assert.equal(svg, framed(pictures.model).svg);
  assert.match(svg, /data-entity="2"/);
  assert.equal(outputs.layouts.length, 1);
  const [sheet] = outputs.layouts;
  assert.equal(sheet.name, "Kept");
  assert.equal(readFileSync(sheet.svg, "utf8"), pictures.layouts[0].svg);
  assert.equal(sheet.pdf, null);
  assert.match(outputs.pdfError, /left out/);
  assert.equal(sheet.pdfError, outputs.pdfError);
  assert.equal(outputs.pdf, null);
  assert.deepEqual(readdirSync(join(cwd, "partial")).sort(), [
    "repair.layout-Kept.svg",
    "repair.svg",
  ]);

  for (const key of ["drawingJson", "dxf", "dwg"]) {
    assert.equal(outputs[key], null);
    assert.match(outputs[key + "Error"], /build reported errors/);
  }

  const short = command([...args, "--brief"], 2);
  assert.deepEqual(short, { ...brief(result, 2, cwd), ms: short.ms, dwgError: outputs.dwgError });
  assert.equal(readFileSync(join(cwd, "prior.dxf"), "utf8"), "preserve");
  assert.equal(readFileSync(join(cwd, "prior.dwg"), "utf8"), "preserve");
}

try {
  inspect();
  refused();
  console.log("Standalone review, protected sources, error recovery and export refusals matched.");
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
