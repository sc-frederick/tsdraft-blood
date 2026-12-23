// The write driver reads only the paths we supply. Neither side needs
// actual files for the xrefs of the synthetic host.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import {
  createDrawing,
  toDWG,
  toDXF,
  dwgEditor,
  dxfEditor,
  checkEditedCopy,
  editedRead,
  lintEdit,
} from "../src/index.ts";
import { readDWGBytes } from "../src/read/dwg/reader.ts";
import { Records } from "../src/write/dwg/edit-records.ts";
import { copyOf } from "../src/write/dwg/edit.ts";
import { editHash } from "../cli/src/edit-hash.ts";

const driver = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/write-check"));
const dir = mkdtempSync(join(tmpdir(), "tsdraft-repath-"));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const xref = (name, path) => ({ kind: "xref", name, changes: { path } });
let copies = 0;
let checked = 0;
let refused = 0;

function run(mode, inputs, reason) {
  const paths = inputs.map((input, i) => {
    const path = join(dir, String(i));
    writeFileSync(path, input instanceof Uint8Array ? input : JSON.stringify(input));

    return path;
  });

  const result = spawnSync(driver, [mode, ...paths], {
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
  });

  assert.ifError(result.error);
  assert.equal(result.status, reason ? 1 : 0, mode + " " + result.stderr);

  if (reason) {
    assert.equal(result.stdout, "");
    assert.match(result.stderr, reason);
    refused++;

    return;
  }

  return JSON.parse(result.stdout);
}

// Preserve the record's schema, handle, and valid frame and file checksums.
// This makes a byte change invisible to a comparison of projected xrefs.
function changeRecord(bytes, handle, fields) {
  const { document } = readDWGBytes(bytes);
  const records = new Records(document);
  const index = records.indexOfHex(handle);
  assert.notEqual(index, undefined);
  assert.equal(records.kind(index), "BLOCK_RECORD");
  const { rec, pad } = records.decoded(index);
  const changed = records.encode(index, { ...rec, ...fields }, pad);

  return copyOf(document, { records: new Map([[index, changed]]) });
}

