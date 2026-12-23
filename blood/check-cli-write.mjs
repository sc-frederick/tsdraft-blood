// Build with blood build tsdraft.write_check.main --dev -o dist/write-check.
// This oracle uses only synthetic source bytes. The driver has no writer
// for files named by an edit and returns bytes in memory through stdout.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  addedBlocks,
  checkEditedCopy,
  createDrawing,
  dxfEditor,
  dwgEditor,
  editDrawing,
  editedRead,
  readDXF,
  readDWG,
  lintEdit,
  toDXF,
  toDWG,
} from "../src/index.ts";
import { isString } from "../src/guards.ts";
import permit from "../examples/plan-set/set.ts";
import { frameFile, linkedFrame, frameData } from "../test/ole-drawing.ts";
import { withArrays, withFrame } from "./check-import-dwg-fields.mjs";
import { editHash } from "../cli/src/edit-hash.ts";

const driver = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/write-check"));
const dir = mkdtempSync(join(tmpdir(), "tsdraft-write-"));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
let checked = 0;
let refused = 0;
let verified = 0;

function run(format, source, plan, read, copy, reason) {
  const paths = [];

  for (const [key, value] of Object.entries({ source, plan, read, copy })) {
    if (value === undefined) continue;
    const path = join(dir, key);

    const data = isString(value) || value instanceof Uint8Array ? value : JSON.stringify(value);

    writeFileSync(path, data);
    paths.push(path);
  }

  const p = spawnSync(driver, [format, ...paths], {
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
  });

  assert.ifError(p.error);

  if (reason) {
    assert.equal(p.status, 1, format + " " + p.stderr);
    assert.equal(p.stdout, "");

    if (reason instanceof RegExp) assert.match(p.stderr, reason);
    else assert.equal(p.stderr.trim(), reason);
    refused++;

    return;
  }

  assert.equal(p.status, 0, format + " " + p.stderr);

  return JSON.parse(p.stdout);
}

const move = (handle) => ({ kind: "move", handles: [handle], transform: { by: [1.25, -2] } });
const erase = (handle) => ({ kind: "erase", handles: [handle] });
const change = (handle, changes) => ({ kind: "change", handle, changes });

async function compareWrite(format, editor, bytes, read, edit) {
  const expected = editor.edit(bytes, edit, read);
  const actual = run(format, bytes, edit);
  const copy = Buffer.from(actual.written, "base64");
  assert.equal(
    digest(copy),
    digest(expected),
    format + " output for " + JSON.stringify(edit.statements),
  );
  assert.equal(actual.sha256, digest(copy));
  assert.equal(actual.plan, editHash(edit));
  assert.deepEqual(actual.diagnostics, lintEdit(edit, read));
  const checks = await checkEditedCopy(editor, bytes, read, edit, copy);
  assert.deepEqual(actual.checks, checks);
  assert.ok(checks.every((c) => c.passed));
  checked++;

  return copy;
}

