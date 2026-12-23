// Exercise the public command at its filesystem boundary. The workspace,
// the published directories and the competing writer live in one temp tree.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { XREF_NOT_DRAWN, XREF_JOB, xrefNotFound, xrefOfItself } from "../cli/src/xref-file.ts";
import {
  createDrawing,
  editDrawing,
  readDXF,
  toDXF,
  dxfEditor,
  toDWG,
  dwgEditor,
} from "../src/index.ts";
import { pngPixels, rasterInfo } from "../src/raster.ts";
import { frameData, frameFile, linkedFrame } from "../test/ole-drawing.ts";
import { timeLimit } from "../test/time-limit.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "write-job ")));
const root = join(cwd, "project");
const path = (name) => join(root, name);
const put = (name, data) => writeFileSync(path(name), data);
const digest = (data) => createHash("sha256").update(data).digest("hex");
const api = JSON.stringify(new URL("../src/index.ts", import.meta.url).href);
const header = (file, read) => ({ file, sha256: read.sha256, name: "Rev-1" });
const read = (text) => readDXF(text, { geometry: true });
let passed = 0;
let declined = 0;

function run(dir, args, refusal) {
  const p = spawnSync(binary, ["write-job", "--project-dir", root, "--out", dir, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: timeLimit(60000),
    env: { PATH: dirname(process.execPath) },
  });

  assert.ifError(p.error);
  assert.equal(
    p.status,
    refusal ? 1 : 0,
    args.join(" ") + "\n" + p.stderr + "\n" + p.stdout.slice(0, 1000),
  );
  const report = JSON.parse(p.stdout);
  assert.equal(report.written, !refusal);
  assert.ok(!readdirSync(root).some((s) => s.startsWith(".tsdraft-stage-")));

  if (refusal) {
    assert.match(report.reason, refusal);
    assert.deepEqual(report.results, []);
    declined++;
  } else {
    assert.equal(report.out, path(dir));
    assert.equal(report.root, root);

    for (const row of report.results) {
      assert.equal(row.written, true);
      assert.equal(row.sha256, digest(readFileSync(row.copy)));
      assert.deepEqual(
        row.checks.map((c) => c.check),
        ["read-back", "structure", "before-after", "lint", "sheets"],
      );
      assert.ok(row.checks.every((c) => c.passed));
    }

    passed++;
  }

  return report.results;
}

function refuse(args, reason) {
  run("refused", args, reason);
  assert.equal(existsSync(path("refused")), false);
}