async function exercise(format, editor, source) {
  const read = await editor.read(source, undefined, undefined, true);

  const plan = (...statements) => ({
    format: 0,
    file: "host." + format,
    sha256: read.sha256,
    name: "Relocate",
    statements,
  });

  const mode = "repath-" + format;
  const auditMode = "repath-audit-" + format;

  const write = async (edit) => {
    const expected = editor.edit(source, edit, read);
    const actual = run(mode, [source, edit]);
    const copy = Buffer.from(actual.written, "base64");

    // DWG can repack unchanged pages. Compare the ordered object and
    // section bytes even when the edit gives the existing path again.
    if (format === "dwg" && digest(expected) === digest(source)) {
      const got = editor.records(copy);
      const held = editor.records(expected);
      assert.deepEqual([...got.keys()], [...held.keys()]);

      for (const [key, bytes] of held) assert.equal(Buffer.compare(got.get(key), bytes), 0, key);
    } else assert.equal(digest(copy), digest(expected));
    assert.equal(actual.sha256, digest(copy));
    assert.equal(actual.plan, editHash(edit));
    assert.deepEqual(actual.diagnostics, lintEdit(edit, read));
    assert.deepEqual(actual.checks, await checkEditedCopy(editor, source, read, edit, copy));
    assert.ok(actual.checks.every((c) => c.passed));
    assert.deepEqual((await editor.read(copy)).xrefs, editedRead(read, edit).xrefs);
    copies++;

    return copy;
  };

  const audit = async (edit, copy, pass = false) => {
    const expected = await checkEditedCopy(editor, source, read, edit, copy);
    const actual = run(auditMode, [source, edit, read, copy]);
    assert.deepEqual(actual, expected);
    assert.equal(
      actual.every((c) => c.passed),
      pass,
    );
    assert.equal(actual[2].check, "before-after");
    assert.equal(actual[2].passed, pass);
    checked++;

    return actual[2].problems;
  };

  const first = xref("base", "..\\1_Model\\A-101 PLAN.dwg");
  const edit = plan(first);
  const copy = await write(edit);
  await audit(edit, copy, true);
  await audit(edit, source);
  const both = plan(xref("survey", "D:/Plans/Études/図面.DWG"), first);
  const double = await write(both);
  await audit(both, double, true);
  await audit(edit, double);
  await audit(both, copy);
  await audit(edit, editor.edit(source, plan(xref("BASE", "wrong.dwg")), read));
  const same = plan(xref("BASE", "base.dwg"));
  await write(same);
  await audit(same, source, true);
  await audit(same, copy);
  await write(plan(xref("BASE", "\\\\server\\jobs\\日本語.dwg")));

  if (format === "dwg") {
    const [base, survey] = read.xrefs;
    // An incomplete legacy escape is a legal folder name. The audit
    // compares the exact reference encoding, even for a supplied copy.
    const literal = plan(xref("BASE", "sub\\U+0041\\M+base.dwg"));
    await audit(literal, editor.edit(source, literal, read), true);
    await audit(edit, editor.edit(source, literal, read));
    const { document } = readDWGBytes(copy);
    const name = "AcDb:AuxHeader";
    const aux = document.container.sections.find((s) => s.name === name).data.slice();
    aux[0] ^= 1;
    const different = copyOf(document, { sections: new Map([[name, aux]]) });
    assert.deepEqual(await audit(edit, different), [
      "the record section " + name + " changed, and the edit does not change it",
    ]);

    for (const ref of [base, survey, read.blocks.find((b) => b.name === "TREE")]) {
      const bad = changeRecord(copy, ref.handle, { description: "Extra" });
      assert.deepEqual((await editor.read(bad)).xrefs, (await editor.read(copy)).xrefs);
      const errors = await audit(edit, bad);
      assert.deepEqual(errors, [
        "the record " + ref.handle + " changed, and the edit does not change it",
      ]);
    }

    await audit(edit, changeRecord(copy, base.handle, { insertUnits: 4 }));
    const altered = changeRecord(source, base.handle, { description: "Kept on source" });
    const preserved = await editor.read(altered, undefined, undefined, true);
    const patch = { ...edit, sha256: preserved.sha256 };
    const kept = editor.edit(altered, patch, preserved);
    assert.deepEqual(
      run(auditMode, [altered, patch, preserved, kept]),
      await checkEditedCopy(editor, altered, preserved, patch, kept),
    );
    const dropped = run(auditMode, [altered, patch, preserved, copy]);
    assert.deepEqual(dropped, await checkEditedCopy(editor, altered, preserved, patch, copy));
    assert.equal(dropped[2].passed, false);
    checked += 2;
    await audit(edit, changeRecord(copy, base.handle, { isOverlaidXref: 1 }));
    await audit(same, changeRecord(source, base.handle, { description: "Not the same" }));
    const forged = structuredClone(read);
    forged.xrefs[0].path = first.changes.path;
    run(auditMode, [source, edit, forged, copy], /does not match the source/);
  } else {
    await audit(edit, Buffer.concat([copy, Buffer.from("after EOF")]));
  }

  for (const [statements, reason] of [
    [[xref("NONE", "x.dwg")], /holds no xref/],
    [[xref("TREE", "x.dwg")], /is a block/],
    [[xref("BASE", "bad.dxf")], /cannot end/],
    [[xref("BASE", " leading.dwg")], /starts or ends/],
    [[xref("BASE", "bad*.dwg")], /cannot hold/],
    [[xref("BASE", "prefix\\M+10041.dwg")], /backslash before/],
    [[first, xref("BASE", "again.dwg")], /both reach/],
    [[first, { kind: "erase", handles: [read.model.entities[0].handle] }], /holds nothing else/],
  ]) {
    const invalid = plan(...statements);
    assert.ok(
      lintEdit(invalid, read).some((d) => d.severity === "error" && reason.test(d.message)),
    );
    run(mode, [source, invalid], reason);
  }

  run(mode, [source, { ...edit, sheets: ["other.dxf"] }], /names no sheets/);
  run(mode, [source, { ...edit, sha256: "0".repeat(64) }], /changed after/);
  run(format, [source, edit], /cannot check a new xref path/);
  run("job-" + format, [source, edit], /cannot check a new xref path/);
}

try {
  const d = createDrawing({ units: "ft" });
  d.xref("BASE", "base.dwg", { attach: true });
  d.xref("SURVEY", "survey.dwg");
  d.block("TREE", {}, () => d.circle([0, 0], 1));
  d.insert("BASE", [0, 0]);
  d.insert("SURVEY", [1, 1]);
  d.insert("TREE", [5, 5]);
  const host = d.build();
  await exercise("dwg", dwgEditor, toDWG(host));
  await exercise("dxf", dxfEditor, new TextEncoder().encode(toDXF(host)));
  console.log(
    "Xref paths agreed on " + copies + " copies, " + checked + " audits, " + refused + " refusals",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