async function exercise(format, editor, bytes) {
  const read = await editor.read(bytes, undefined, undefined, true);
  const file = "closed/source." + format;

  const plan = (...statements) => ({
    format: 0,
    file,
    sha256: read.sha256,
    name: "rev-1",
    statements,
  });

  const [line, circle, text] = read.model.entities.map((e) => e.handle);
  const written = (edit) => editor.edit(bytes, edit, read);

  function reject(edit, reason) {
    run(format, bytes, edit, undefined, undefined, reason);
  }

  const compare = (edit) => compareWrite(format, editor, bytes, read, edit);

  async function audit(edit, copy, passed) {
    const report = run(format, bytes, edit, read, copy);
    const expected = await checkEditedCopy(editor, bytes, read, edit, copy);
    assert.deepEqual(report, expected);
    assert.equal(
      report.every((c) => c.passed),
      passed,
    );
    verified++;
  }

  const action = plan(move(line));
  const copy = await compare(action);
  await audit(action, copy, true);
  await audit(action, bytes, false);
  await audit(action, written(plan(move(line), move(circle))), false);
  await compare(plan());
  await compare(plan(erase(circle)));
  await compare(plan(change(text, { text: "Replacement" })));
  await compare(plan({ kind: "layer", name: "Ink", changes: { color: 3 } }));
  await compare(plan({ kind: "copy", handles: [circle], transform: { by: [4, 5] } }));
  await compare(
    editDrawing({ file, name: "rev-1", sha256: read.sha256 }, (e) =>
      e.model((m) => m.layer("0", () => m.line([8, 9], [10, 11]))),
    ).build(read),
  );

  for (const invalid of [
    plan(erase("FFFFFF")),
    plan(move(line), erase(line)),
    plan(change(circle, { layer: "Absent" }), erase("FFFFFF")),
  ]) {
    const errors = lintEdit(invalid, read).filter((d) => d.severity === "error");
    const first = errors[0];

    const reason =
      "lintEdit gives " +
      (errors.length === 1 ? "an error" : errors.length + " errors") +
      " for the edit, the first " +
      first.rule +
      ": " +
      first.message;

    reject(invalid, reason);
  }

  const stale = "0".repeat(64);
  reject(
    { ...action, sha256: stale },
    file +
      " has the SHA-256 " +
      digest(bytes) +
      ", not the " +
      stale +
      " the edit was planned on: it changed after the edit was planned",
  );
  reject({ ...action, only: {} }, /only must name/);
  reject({ ...action, only: { areas: [[[1], [2, 3]]] } }, /malformed/);
  reject({ ...action, only: { layouts: ["missing"] } }, /layout/);
  reject({ ...action, sheets: ["must-not-open.dxf"] }, /external sheet/);
  reject(
    {
      ...action,
      workbooks: [{ file: "closed/source." + format, handle: line, status: "unchanged" }],
    },
    /external sheet/,
  );
  reject(plan(erase("invalid!")), /malformed/);
  reject(JSON.stringify(action).replace('"kind":', '"kind":"erase","kind":'), /key twice/);
  const forged = structuredClone(read);
  forged.model.entities[0].from = [42, 42];
  run(format, bytes, action, forged, copy, /does not match/);
  const truncated = structuredClone(read);
  truncated.model.other = { "past the limit": 1 };
  run(format, bytes, action, truncated, copy, /complete geometry/);
  run(format, bytes, action, read, new Uint8Array(), /edited copy/);
}

