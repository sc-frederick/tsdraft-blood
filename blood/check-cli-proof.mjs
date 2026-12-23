// Compare the pure write decisions with the CLI worker on real source
// and edited bytes. The Blood driver sees only data, never file contents
// reached by resolving a path in a proof or an embedded workbook.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { drawSheets } from "../cli/src/worker/sheets.ts";
import { collect } from "../cli/src/worker/imports.ts";
import { sheetCoverage } from "../cli/src/sheet-coverage.ts";
import { hasWorkbook, workbookViews, workbookCrop, WorkbookReviews } from "../cli/src/workbooks.ts";
import {
  createDrawing,
  toDXF,
  toDWG,
  dxfEditor,
  dwgEditor,
  readPicture,
  sheetShows,
} from "../src/index.ts";
import { readDXFNow } from "../src/read/dxf.ts";
import { frameData, frameFile, linkedFrame } from "../test/ole-drawing.ts";

const driver = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/proof-check"));
const dir = mkdtempSync(join(tmpdir(), "tsdraft-proof-"));

process.env.XDG_CACHE_HOME = dir;

let checked = 0;
let refused = 0;

function run(request, why) {
  const result = spawnSync(driver, [], {
    input: JSON.stringify(request),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });

  assert.ifError(result.error);
  assert.equal(result.status, why ? 1 : 0, request.op + " " + result.stderr);

  if (why) {
    assert.equal(result.stdout, "");
    assert.match(result.stderr, why);
    refused++;

    return;
  }

  checked++;

  return JSON.parse(result.stdout);
}

function layouts(read) {
  return read.layouts.map(({ name }) => ({ name, svg: readPicture(read, { layout: name }).svg }));
}

async function worker(format, editor, bytes) {
  const file = join(dir, "Plan." + format);
  const copy = join(dir, "copy." + format);
  const other = join(dir, "missing." + format);
  const source = await editor.read(bytes);

  const edit = {
    format: 0,
    name: "Rev",
    file,
    sha256: source.sha256,
    statements: [
      { kind: "move", handles: [source.model.entities[0].handle], transform: { by: [1, 0] } },
    ],
  };

  const written = editor.edit(bytes, edit, source);
  writeFileSync(file, bytes);
  writeFileSync(copy, written);

  const expected = await drawSheets({
    id: 1,
    type: "sheets",
    fontRoot: dir,
    fontFiles: [],
    files: [file],
    cwd: dir,
    copies: { [file]: { copy, blocks: [] } },
    shows: { [file]: [other] },
  });

  const before = layouts(source);
  const after = layouts(await editor.read(written));

  const proof = run({
    op: "sheets",
    file,
    before,
    after,
    context: { copied: true, shows: [other] },
  });

  const changed = proof.changed.map((i) => after[i].name);
  assert.deepEqual(
    changed,
    expected.filter((x) => x.svg && !x.unchanged).map((x) => x.layout),
  );
  assert.deepEqual(changed, ["Plan"]);
  assert.deepEqual(
    proof.problems,
    expected
      .filter((x) => x.problem)
      .map((x) => ({ text: file + ": " + x.problem, source: x.source })),
  );
  const sheets = [{ file, layout: "Plan", png: "image.png", pdf: "plan.pdf" }];
  const reports = [{ ...proof, sheets }];
  assert.deepEqual(run({ op: "check", source: file, reports }), {
    check: "sheets",
    passed: true,
    problems: [],
    sheets,
  });
  assert.deepEqual(run({ op: "check", source: other, reports }), {
    check: "sheets",
    passed: false,
    problems: proof.problems.map((p) => p.text),
    sheets,
  });
  assert.deepEqual(run({ op: "sheets", file, before: [], after }).changed, [0, 1]);
  assert.deepEqual(
    run({ op: "sheets", file, before: [...before].reverse(), after: before }).changed,
    [],
  );
}

