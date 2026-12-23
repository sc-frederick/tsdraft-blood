// Exercise the actual CLI boundary, including no-replace publication. All
// filesystem operations and races here are confined to one disposable folder.
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  truncateSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  checkEditedCopy,
  createDrawing,
  dwgEditor,
  dxfEditor,
  lintEdit,
  toDWG,
  toDXF,
} from "../src/index.ts";
import { editHash } from "../cli/src/edit-hash.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const cwd = realpathSync(mkdtempSync(join(tmpdir(), "tsdraft-write-edit-")));
const path = (name) => join(cwd, name);
const hash = (data) => createHash("sha256").update(data).digest("hex");
const options = { cwd, encoding: "utf8", timeout: 30000 };
let refusals = 0;

function run(args, reason) {
  const result = spawnSync(binary, ["write-edit", ...args], options);

  if (result.error) throw result.error;
  assert.equal(result.status, reason ? 1 : 0, args.join(" ") + " " + result.stderr);

  if (reason) {
    assert.match(result.stderr, reason);
    refusals++;

    if (!result.stdout && result.stderr.includes("Usage:")) return;
  } else assert.equal(result.stderr, "");
  const report = JSON.parse(result.stdout);
  assert.equal(report.written, !reason);

  if (reason) assert.match(report.reason, reason);

  return report;
}