// The plan selects geometry, never the records to audit. Change a hidden
// record without changing the filtered read to exercise that distinction.
async function scoped(format, editor, bytes) {
  const full = await editor.read(bytes, undefined, undefined, true);

  const near = {
    areas: [
      [
        [10, 10],
        [0, 0],
      ],
    ],
  };

  const sheet = { layouts: ["plan", "PLAN"] };

  const both = {
    ...sheet,
    areas: [
      [
        [110, 110],
        [130, 130],
      ],
    ],
  };

  const [wall, far] = full.model.entities.map((e) => e.handle);
  const [paper, hidden] = full.layouts.map((l) => l.entities[0].handle);
  const source = { format: 0, file: "closed/part." + format, sha256: full.sha256, name: "Scoped" };
  const read = (only) => editor.read(bytes, only, undefined, true);
  const area = await read(near);
  const page = await read(sheet);
  const union = await read(both);
  assert.deepEqual(
    area.model.entities.map((e) => e.handle),
    [wall],
  );
  assert.deepEqual(page.only.layouts, ["Plan"]);
  assert.equal(page.layouts[1].entities, undefined);
  assert.equal(union.model.entities.length, 2);

  const action = { ...source, only: near, statements: [move(wall)] };
  const copy = await compareWrite(format, editor, bytes, area, action);
  await compareWrite(format, editor, bytes, page, {
    ...source,
    only: sheet,
    statements: [move(wall), move(paper)],
  });
  await compareWrite(format, editor, bytes, union, {
    ...source,
    only: both,
    statements: [erase(far), move(paper)],
  });

  const mark = editDrawing({ ...source, only: sheet }, (b) =>
    b.layout("Plan", (d) => d.line([1, 1], [3, 1])),
  ).build(page);

  const marked = await compareWrite(format, editor, bytes, page, mark);
  const previous = await editor.read(marked, near, undefined, true);
  const repeat = { ...source, only: near, sha256: previous.sha256, statements: [] };
  assert.ok(lintEdit(repeat, previous).some((d) => d.rule === "edit-only"));
  run(format, marked, repeat, undefined, undefined, /edit-only/);

  // A read without the sheet has no geometry against which to check
  // a new paper entity. The standalone writer must refuse this case.
  run(format, bytes, { ...mark, only: near }, undefined, undefined, /Cannot verify additions/);

  const outside = editDrawing({ ...source, only: near }, (b) =>
    b.model((d) => d.line([121, 121], [125, 122])),
  ).build(area);

  const beyond = editor.edit(bytes, outside, area);
  const failures = await checkEditedCopy(editor, bytes, area, outside, beyond);
  assert.ok(failures.some((c) => c.check === "before-after" && !c.passed));
  assert.deepEqual(run(format, bytes, outside, area, beyond), failures);
  verified++;
  run(format, bytes, outside, undefined, undefined, /failed the check before-after/);

  for (const [only, before, statement, rule] of [
    [near, area, erase(far), "edit-missing"],
    [sheet, page, erase(hidden), "edit-missing"],
    [near, area, { kind: "move", handles: [wall], transform: { by: [60, 0] } }, "edit-only"],
    [sheet, page, { kind: "copy", handles: [wall], transform: { by: [60, 0] } }, "edit-only"],
  ]) {
    const plan = { ...source, only, statements: [statement] };
    assert.ok(lintEdit(plan, before).some((d) => d.severity === "error" && d.rule === rule));
    run(format, bytes, plan, undefined, undefined, new RegExp(rule));
  }

  for (const target of [far, hidden]) {
    const altered = editor.edit(bytes, { ...source, statements: [move(wall), move(target)] }, full);
    const expected = await checkEditedCopy(editor, bytes, area, action, altered);
    const report = run(format, bytes, action, area, altered);
    assert.deepEqual(report, expected);
    assert.ok(
      report
        .find((c) => c.check === "before-after")
        .problems.some((p) => p.includes("record " + target + " changed")),
    );
    verified++;
  }

  const report = run(format, bytes, action, area, copy);
  assert.deepEqual(report, await checkEditedCopy(editor, bytes, area, action, copy));
  assert.ok(report.every((c) => c.passed));
  verified++;
  run(format, bytes, action, full, copy, /does not match/);
  run(format, bytes, action, page, copy, /does not match/);
  const incomplete = structuredClone(page);
  delete incomplete.layouts[0].entities;
  run(
    format,
    bytes,
    { ...source, only: sheet, statements: [] },
    incomplete,
    bytes,
    /omitted layout/,
  );
  const truncated = structuredClone(area);
  truncated.model.other["past the limit"] = 1;
  run(format, bytes, action, truncated, copy, /complete geometry/);
  run(
    format,
    bytes,
    { ...action, workbooks: [{ file: source.file, handle: wall, status: "unchanged" }] },
    undefined,
    undefined,
    /external sheet/,
  );
}