async function workbooks() {
  const options = { geometry: true, oleObjects: true };
  const embedded = frameData();
  embedded.writeUInt32LE(0x20830, 128 + 512 + 80);
  const linked = frameFile(linkedFrame("C:\\Tables\\Études\\表.xlsx", true));
  const left = readDXFNow(linked, options);
  const right = readDXFNow(frameFile(embedded), options);
  const host = createDrawing({ units: "in" });
  host.xref("LEFT", "left.dwg", { attach: true }).insert("LEFT", [0, 0]);
  host.xref("RIGHT", "right.dwg", { attach: true }).insert("RIGHT", [9, 0]);
  host.layout("Plan", { paper: "ARCH D" }, (s) =>
    s.viewport([2, 2], 24, 10, { center: [8, 4], ratio: 1 }),
  );
  const hostDXF = toDXF(host.build()).replaceAll(".dwg", ".dxf");
  const read = readDXFNow(hostDXF, options);

  for (const r of [left, right, read]) assert.equal(run({ op: "has", read: r }), hasWorkbook(r));
  const refs = { xrefs: { LEFT: left, RIGHT: right } };
  const file = join(dir, "host.dxf");
  const layout = "Plan";
  const svg = readPicture(read, { ...refs, layout }).svg;
  const after = [{ name: layout, svg }];
  const shown = sheetShows(read, layout, refs);

  const found = new Map([
    ["LEFT", join(dir, "left.dxf")],
    ["RIGHT", join(dir, "right.dxf")],
  ]);

  const views = workbookViews(file, found, shown);
  assert.equal(views.views.length, 2);

  const request = {
    op: "sheets",
    file,
    after,
    context: { found: [...found], shows: [...found.values()], shown: { Plan: shown } },
  };

  // The worker must still return explicit workbook occurrences on an unchanged host.
  writeFileSync(file, hostDXF);
  writeFileSync(found.get("LEFT"), linked);
  writeFileSync(found.get("RIGHT"), frameFile(embedded));

  const [hostSheet] = await drawSheets({
    id: 2,
    type: "sheets",
    fontRoot: dir,
    fontFiles: [],
    cwd: dir,
    files: [file],
    copies: {},
    shows: { [file]: [...found.values()] },
  });

  assert.equal(hostSheet.unchanged, true);
  assert.deepEqual(hostSheet.workbooks, views);

  for (const changed of [true, false]) {
    const proof = run({ ...request, before: changed ? [] : after });
    const frames = views.views.map((view) => ({ ...view, sheet: file, layout, changed }));
    assert.deepEqual(proof, { changed: changed ? [0] : [], warnings: [], problems: [], frames });
    const [first, second] = frames;
    assert.equal(run({ op: "crop", svg, frame: first }), workbookCrop(svg, first));

    const stale = {
      file: first.file,
      handle: "00" + first.handle.toLowerCase(),
      status: "stale",
      note: "Recalculate",
    };

    const same = { file: second.file, handle: second.handle, status: "unchanged" };
    const missing = { file, handle: "ff", status: "unchanged" };

    for (const answers of [[], [same], [stale, missing], [stale, same, missing]]) {
      const review = new WorkbookReviews();
      review.add("edit", [file], answers);

      for (const final of [false, true]) {
        const pictures = [...frames, first].map((frame, i) =>
          final && review.needsCrop(file, frame) ? { ...frame, png: "crop" + i + ".png" } : frame,
        );

        const warnings = [];
        const workbooks = review.forEdit("edit", pictures, warnings);
        const crops = pictures.flatMap((f, i) => (review.needsCrop(file, f) ? [i] : []));
        assert.deepEqual(run({ op: "reviews", answers, frames: pictures }), {
          workbooks,
          warnings,
          crops,
        });
      }
    }

    run(
      { op: "reviews", answers: [stale, { ...stale, handle: first.handle }], frames },
      /same workbook frame/,
    );
  }

  const incomplete = run({ ...request, before: after, context: { shown: { Plan: shown } } });
  assert.deepEqual(incomplete.frames, []);
  assert.deepEqual(incomplete.warnings, [
    file + ", layout Plan: the list of workbook frames may be incomplete",
  ]);
  run({ op: "crop", svg, frame: { ...views.views[0], handle: "<bad>" } }, /no usable frame/);
}

