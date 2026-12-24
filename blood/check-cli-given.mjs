// Compare the installed command with the worker, including the different
// uses of a refused drawing in the pictures and the xref listing.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as lib from "../src/index.ts";
import { framed } from "../cli/src/framed.ts";
import { dimensionWarnings, textWarnings } from "../cli/src/worker/diagnostics.ts";
import { drawingDiagnostics, drawingPictures } from "../cli/src/worker/drawing-set.ts";
import {
  drawnOf,
  exportedXrefs,
  givenDrawings,
  givenErrors,
  notXrefs,
  standardSummary,
  titleBlockPreviews,
} from "../cli/src/worker/exports.ts";
import { xrefSummaries } from "../cli/src/worker/summaries.ts";

function model(...names) {
  const d = lib.createDrawing({ units: "in" });
  d.layer("Outline", { color: 2 }, () => d.line([0, 0], [2, 4]));

  for (const [index, name] of names.entries()) {
    d.xref(name, name + ".dwg", { attach: index === 0 }).insert(name, [index * 4, 0]);
  }

  return d.build();
}

function border(layer) {
  const b = lib.createDrawing({ units: "in" });
  b.layer(layer, { color: 1 }, () => b.rect([0.5, 0.5], 35, 23));

  return b.build();
}

function previewCases(check, invalid) {
  const standard = lib.defineStandard({
    id: "firm",
    version: "1",
    extends: lib.BUILT_IN_STANDARD,
    defaultSheetFormat: "firm",
    titleBlocks: {
      firm: {
        paper: "ARCH D",
        xref: { name: "BORDER", path: "border.dwg" },
        preview: border("PREVIEW"),
        layer: "G-ANNO-TTLB",
        drawingArea: [0.5, 0.5, 35.5, 23.5],
        fields: {},
      },
    },
    sheetFormats: { firm: { paper: "ARCH D", titleBlock: "firm" } },
  });

  const d = lib.createDrawing({ units: "ft", standard });
  d.layout("A-101", (sheet) => sheet.titleBlock());
  const drawing = d.build();
  check("title preview", drawing, {}, { standard });
  check(
    "title preview alongside a named drawing",
    { ...drawing, xrefs: [...drawing.xrefs, { name: "Logo", path: "logo.dwg" }] },
    { Logo: model() },
    { standard },
  );
  check("explicit border", drawing, { border: border("FILE") }, { standard });
  check("refused border replaces preview", drawing, { border: invalid }, { standard });
  check(
    "stale standard offers no preview",
    drawing,
    {},
    { standard: { ...standard, hash: "bad" } },
  );
}

export function givenCases(compare) {
  // Read fresh JSON on both sides, so shared JS identities in the test data
  // cannot be mistaken for circular attachments.
  function check(label, host, supplied, options = {}, aliases = supplied) {
    const [drawing, refs, settings, byName] = JSON.parse(
      JSON.stringify([host, supplied, options, aliases]),
    );

    const problem = notXrefs({ xrefs: refs });

    if (problem) {
      compare({ label, drawing, refs, settings, problem });

      return;
    }

    const exported = exportedXrefs(lib, drawing, byName);
    const found = lib.lint(drawing, { ...settings, xrefs: exported });
    const { standard } = settings;

    const accepted =
      standard && !found.some((d) => d.rule === "standard" && d.severity === "error");

    const given = givenDrawings(
      lib,
      drawing,
      exported,
      accepted ? titleBlockPreviews(standard) : [],
    );

    const drawn = drawnOf(given);
    const diagnostics = [...found, ...givenErrors(given, [])];
    compare({
      label,
      drawing,
      refs,
      settings,
      drawn,
      diagnostics,
      standard: standardSummary(standard, standard !== undefined),
      xrefs: xrefSummaries(lib, drawing, given),
    });
  }

  const host = model("Base");
  const good = model();

  const bad = {
    ...good,
    units: "ft",
    entities: [{ ...good.entities[0], layer: "Missing", id: "child" }],
  };

  const branch = model("Plan", "Survey");
  const nested = { drawing: branch, xrefs: { PLAN: good, plan: bad, survey: bad } };
  check("first host key", host, { base: good, BASE: bad, unused: bad });
  check("named overrides stored path", host, { "Base.dwg": bad, BASE: good });
  check("stored path", host, { "Base.dwg": good }, {}, { Base: good });
  check(
    "stored attachment path",
    host,
    { Base: { drawing: branch, xrefs: { "Plan.dwg": good } } },
    {},
    { Base: { drawing: branch, xrefs: { Plan: good } } },
  );
  check("rejected child with units", host, { Base: bad });
  check("attachment and overlay", host, { Base: nested });
  check("nested attachment", host, {
    Base: { drawing: branch, xrefs: { PLAN: { drawing: branch, xrefs: { Plan: good } } } },
  });
  check("warning alone still drawn", host, { Base: { ...branch, entities: good.entities } });
  check("refusal stops descent", host, {
    Base: { drawing: { ...branch, entities: bad.entities }, xrefs: { Plan: bad } },
  });
  check("multiple given errors", model("Base", "Next"), { next: nested, base: bad });
  check("invalid wrapper assets", host, { Base: { drawing: good, images: false } });
  const many = Object.fromEntries(Array.from({ length: 4096 }, (_, i) => ["unused" + i, good]));
  check("lookup cap also removes earlier attachments", host, {
    Base: { drawing: branch, xrefs: { Plan: bad, ...many } },
  });
  let deep = good;

  for (let i = 0; i < 17; i++) deep = { drawing: branch, xrefs: { Plan: deep } };
  check("attachment depth limit", host, { Base: deep });
  check("unused malformed export", host, { unused: { drawing: good, xrefs: { bad: false } } });
  check("malformed nested map", host, { base: { drawing: good, xrefs: [] } });

  const standard = lib.defineStandard({
    id: "office",
    version: "1",
    paperUnits: "in",
    minTextHeight: 0.1,
    sheetFiles: "sheet-per-file",
    disciplines: { A: { title: "Architectural" } },
    layers: { Outline: { color: 2, byDiscipline: { A: { color: 3 } } } },
  });

  check("discipline and xrefs", host, { base: nested }, { standard, discipline: "A" });
  check("malformed provenance", host, {}, { standard: { ...standard, chain: [null] } });
  check("stale hash", host, { base: nested }, { standard: { ...standard, minTextHeight: 0.2 } });
  previewCases(check, bad);
}

