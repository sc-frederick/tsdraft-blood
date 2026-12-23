import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkEditedCopy, dxfEditor, dxfStructure } from "../src/index.ts";
import { auditExample, auditStructures } from "./check-edit-audit.mjs";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const dir = mkdtempSync(join(tmpdir(), "tsdraft-audit-"));

function run(args, input) {
  return spawnSync(binary, args, {
    input,
    cwd: dir,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

function check(label, result, expected) {
  assert.equal(result.status, 0, label + " " + (result.error?.message ?? result.stderr));
  assert.deepEqual(JSON.parse(result.stdout), expected, label);
}

try {
  const { source, read, edit, written, circle } = await auditExample();
  writeFileSync(join(dir, "original.dxf"), source);
  writeFileSync(join(dir, "read.json"), JSON.stringify(read));
  writeFileSync(join(dir, "edit.json"), JSON.stringify(edit));
  check("from file", run(["dxf-structure", "original.dxf"]), dxfStructure(source));

  for (const [name, data] of auditStructures()) {
    check(name, run(["dxf-structure", "-"], data), dxfStructure(data));
  }

  const args = ["check-edited-dxf", "original.dxf", "read.json", "edit.json", "copy.dxf"];
  const record = dxfEditor.records(written).get(circle);

  const removed = Buffer.from(
    Buffer.from(written).toString().replace(Buffer.from(record).toString(), ""),
  );

  for (const [label, bytes] of [
    ["moved", written],
    ["not moved", source],
    ["missing record", removed],
  ]) {
    writeFileSync(join(dir, "copy.dxf"), bytes);
    check(label, run(args), await checkEditedCopy(dxfEditor, source, read, edit, bytes));
  }

  writeFileSync(join(dir, "edit.json"), "{");
  const error = run(args);
  assert.notEqual(error.status, 0);
  assert.equal(error.stdout, "");
  console.log("Checked standalone DXF structure and edited-copy reports.");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