async function workbooks() {
  const source = "C:\\Tables\\Loads.xlsx";
  const text = frameFile(linkedFrame(source, true));
  const before = await read(text);
  const file = "plan.dxf";
  const handle = before.model.entities[0].handle;
  const loc = { file: "./plan.dxf", handle };
  const note = "Recalculate row 5";
  const opts = header(file, before);

  const plan = editDrawing(opts, (e) => {
    e.stale(loc, note);
  }).build(before);

  const args = ["--edit", file, "book.json"];
  put(file, text);
  put("book.json", JSON.stringify(plan));
  const [result] = run("stale", args);
  assert.equal(readFileSync(result.copy, "utf8"), text);
  assert.equal(result.checks.at(-1).sheets, undefined);
  const name = `plan.workbook-${handle}.layout-A.png`;
  const png = path("stale/" + name);
  assert.deepEqual(result.workbooks, [
    {
      file: path(file),
      sheet: path(file),
      layout: "A",
      viewport: 0,
      handle,
      box: [4, 3, 8, 7],
      linked: true,
      source,
      status: "stale",
      note,
      png,
    },
  ]);
  const bytes = readFileSync(png);
  const image = pngPixels(rasterInfo(bytes));
  assert.equal(image.width, 960);
  assert.equal(image.height, 960);
  const at = (x, y) => image.samples[(y * image.width + x) * image.channels];
  assert.equal(at(4, 4), 167);
  assert.equal(at(160, 480), 167);
  const records = JSON.parse(readFileSync(path("stale/.tsdraft-write.json"), "utf8"));
  assert.deepEqual(records.pictures[name], { sha256: digest(bytes), sheet: "../plan.dxf" });

  const plain = editDrawing(opts, (e) => {
    e.unchanged(loc);
  }).build(before);

  put("book.json", JSON.stringify(plain));
  const [kept] = run("same", args);
  assert.equal(kept.workbooks[0].status, "unchanged");
  assert.equal(existsSync(path("same/" + name)), false);
  assert.equal(
    JSON.parse(readFileSync(path("same/.tsdraft-write.json"), "utf8")).pictures,
    undefined,
  );

  const embedded = frameData();
  embedded.writeUInt32LE(0x20830, 128 + 512 + 80);
  const embeddedText = frameFile(embedded);
  put(file, embeddedText);
  put("book.json", JSON.stringify({ ...plain, sha256: digest(embeddedText) }));
  const [book] = run("embedded", args);
  assert.equal(book.workbooks[0].linked, false);
  assert.equal(book.workbooks[0].source, undefined);
  const picture = frameFile(frameData());
  put(file, picture);
  put("book.json", JSON.stringify({ ...plain, sha256: digest(picture) }));
  const [bitmap] = run("picture", args);
  assert.equal(bitmap.workbooks, undefined);
  assert.match(bitmap.warnings.join(" "), /No sheet of this edit shows workbook frame/);

  put(
    "book.json",
    JSON.stringify({
      ...plain,
      sha256: digest(picture),
      workbooks: [...plain.workbooks, { ...plain.workbooks[0], file: "plan.dxf" }],
    }),
  );
  refuse(args, /same workbook frame/);
}

async function repaths() {
  const d = createDrawing();
  d.xref("Base", "old.dwg", { attach: true }).insert("Base", [0, 0]);
  d.layout("Plan", { paper: "ANSI A" }, (s) => {
    s.viewport([1, 1], 8, 6, { center: [4, 3], ratio: 1 });
  });
  const drawing = d.build();

  for (const [ext, editor, data] of [
    ["dxf", dxfEditor, Buffer.from(toDXF(drawing))],
    ["dwg", dwgEditor, Buffer.from(toDWG(drawing))],
  ]) {
    const host = "links." + ext;
    const file = "links.json";
    put(host, data);
    put("new.dwg", "Look up this path without reading its contents");
    linkSync(path(host), path(ext + "-self.dwg"));
    const before = await editor.read(data, undefined, undefined, true);
    const args = ["--edit", host, file];
    let n = 0;

    for (const [next, expected] of [
      ["missing.dwg", [xrefNotFound("Base", "missing.dwg")]],
      ["D:\\Other\\new.dwg", []],
      ["new.dwg", []],
      [ext + "-self.dwg", [xrefOfItself("Base", ext + "-self.dwg")]],
    ]) {
      const plan = editDrawing(header(host, before), (e) => e.xref("base", { path: next })).build(
        before,
      );

      put(file, JSON.stringify(plan));
      const dir = `paths-${ext}-${n++}`;
      const [result] = run(dir, args);
      assert.deepEqual(result.warnings, expected);
      assert.deepEqual(result.diagnostics.at(-1), {
        rule: "edit-xref",
        severity: "warning",
        message: XREF_NOT_DRAWN,
      });
      assert.deepEqual(result.checks.at(-1), { check: "sheets", passed: true, problems: [] });
      assert.deepEqual(readdirSync(path(dir)).sort(), [".tsdraft-write.json", host]);
      assert.deepEqual(readFileSync(result.copy), Buffer.from(editor.edit(data, plan, before)));
    }

    const mixed = run("mixed", [...args, "--edit", "a.dxf", "a.json"], /new paths/);
    assert.deepEqual(mixed, []);
    assert.equal(existsSync(path("mixed")), false);
    refuse(["--edit", "a.dxf", "a.json", ...args], new RegExp(XREF_JOB));
    assert.deepEqual(readFileSync(path(host)), data);
  }
}