function checkCommand(binary, cwd) {
  let count = 0;

  const save = (name, value) => {
    const file = join(cwd, name + ".json");
    writeFileSync(file, JSON.stringify(value));

    return file;
  };

  givenCases(({ label, drawing, refs, settings, problem, drawn, diagnostics, standard, xrefs }) => {
    const out = join(cwd, String(++count));
    const args = ["render", "--json", save("saved", drawing), "--out", out, "--xrefs", save("given", refs)];

    if (settings.standard) args.push("--standard", save("standard", settings.standard));

    if (settings.discipline) args.push("--discipline", settings.discipline);

    const run = spawnSync(binary, args, {
      cwd,
      encoding: "utf8",
      env: { ...process.env, PATH: "" },
    });

    if (run.error) throw run.error;
    assert.equal(run.signal, null, label);

    if (problem) {
      assert.notEqual(run.status, 0, label);
      assert.equal(run.stdout, "", label);
      assert.ok(run.stderr.includes(problem), label + " " + run.stderr);

      return;
    }

    assert.ok(run.stdout, label + " " + run.stderr);
    const result = JSON.parse(run.stdout);
    assert.equal(result.schema, 3, label);

    const expected = [
      ...drawingDiagnostics(lib, drawing, drawn, diagnostics),
      ...textWarnings(lib, drawing, drawn, false, {
        checkLeaderTips: true,
        checkTextSize: settings.standard === undefined,
      }),
      ...dimensionWarnings(lib, drawing, drawn, false),
    ];

    const errors = expected.filter((d) => d.severity === "error").length;
    assert.equal(run.status, errors > 0 ? 2 : 0, label);
    assert.equal(result.code, run.status, label);
    assert.equal(result.error, null, label);
    assert.equal(result.drawing.counts.errors, errors, label);
    assert.equal(result.drawing.counts.warnings, expected.length - errors, label);
    assert.deepEqual(result.diagnostics, JSON.parse(JSON.stringify(expected)), label);
    assert.deepEqual(result.drawing.xrefs, xrefs, label);
    assert.deepEqual(result.drawing.standard, standard, label);
    const pictures = drawingPictures(lib, drawing, { xrefs: drawn }, true);
    assert.equal(readFileSync(result.outputs.svg, "utf8"), framed(pictures.model).svg, label);
    assert.equal(result.outputs.layouts.length, pictures.layouts.length, label);

    for (const [index, sheet] of pictures.layouts.entries()) {
      assert.equal(readFileSync(result.outputs.layouts[index].svg, "utf8"), sheet.svg, label);
    }
  });
  console.log("Authored CLI xrefs and standards agree on " + count + " cases");
}

if (import.meta.main) {
  const folder = mkdtempSync(join(tmpdir(), "tsdraft-given-"));

  try {
    checkCommand(
      resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood")),
      folder,
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
