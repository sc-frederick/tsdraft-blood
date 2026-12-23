// Compare the worker's accepted files and rendered output with an authored
// render. The worker reads the fixtures first, then we remove them so the
// standalone command has only the explicit maps to work with.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import * as lib from "../src/index.ts";
import { framed } from "../cli/src/framed.ts";
import { drawnOf, givenDrawings } from "../cli/src/worker/exports.ts";
import { collect } from "../cli/src/worker/imports.ts";
import { pageFiles, rasterFiles } from "../cli/src/worker/picture-files.ts";
import { grayPng, pdfPage } from "../cli/test/pixels.ts";

function worker(file, drawing, refs) {
  const budget = { total: 0 };
  const diagnostics = [];

  function read(model, at, name) {
    const rasters = rasterFiles(lib, model, at, budget, name);
    const pages = pageFiles(lib, model, at, budget);
    diagnostics.push(...rasters.diagnostics, ...pages.diagnostics);

    return { images: rasters.images, underlays: pages.underlays };
  }

  const assets = read(drawing, file);
  const xrefs = drawnOf(givenDrawings(lib, drawing, refs, []), dirname(file), read);
  const svg = framed(lib.toSVG(drawing, { margin: 0, xrefs, ...assets })).svg;

  return { diagnostics, svg };
}

function model(entities, xrefs = []) {
  return {
    format: 0,
    units: "in",
    dxf: "R2018",
    layers: [{ name: "0", color: 7 }],
    entities: [
      ...entities,
      ...xrefs.map(({ name }) => ({ kind: "insert", block: name, layer: "0", at: [24, 0] })),
    ],
    xrefs,
  };
}

function image(path, pixels = [2, 2]) {
  return { kind: "image", layer: "0", path, at: [0, 0], width: 4, height: 3, pixels };
}

function page(path, pageSize = [11, 8.5], number = "1") {
  return { kind: "underlay", layer: "0", path, at: [5, 0], pageSize, page: number };
}

function fixtures(dir, files) {
  mkdirSync(dir, { recursive: true });
  const assets = { images: {}, pdfs: {}, underlays: {} };

  function add(name, data) {
    const file = join(dir, name);
    writeFileSync(file, data);
    files.push(file);

    return Buffer.from(data).toString("base64");
  }

  function pdf(name, picture, source = pdfPage(792, 612)) {
    assets.pdfs[name] = add(name, source);

    if (picture) assets.underlays[name] = { 1: add(name + ".page1.png", picture) };
  }

  const jpeg = Uint8Array.of(
    255,
    216,
    255,
    192,
    0,
    11,
    8,
    0,
    3,
    0,
    4,
    1,
    1,
    17,
    0,
    255,
    218,
    0,
    2,
    255,
    217,
  );

  assets.images["logo.png"] = add("logo.png", grayPng(2, 2));
  assets.images["photo.jpg"] = add("photo.jpg", jpeg);
  assets.images["broken.png"] = add("broken.png", "broken");
  pdf("sheet.pdf", grayPng(110, 85));
  assets.underlays["sheet.pdf"][9] = add("sheet.pdf.page9.png", grayPng(110, 85));
  pdf("blank.pdf");
  pdf("wrong.pdf", grayPng(85, 110));
  pdf("broken.pdf", jpeg);
  pdf("unreadable.pdf", grayPng(110, 85), "broken PDF");

  return assets;
}