async function test(ext, editor, data) {
  const source = "Firm drawing." + ext;
  const plan = "edit-" + ext + ".json";
  const out = "new/copy." + ext;
  const read = await editor.read(data, undefined, undefined, true);
  const handle = read.model.entities[0].handle;

  const edit = {
    format: 0,
    file: "absent/metadata." + ext,
    name: "R1",
    sha256: read.sha256,
    statements: [{ kind: "move", handles: [handle], transform: { by: [1, 2] } }],
  };

  const bytes = Buffer.from(editor.edit(data, edit, read));
  const save = (value) => writeFileSync(path(plan), JSON.stringify(value));
  save(edit);
  writeFileSync(path(source), data);
  const args = (target) => [source, plan, "--out", target];
  const lock = "FIRM DRAWING.DwL2";
  writeFileSync(path(lock), "locked");
  const result = run(args(out));
  assert.equal(result.edit, path(plan));
  assert.equal(result.source, path(source));
  assert.equal(result.copy, path(out));
  assert.deepEqual(result.warnings, [
    lock +
      " beside the file says a CAD program has it open. The edited copy is written; the firm's file would not be",
  ]);
  rmSync(path(lock));
  assert.deepEqual(readFileSync(path(out)), bytes);
  assert.equal(result.sha256, hash(bytes));
  assert.equal(result.plan, editHash(edit));
  assert.deepEqual(result.diagnostics, lintEdit(edit, read));
  assert.deepEqual(result.checks, await checkEditedCopy(editor, data, read, edit, bytes));
  assert.ok(result.checks.every((c) => c.passed));

  const conflict = "alias." + ext;
  assert.equal(run(args(source), /distinct/).refusedBy, "path");
  run(args("new/../" + source), /distinct|already exists/);
  run(args(out), /already exists/);
  assert.deepEqual(readFileSync(path(out)), bytes);
  linkSync(path(source), path(conflict));
  run(args(conflict), /already exists/);
  assert.equal(lstatSync(path(conflict)).ino, lstatSync(path(source)).ino);
  rmSync(path(conflict));

  for (const target of [source, "missing." + ext]) {
    symlinkSync(target, path(conflict));
    run(args(conflict), /link/);
    assert.equal(readlinkSync(path(conflict)), target);
    assert.ok(!existsSync(path("missing." + ext)));
    rmSync(path(conflict));
  }

  writeFileSync(path(conflict), "keep me");
  run(args(conflict), /already exists/);
  assert.equal(readFileSync(path(conflict), "utf8"), "keep me");
  rmSync(path(conflict));
  mkdirSync(path(conflict));
  run(args(conflict), /no file/);
  assert.ok(lstatSync(path(conflict)).isDirectory());
  rmSync(path(conflict), { recursive: true });
  symlinkSync("new", path("alias-folder"), "dir");
  run(args("alias-folder/" + conflict), /symbolic link/);
  assert.ok(!existsSync(path("new/" + conflict)));
  rmSync(path("alias-folder"));
  run(args("wrong.txt"), /extension/);
  run(args(conflict + "/."), /filename/);
  run(["ab😀", plan, "--out", conflict], /source/);
  run([source, "absent.json", "--out", conflict], /absent.json/);
  run(["missing." + ext, plan, "--out", conflict], /missing/);
  run(args(conflict + "/"), /extension/);
  run([source, plan], /Usage/);
  run([...args(conflict), "--force"], /Usage/);
  run([source, plan, "--in-place", conflict], /Usage/);

  const refuse = (value, reason) => {
    save(value);
    const failure = run(args(conflict), reason);
    assert.ok(!existsSync(path(conflict)));
    assert.deepEqual(JSON.parse(readFileSync(path(plan), "utf8")), value);

    return failure;
  };

  assert.equal(
    refuse({ ...edit, sha256: "0".repeat(64) }, /changed after the edit was planned/).refusedBy,
    "sha256",
  );
  const invalid = { ...edit, statements: [{ kind: "erase", handles: ["FFFFFF"] }] };
  assert.deepEqual(refuse(invalid, /lintEdit gives/).diagnostics, lintEdit(invalid, read));

  const only = {
    areas: [
      [
        [9, 9],
        [-1, -1],
      ],
    ],
  };

  const part = await editor.read(data, only, undefined, true);
  assert.equal(part.model.entities.length, 1);
  const scoped = { ...edit, only };
  save(scoped);
  const accepted = run(args(conflict));
  const partialCopy = readFileSync(path(conflict));
  assert.deepEqual(partialCopy, Buffer.from(editor.edit(data, scoped, part)));
  assert.deepEqual(accepted.checks, await checkEditedCopy(editor, data, part, scoped, partialCopy));
  assert.deepEqual(accepted.diagnostics, lintEdit(scoped, part));
  assert.equal(accepted.plan, editHash(scoped));
  assert.equal(accepted.sha256, hash(partialCopy));
  rmSync(path(conflict));

  const hidden = {
    ...scoped,
    statements: [{ kind: "erase", handles: [read.model.entities[1].handle] }],
  };

  assert.deepEqual(refuse(hidden, /edit-missing/).diagnostics, lintEdit(hidden, part));

  const outside = {
    ...scoped,
    statements: [{ kind: "move", handles: [handle], transform: { by: [40, 20] } }],
  };

  assert.deepEqual(refuse(outside, /edit-only/).diagnostics, lintEdit(outside, part));
  assert.equal(refuse({ ...scoped, sha256: "0".repeat(64) }, /changed after/).refusedBy, "sha256");
  refuse({ ...scoped, sheets: ["not-opened.dxf"] }, /external sheet/);
  refuse({ ...edit, sheets: ["not-opened.dxf"] }, /external sheet/);
  writeFileSync(path(plan), Buffer.from([255, 254]));
  run(args(conflict), /UTF-8/);
  truncateSync(path(plan), 16 * 1024 * 1024 + 1);
  run(args(conflict), /edit-.*json/);
  writeFileSync(path(plan), "{");
  run(args(conflict), /Expected an edit in JSON/);
  assert.ok(!existsSync(path(conflict)));
  assert.deepEqual(readFileSync(path(source)), Buffer.from(data));

  // Two different valid outputs contend for one name. The loser must
  // neither replace nor unlink the winner, including its last bytes.
  const other = "other-" + ext + ".json";
  const second = { ...edit, statements: [] };
  save(edit);
  writeFileSync(path(other), JSON.stringify(second));
  const copies = [bytes, Buffer.from(editor.edit(data, second, read))];

  const contenders = await Promise.all(
    [plan, other].map(
      (input) =>
        new Promise((done, reject) => {
          execFile(
            binary,
            ["write-edit", source, input, "--out", conflict],
            options,
            (error, stdout, stderr) => {
              if (error && error.code !== 1) reject(error);
              else done({ code: error?.code ?? 0, stdout, stderr });
            },
          );
        }),
    ),
  );

  const winner = contenders.findIndex((r) => r.code === 0);
  assert.ok(winner >= 0);
  assert.equal(contenders[1 - winner].code, 1);
  assert.match(contenders[1 - winner].stderr, /already exists/);
  assert.deepEqual(readFileSync(path(conflict)), copies[winner]);
  assert.equal(JSON.parse(contenders[winner].stdout).sha256, hash(copies[winner]));
  assert.deepEqual(readFileSync(path(source)), Buffer.from(data));
  assert.equal(lstatSync(path(conflict)).nlink, 1);
  assert.deepEqual(
    readdirSync(cwd, { recursive: true }).filter((name) =>
      name.split("/").some((p) => p.startsWith(".")),
    ),
    [],
  );
}

try {
  const drawing = createDrawing().line([0, 1], [4, 3]).circle([100, 100], 1).build();
  await test("dxf", dxfEditor, new TextEncoder().encode(toDXF(drawing)));
  await test("dwg", dwgEditor, toDWG(drawing));
  console.log(
    "write-edit checked DXF and DWG, two publication races and " + refusals + " refusals",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