// A job keeps all four byte checks. Only the responsibility for the
// external sheets and workbooks moves to the caller.
async function job(format, editor, bytes) {
  const only = { layouts: ["Plan"] };
  const read = await editor.read(bytes, only, undefined, true);
  const line = read.model.entities[0].handle;
  const file = "closed/source." + format;
  const source = { file, name: "Detail", sha256: read.sha256, only, sheets: ["closed/host.dxf"] };
  const frame = { file: "closed/book.dwg", handle: "00A", status: "stale", note: "Refresh totals" };
  const action = { ...source, format: 0, statements: [move(line)], workbooks: [frame] };
  const edited = await compareWrite("job-" + format, editor, bytes, read, action);
  const before = await sheetRead(format, bytes, {});
  const after = await sheetRead(format, edited, action);
  assert.equal(after.only, undefined);
  assert.equal(after.layouts.length, 2);
  assert.ok(after.layouts.every((l) => l.entities.length > 0));
  assert.deepEqual(after.layouts[1], before.layouts[1]);
  assert.notDeepEqual(after.model.entities[0], before.model.entities[0]);
  assert.equal(after.sha256, digest(edited));
  run(format, bytes, action, undefined, undefined, /external sheet/);

  function reject(plan, why) {
    run("job-" + format, bytes, plan, undefined, undefined, why);
  }

  reject({ ...action, sha256: "0".repeat(64) }, /changed after/);
  reject({ ...action, workbooks: [frame, { ...frame, handle: "a" }] }, /same workbook frame/);
  reject({ ...action, workbooks: [{ ...frame, note: "  " }] }, /stale workbook/);
  reject({ ...action, sheets: [false] }, /sheet is not a path/);
  reject({ ...action, statements: [erase(before.layouts[1].entities[0].handle)] }, /edit-missing/);
  reject({ ...action, only: { layouts: ["Unknown"] } }, /layout/);
  reject(JSON.stringify(action).replace('"sheets":', '"sheets":[],"sheets":'), /key twice/);

  const added = editDrawing(source, (e) =>
    e.model((m) => {
      m.block("DetailMark", {}, () => m.line([0, 0], [1, 0]));
      m.insert("DetailMark", [3, 3]);
    }),
  ).build(read);

  const blocks = addedBlocks(read, editedRead(read, added));
  assert.equal(blocks.length, 1);

  // The native DWG writer cannot create block definitions yet. A proof
  // can still read the exact copy produced by the reference editor.
  if (format === "dwg") reject(added, /Unsupported DWG edit field blocks/);

  const marked =
    format === "dwg"
      ? editor.edit(bytes, added, read)
      : await compareWrite("job-" + format, editor, bytes, read, added);

  await sheetRead(format, marked, added, blocks);
}

async function sheetRead(format, bytes, edit, blocks) {
  const reader = format === "dxf" ? readDXF : readDWG;

  const expected = await reader(bytes, {
    geometry: true,
    oleObjects: true,
    olePictures: true,
    blocks,
  });

  const actual = run("sheet-" + format, bytes, edit);
  assert.deepEqual(actual, JSON.parse(JSON.stringify(expected)));
  verified++;

  return actual;
}

async function proofReads() {
  for (const data of [frameData(), linkedFrame("C:/Reports/Loads.xlsx", true)]) {
    await sheetRead("dxf", new TextEncoder().encode(frameFile(data)), {});
    await sheetRead("dwg", withFrame(data), {});
  }

  // A block can overflow the shared geometry budget yet fit in the
  // independent block budget. A missing model entity cannot be recovered.
  const array = "0\nINSERT\n2\nDETAIL\n70\n1000\n71\n350\n44\n1\n45\n1\n";

  const blocks = ["A", "B"]
    .map((h) => "0\nBLOCK\n330\n" + h + "\n2\nPART" + h + "\n" + array + "0\nENDBLK\n")
    .join("");

  const file =
    "0\nSECTION\n2\nBLOCKS\n" +
    blocks +
    "0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nINSERT\n2\nPARTB\n0\nENDSEC\n0\nEOF\n";

  await sheetRead("dxf", new TextEncoder().encode(file), {}, ["B"]);
  run("sheet-dwg", withArrays(), {}, undefined, undefined, /complete geometry/);
  run("sheet-dxf", file, [], undefined, undefined, /Expected an edit/);
}