function sheetChecks() {
  const file = join(dir, "A.dxf");
  const source = join(dir, "B.dxf");
  const page = { name: "Partial", svg: '<svg viewBox="0 0 1 1"></svg>' };
  const request = { op: "sheets", file, before: [page], after: [page] };

  const context = {
    copied: true,
    past: true,
    found: [["REF", source]],
    shows: [source],
    pastXrefs: ["REF"],
  };

  const past =
    "holds more of model space where the sheet shows it than a read keeps, so its pictures cannot show every change";

  assert.deepEqual(run({ ...request, context }).problems, [
    { text: file + ": " + file + " " + past },
    { text: file + ": " + source + ', as the xref "REF", ' + past },
  ]);
  assert.deepEqual(
    run({ ...request, after: [], context: { copied: true, past: true } }).problems,
    [],
  );

  for (const shown of [{}, { Partial: null }, { Partial: { entities: [], capped: true } }]) {
    assert.deepEqual(run({ ...request, context: { shown } }).warnings, [
      file + ", layout Partial: the list of workbook frames may be incomplete",
    ]);
  }

  const problems = Array.from({ length: 55 }, (_, i) => ({ text: "Missing sheet " + i }));
  const reports = [{ problems: [{ text: "Different edit", source: file }] }, { problems }];
  assert.deepEqual(run({ op: "check", source, reports }), {
    check: "sheets",
    passed: false,
    problems: problems.slice(0, 50).map((p) => p.text),
  });
  assert.deepEqual(run({ op: "check", source, reports: [] }), {
    check: "sheets",
    passed: true,
    problems: [],
  });
  run({ ...request, after: [page, page] }, /Duplicate sheet/);
  run({ ...request, after: [{ ...page, svg: "" }] }, /Missing or oversized/);
  run({ ...request, context: { pastXrefs: ["MISSING"] } }, /Unknown truncated/);
  run(
    {
      ...request,
      context: {
        found: [
          ["A", file],
          ["A", source],
        ],
      },
    },
    /Ambiguous/,
  );
  run({ op: "check", source, reports: [{}] }, /Missing sheet problems/);
  run(
    { op: "check", source, reports: [{ problems: [], sheets: [{ file, layout: "Plan" }] }] },
    /Expected text/,
  );
  run(
    { op: "reviews", answers: [{ file, handle: "AA", status: "stale", note: "  " }], frames: [] },
    /stale workbook needs a note/,
  );
}

function coverage() {
  for (const [width, height, across, down] of [
    [1, 1, 1, 2],
    [24, 48, 210, 420],
    [96, 64, 36, 24],
    [83, 67, 4, 9],
  ]) {
    const pixels = Buffer.alloc(width * height * 4, 255);

    for (const value of [245, 244, 0]) {
      for (let x = 0; x < width; x++) pixels[4 * (Math.floor(height / 2) * width + x)] = value;

      const actual = run({
        op: "coverage",
        width,
        height,
        across,
        down,
        pixels: pixels.toString("base64"),
      });

      assert.deepEqual(actual, sheetCoverage(pixels, width, height, across, down));
    }
  }

  run({ op: "coverage", width: 5, height: 1, across: 10, down: 8, pixels: "AA==" }, /RGBA/);
}

try {
  collect([]);
  const d = createDrawing({ units: "in" });
  d.line([2, 2], [4, 4]);
  d.layout("Plan", { paper: "ARCH D" }, (s) =>
    s.viewport([2, 2], 10, 10, { center: [4, 4], ratio: 1 }),
  );
  d.layout("Static", { paper: "ARCH D" }, () => d.circle([3, 3], 1));
  const drawing = d.build();
  await worker("dxf", dxfEditor, new TextEncoder().encode(toDXF(drawing)));
  await worker("dwg", dwgEditor, toDWG(drawing));
  await workbooks();
  sheetChecks();
  coverage();
  console.log("CLI sheet proof matched " + checked + " results and " + refused + " refusals");
} finally {
  collect(undefined);
  rmSync(dir, { recursive: true, force: true });
}