async function guards() {
  const text = toDXF(createDrawing().line([2, 1], [6, 3]).build());
  const before = await read(text);

  const plan = (file) =>
    editDrawing(header(file, before), (e, r) => {
      e.move([r.model.entities[0].handle], { by: [1, 1] });
    }).build(before);

  const a = plan("a.dxf");
  const b = plan("b.dxf");
  put("a.dxf", text);
  put("b.dxf", text);
  put("a.json", JSON.stringify(a));
  put("b.json", JSON.stringify(b));
  put("a.dwl2", "open");
  const first = ["--edit", "a.dxf", "a.json"];
  const second = ["--edit", "b.dxf", "b.json"];
  const both = [...first, ...second];
  const rows = run("copies", both);
  assert.equal(rows.length, 2);
  assert.match(rows[0].warnings.join(" "), /a\.dwl2/);
  assert.equal(rows[1].warnings.length, 0);
  run("copies", both, /already exists|no file/);
  mkdirSync(path("empty"));
  run("empty", both, /already exists|no file/);
  assert.deepEqual(readdirSync(path("empty")), []);
  symlinkSync("empty", path("linked"));
  run("linked", both, /link/);
  assert.deepEqual(readdirSync(path("empty")), []);
  refuse([...first, ...first], /Duplicate edit/);
  put("dup.json", JSON.stringify(a));
  refuse([...first, "--edit", "a.dxf", "dup.json"], /same source/);
  put("b.json", JSON.stringify({ ...b, sha256: "0".repeat(64) }));
  refuse(both, /changed after the edit/);
  put("b.json", JSON.stringify({ ...b, sheets: ["a.dxf"] }));
  refuse(both, /attaches no xref/);
  put("b.json", JSON.stringify({ ...b, sheets: ["../outside.dxf"] }));
  writeFileSync(join(cwd, "outside.dxf"), text);
  refuse(both, /inside the project/);
  refuse(["--edit", "../outside.dxf", "b.json"], /inside the project/);
  symlinkSync("a.dxf", path("other.dxf"));
  put("b.json", JSON.stringify({ ...b, sheets: ["other.dxf"] }));
  refuse(both, /regular file|link/);
  linkSync(path("a.dxf"), path("duplicate.dxf"));
  put("b.json", JSON.stringify({ ...b, sheets: ["duplicate.dxf"] }));
  refuse(both, /hard link|source|ambiguous|Ambiguous/);
  put("b.json", JSON.stringify(a));
  refuse(both, /different source/);
  put(
    "trap.ts",
    'import {writeFileSync} from "node:fs";writeFileSync("ran","yes");throw new Error("called");',
  );
  refuse(["--edit", "b.dxf", "trap.ts"], /JSON/);
  refuse(["--module", "trap.ts", "--in-place"], /in-place/);
  refuse(["--module", "trap.ts", "--bogus", "x"], /Unknown/);
  assert.equal(existsSync(path("ran")), false);
  // A trusted later module can save an earlier source. Even a byte-identical
  // replacement invalidates the in-flight job.
  put(
    "race.ts",
    `import {readFileSync,writeFileSync,renameSync} from "node:fs";
    import {editDrawing} from ${api};
    writeFileSync("swap",readFileSync("a.dxf"));
    renameSync("swap","a.dxf");
    export default editDrawing(${JSON.stringify(header("b.dxf", before))},(e,r)=>e.move([r.model.entities[0].handle],{by:[2,2]}));
  `,
  );
  refuse([...first, "--module", "race.ts"], /changed/);
  put("slow.ts", "await new Promise(r=>setTimeout(r,2000));");
  refuse([...first, "--module", "slow.ts", "--timeout", "100"], /timed out/);

  for (const file of ["a.dxf", "b.dxf"]) assert.equal(readFileSync(path(file), "utf8"), text);
}

try {
  mkdirSync(root);
  put("package.json", '{"type":"module"}');
  await guards();
  await workbooks();
  await repaths();
  console.log(
    `write-job published ${passed} checked sets and refused ${declined} unsafe or stale requests.`,
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