function withLayouts() {
  const d = createDrawing({ units: "in" });
  d.line([2, 3], [4, 4]);
  d.circle([120, 120], 3);
  d.layout("Plan", { paper: "ANSI B" }, (s) => {
    s.viewport([1, 1], 10, 8, { center: [5, 5], ratio: 1 });
    d.line([2, 3], [6, 3]);
  });
  d.layout("Other", { paper: "ANSI B" }, () => d.line([3, 4], [7, 4]));

  return d.build();
}

// A single paper-space mark on a large model used to be charged once
// per model entity on every sheet, including sheets it never reached.
async function permitSheet(format, editor, bytes) {
  const read = await editor.read(bytes, undefined, undefined, true);
  const source = { file: "set." + format, name: "R1", sha256: read.sha256 };

  const edit = editDrawing(source, (e) =>
    e.layout("C-101", (sheet) => sheet.layer("0", () => sheet.line([1, 2], [4, 5]))),
  ).build(read);

  await compareWrite(format, editor, bytes, read, edit);
}

async function screeningLimit() {
  // The work is real here. Every sheet has a viewport, so model
  // additions alone require over 100,000 screening decisions.
  const d = createDrawing();

  for (let i = 0; i < 200; i++) {
    d.layout("Page" + i, { paper: "ARCH D" }, (sheet) =>
      sheet.viewport([1, 1], 8, 8, { center: [1, 1], ratio: 1 }),
    );
  }

  const bytes = new TextEncoder().encode(toDXF(d.build()));
  const read = await dxfEditor.read(bytes);
  const source = { file: "many.dxf", name: "R1", sha256: read.sha256 };

  const plan = editDrawing(source, (e) =>
    e.model((m) =>
      m.layer("0", () => {
        for (let i = 0; i < 501; i++) m.line([i, 1], [i, 2]);
      }),
    ),
  ).build(read);

  run("dxf", bytes, plan, undefined, undefined, /Sheet screening exceeds native work budget/);
}

function guardedDrawings() {
  const d = createDrawing();
  d.xref("BASE", "base.dwg");
  d.insert("BASE", [0, 0]);
  const withRef = d.build();
  const repath = { kind: "xref", name: "BASE", changes: { path: "new.dwg" } };

  for (const [fmt, file] of [
    ["dxf", new TextEncoder().encode(toDXF(withRef))],
    ["dwg", toDWG(withRef)],
  ]) {
    for (const mode of [fmt, "job-" + fmt])
      run(
        mode,
        file,
        { format: 0, file: "xref." + fmt, name: "R1", sha256: digest(file), statements: [repath] },
        undefined,
        undefined,
        /cannot check a new xref path/,
      );
  }

  const old = createDrawing({ dxf: "R12" }).line([0, 0], [1, 2]).build();
  const bytes = new TextEncoder().encode(toDXF(old));
  run(
    "dxf",
    bytes,
    { format: 0, file: "old.dxf", name: "R1", sha256: digest(bytes), statements: [] },
    undefined,
    undefined,
    /edit-format/,
  );
}

try {
  const d = createDrawing();
  d.layer("Ink", { color: 1 }, () => d.line([1, 2], [3, 4]));
  d.circle([7, 8], 2);
  d.text([10, 12], "Check", { height: 1 });
  const drawing = d.build();
  await exercise("dxf", dxfEditor, new TextEncoder().encode(toDXF(drawing)));
  await exercise("dwg", dwgEditor, toDWG(drawing));
  const layouts = withLayouts();
  await scoped("dxf", dxfEditor, new TextEncoder().encode(toDXF(layouts)));
  await scoped("dwg", dwgEditor, toDWG(layouts));
  await job("dxf", dxfEditor, new TextEncoder().encode(toDXF(layouts)));
  await job("dwg", dwgEditor, toDWG(layouts));
  await proofReads();
  guardedDrawings();
  await screeningLimit();
  await permitSheet("dxf", dxfEditor, new TextEncoder().encode(toDXF(permit)));
  await permitSheet("dwg", dwgEditor, toDWG(permit));
  console.log(
    "CLI write agrees on " + checked + " writes, " + verified + " audits, " + refused + " refusals",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