export function cliMediaReadyCases(run) {
  const root = mkdtempSync(join(tmpdir(), "tsdraft-ready-"));
  collect([]);

  try {
    function check(label, drawing, supply, exportCad = false) {
      const cwd = join(root, label);
      const files = [];
      const assets = fixtures(cwd, files);
      const refs = supply?.(cwd, files) ?? {};
      const file = join(cwd, "source.json");
      const expected = worker(file, drawing, refs);

      for (const path of files) rmSync(path);

      // The drawing names this file, but it was never in the asset map.
      writeFileSync(join(cwd, "missing.png"), grayPng(2, 2));
      const paths = [file, join(cwd, "refs.json"), join(cwd, "assets.json")];

      for (const [i, value] of [drawing, refs, assets].entries())
        writeFileSync(paths[i], JSON.stringify(value));

      const actual = run({ cwd, paths, drawing, refs, assets, exportCad });
      assert.deepEqual(actual.diagnostics, expected.diagnostics, label);
      assert.equal(actual.svg, expected.svg, label);

      if (exportCad) {
        assert.equal(actual.dxf, lib.toDXF(drawing), label);
        assert.deepEqual(actual.dwg, Buffer.from(lib.toDWG(drawing)), label);
        assert.deepEqual(actual.snapshot, drawing, label);
      }

      return actual;
    }

    const good = check(
      "valid",
      model([image("logo.png"), image("photo.jpg", [4, 3]), page("sheet.pdf")]),
    );

    assert.deepEqual(good.diagnostics, []);
    assert.match(good.svg, /data:image\/jpeg/);
    assert.match(good.svg, /data-pixels="110 85"/);

    check("missing", model([image("missing.png"), page("missing.pdf"), page("blank.pdf")]));
    check("bad bytes", model([image("broken.png"), page("broken.pdf"), page("unreadable.pdf")]));
    check(
      "mismatch",
      model([image("logo.png", [3, 3]), page("wrong.pdf"), image("photo.jpg", [4, 3])]),
    );

    const refused = check(
      "refused",
      model([
        page("sheet.pdf"),
        page("sheet.pdf", [8.5, 11]),
        page("sheet.pdf"),
        page("sheet.pdf", [11, 8.5], "9"),
      ]),
    );

    assert.deepEqual(
      refused.diagnostics.map((d) => d.severity),
      ["error", "warning"],
    );
    assert.doesNotMatch(refused.svg, /data-pixels=/);

    // Without a PDF the worker reports a missing page but still exports
    // the original drawing. The second placement changes the extents.
    check(
      "per placement",
      model([
        page("unavailable.pdf"),
        { ...page("unavailable.pdf", [8.5, 11]), at: [32, 12], rotation: 90, scale: 2 },
      ]),
      undefined,
      true,
    );

    const host = model(
      [image("logo.png"), page("sheet.pdf")],
      [{ name: "PLAN", path: "project/plan.dwg" }],
    );

    const plan = model(
      [image("logo.png", [3, 3]), page("sheet.pdf")],
      [{ name: "BASE", path: "site/base.dwg", attach: true }],
    );

    const base = model([
      image("photo.jpg", [4, 3]),
      page("sheet.pdf", [8.5, 11]),
      image("missing.png"),
    ]);

    const nested = check("nested", host, (cwd, files) => ({
      PLAN: {
        drawing: plan,
        ...fixtures(join(cwd, "project"), files),
        xrefs: { BASE: { drawing: base, ...fixtures(join(cwd, "project/site"), files) } },
      },
    }));

    assert.match(nested.diagnostics[0].message, /of the xref "PLAN"/);
    assert.match(nested.diagnostics[1].message, /of the xref "BASE"/);
  } finally {
    collect(undefined);
    rmSync(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));

  cliMediaReadyCases(({ cwd, paths, exportCad }) => {
    const [source, refs, assets] = paths;

    const args = ["render", source, "--xrefs", refs, "--assets", assets, "--out", "pictures"];

    if (exportCad) args.push("--drawing-json", "--dxf", "placed.dxf", "--dwg", "placed.dwg");

    const result = spawnSync(binary, args, {
      cwd,
      encoding: "utf8",
      env: { ...process.env, PATH: "" },
    });

    if (result.error) throw result.error;
    assert.ok(result.stdout, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.error, null);

    const diagnostics = report.diagnostics.filter(
      (d) => d.rule === "underlay" || d.rule === "image",
    );

    assert.equal(result.status, diagnostics.some((d) => d.severity === "error") ? 2 : 0);

    const out = report.outputs;

    return {
      diagnostics,
      svg: readFileSync(out.svg, "utf8"),
      ...(exportCad && {
        dxf: readFileSync(out.dxf, "utf8"),
        dwg: readFileSync(out.dwg),
        snapshot: JSON.parse(readFileSync(out.drawingJson, "utf8")),
      }),
    };
  });
  console.log("Standalone media filtering matches the worker");
}
