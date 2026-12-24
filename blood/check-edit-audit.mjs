// These tests count completed native replies, not attempted calls. A
// fallback that returns an identical report cannot pass a native case.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  createDrawing,
  toDXF,
  toDWG,
  dxfEditor,
  dwgEditor,
  dxfStructure,
  checkEditedCopy,
  editDrawing,
} from "../src/index.ts";
import permit from "../examples/plan-set/set.ts";
import { editAuditAPI, registerAuditEditors } from "./edit-audit.mjs";

const encode = (s) => new TextEncoder().encode(s);
const decode = (b) => new TextDecoder().decode(b);
const move = (h) => ({ kind: "move", handles: [h], transform: { by: [1.25, -2] } });

const plan = (read, statements = [], file = "a.dxf") => ({
  format: 0,
  name: "R1",
  file,
  sha256: read.sha256,
  statements,
});

export function auditDrawing() {
  const d = createDrawing();
  d.layer("Ink", { color: 1 }, () => d.line([1, 2], [3, 4]));
  d.circle([7, 8], 2);
  d.text([10, 12], "Check", { height: 1 });

  return d.build();
}

export function auditStructures() {
  const entities = "0\nSECTION\n2\nENTITIES\n";
  const end = "0\nENDSEC\n0\nEOF\n";

  return [
    ["empty", encode("")],
    ["binary", encode("AutoCAD Binary DXF\r\n")],
    ["invalid", encode("letter\nx\n")],
    ["missing value", encode("0\nSECTION\n2\n")],
    [
      "references",
      encode(
        entities + "0\nLINE\n5\nABC\n8\nLost\n330\n43\n0\nTEXT\n5\n00abc\n7\nFont\n6\nDASH\n" + end,
      ),
    ],
    [
      "plot style",
      encode(
        "0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n0\nLAYER\n5\nA\n2\nBlue\n0\nENDTAB\n" + end,
      ),
    ],
    [
      "block links",
      encode(
        "0\nBLOCK_RECORD\n2\nB\n5\n33\n102\n{BLKREFS\n331\nFF\n102\n}\n0\nLINE\n5\nFF\n0\nINSERT\n2\nB\n5\n10\n0\nEOF\n",
      ),
    ],
    [
      "past seed",
      encode(
        "0\nSECTION\n2\nHEADER\n9\n$HANDSEED\n5\nA\n9\n$X\n330\nFF\n0\nENDSEC\n" +
          entities +
          "0\nLINE\n5\nB\n8\n" +
          "é".repeat(240) +
          "\n" +
          end,
      ),
    ],
    [
      "legacy",
      Buffer.from(
        "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1015\n0\nENDSEC\n" +
          entities +
          "0\nLINE\n8\ncafé\n" +
          end,
        "latin1",
      ),
    ],
    ["bom", encode("\ufeff" + entities + "0\nCIRCLE\n5\nA\n8\nRésultat\n" + end)],
  ];
}

export async function auditExample() {
  const source = Buffer.concat([Buffer.alloc(7), encode(toDXF(auditDrawing()))]).subarray(7);
  const read = await dxfEditor.read(source);
  const [line, circle, text] = read.model.entities.map((e) => e.handle);
  const edit = plan(read, [move(line)]);
  const written = dxfEditor.edit(source, edit, read);

  return { source, read, line, circle, text, edit, written };
}

// The public call has Blood check a DXF and TypeScript a DWG, each the quicker one there.
async function checkAuditFormats(engine, asked) {
  for (const [editor, base, make, answers] of [
    [engine.dxfEditor, dxfEditor, (d) => encode(toDXF(d)), 1],
    [engine.dwgEditor, dwgEditor, toDWG, 0],
  ]) {
    const source = make(auditDrawing());
    const read = await base.read(source);
    const edit = plan(read, [move(read.model.entities[0].handle)]);
    const written = base.edit(source, edit, read);
    const before = asked();
    assert.deepEqual(
      await engine.checkEditedCopy(editor, source, read, edit, written),
      await checkEditedCopy(base, source, read, edit, written),
    );
    assert.equal(asked() - before, answers);
  }
}

export async function checkEditAudit(call) {
  await checkAuditReports(call);
  const { createAdapters, createEngine } = await import("./engine.mjs");
  let native = 0;

  const count = (name, ...args) => {
    const result = call(name, ...args);

    if (name === "tsdraft_edit_audit" && result?.length > 4) native++;

    return result;
  };

  await checkAuditFormats(createEngine(count), () => native);
  native = 0;
  const engine = createAdapters(count);

  assert.equal(engine.dxfEditor.structure, engine.dxfStructure);
  const { source, read, edit, written } = await auditExample();
  assert.deepEqual(
    await engine.checkEditedCopy(engine.dxfEditor, source, read, edit, written),
    await checkEditedCopy(dxfEditor, source, read, edit, written),
  );
  assert.equal(native, 1, "registered engine DXF editor must reach the native audit");
}

export async function checkAuditReports(call) {
  const hits = [0, 0, 0];
  let errors = 0;
  let attempts = 0;
  let retries = 0;

  function counted(name, input, ...args) {
    const out = call(name, input, ...args);

    if (name === "tsdraft_edit_audit") {
      attempts++;
      const op = new DataView(input.buffer, input.byteOffset, 4).getUint32(0, true);

      if (out?.length === 4) retries++;
      else if (out?.length) hits[op]++;
    }

    return out;
  }

  const api = editAuditAPI(counted);

  const composed = {
    ...dxfEditor,
    structure: api.dxfStructure,
    read: (...args) => dxfEditor.read(...args),
  };

  const dwg = { ...dwgEditor };
  registerAuditEditors(composed, dwg);
  const { source, read, line, circle, text, edit, written } = await auditExample();
  const original = Buffer.from(source);

  function structure(label, bytes) {
    const n = hits[0];
    const expected = dxfStructure(bytes);
    assert.deepEqual(api.dxfStructure(bytes), expected, label);
    assert.equal(hits[0], n + 1, label + " native structure");

    if (expected.count) errors++;
  }

  structure("offset source", source);

  for (const [label, bytes] of auditStructures()) structure(label, bytes);

  // Past the first record, which Blood leaves to TypeScript when it is odd.
  for (const s of ["\u00a0", "\u3000", "\ufeff", "\u0085", "\u200b"]) {
    const name = "space " + s.codePointAt(0).toString(16);
    const start = "0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n";
    structure(name + " by a code", encode(start + s + "0" + s + "\nENDSEC\n0\nEOF\n"));
    structure(name + " by a value", encode(start + "0\n" + s + "ENDSEC" + s + "\n0\nEOF\n"));
    structure(name + " by the end", encode(start + "0\nENDSEC\n0\nEOF" + s + "\n"));
  }

  const many = Array.from(
    { length: 10012 },
    (_, i) => "0\nLINE\n5\n" + (i + 1).toString(16) + "\n8\nMissing\n",
  ).join("");

  structure("defect cap", encode("0\nSECTION\n2\nENTITIES\n" + many + "0\nENDSEC\n0\nEOF\n"));
  assert.ok(retries > 0);

  async function audit(label, editor, input, r, e, copy, native = true) {
    const op = editor === dwg || editor === dwgEditor ? 2 : 1;
    const base = op === 2 ? dwgEditor : dxfEditor;
    const before = hits[op];
    const expected = await checkEditedCopy(base, input, r, e, copy);
    const actual = await api.checkEditedCopy(editor, input, r, e, copy);
    assert.deepEqual(actual, expected, label);

    if (native) assert.equal(hits[op], before + 1, label + " native audit");

    if (expected.some((row) => !row.passed)) errors++;

    return actual;
  }

  await audit("registered editor", composed, source, read, edit, written);
  await audit("incorrect move", dxfEditor, source, read, edit, source);
  const digest = { ...edit, sha256: "0".repeat(64) };
  const mismatch = await audit("source digest", composed, source, read, digest, written);
  assert.equal(mismatch[3].passed, false);

  const only = {
    areas: [
      [
        [0, 0],
        [5, 6],
      ],
    ],
  };

  const part = await dxfEditor.read(source, only);
  await audit(
    "partial geometry",
    composed,
    source,
    part,
    { ...plan(part, [move(line)]), only },
    written,
  );
  const records = dxfEditor.records(written);
  const held = decode(records.get(circle));
  const other = decode(records.get(text));

  const replace = (a, b) => {
    const raw = decode(written);
    const result = raw.replace(a, () => b);
    assert.notEqual(raw, result);

    return encode(result);
  };

  for (const [label, copy] of [
    ["untouched bytes", replace(held, held.replace("CIRCLE", "circle"))],
    ["new reference", replace(held, held + "330\r\nFFF0\r\n")],
    ["missing record", replace(held, "")],
    ["extra record", replace(held, held + held)],
    ["reordered", replace(held + other, other + held)],
    ["different text", replace("Check", "Changed")],
  ]) {
    const report = await audit(label, composed, source, read, edit, copy);
    assert.equal(report[2].passed, false, label);
  }

  for (const statement of [
    { kind: "erase", handles: [circle] },
    { kind: "change", handle: text, changes: { text: "Replacement" } },
    { kind: "copy", handles: [line], transform: { by: [5, 6] } },
    { kind: "layer", name: "Ink", changes: { color: 3 } },
  ]) {
    const action = plan(read, [statement]);
    const copy = dxfEditor.edit(source, action, read);
    await audit(statement.kind, composed, source, read, action, copy);
    await audit("missed " + statement.kind, composed, source, read, action, source);
  }

  const add = (r) =>
    editDrawing({ file: "a.dxf", name: "R1", sha256: r.sha256 }, (e) =>
      e.model((m) => m.layer("0", () => m.line([8, 9], [10, 11]))),
    ).build(r);

  const added = dxfEditor.edit(source, add(read), read);
  await audit("add", composed, source, read, add(read), added);
  const wrongHeader = encode(decode(added).replace("$HANDSEED", "$BADSEED"));
  const header = await audit("unexpected header", composed, source, read, add(read), wrongHeader);
  assert.ok(header[2].problems.some((p) => p.startsWith("the header changed")));
  const prior = await dxfEditor.read(added);
  await audit(
    "replay",
    composed,
    added,
    prior,
    add(prior),
    dxfEditor.edit(added, add(prior), prior),
  );
  const drop = plan(prior);
  await audit("drop previous", composed, added, prior, drop, dxfEditor.edit(added, drop, prior));
  const project = encode(toDXF(permit));
  structure("permit", project);
  const sheet = await dxfEditor.read(project);
  await audit("permit", composed, project, sheet, plan(sheet), project);

  const repath = plan(sheet, [
    { kind: "xref", name: sheet.xrefs[0].name, changes: { path: "updated-border.dwg" } },
  ]);

  const attached = dxfEditor.edit(project, repath, sheet);
  await audit("xref path", composed, project, sheet, repath, attached);
  const missed = await audit("xref not repathed", composed, project, sheet, repath, project);
  assert.ok(missed[2].problems.some((p) => p.includes("differs at byte")));

  for (const [label, file] of [
    ["authored", toDWG(auditDrawing())],
    ["workshop", readFileSync(new URL("../test/workshop.dwg", import.meta.url))],
    ["permit", toDWG(permit)],
  ]) {
    const r = await dwgEditor.read(file);
    const e = plan(r, [], "a.dwg");
    await audit("DWG " + label, dwg, file, r, e, file);

    if (label === "authored") {
      const action = plan(r, [move(r.model.entities[0].handle)], "a.dwg");
      await audit("DWG move", dwg, file, r, action, dwgEditor.edit(file, action, r));
      await audit("DWG missed move", dwg, file, r, action, file);
    }
  }

  const calls = attempts;
  let reads = 0;

  const custom = {
    ...composed,
    structure: dxfStructure,
    async read() {
      reads++;
      throw new Error("custom reader diagnostic");
    },
  };

  const fail = await api.checkEditedCopy(custom, source, read, edit, written);
  assert.deepEqual(fail[0].problems, ["the written file does not read: custom reader diagnostic"]);
  assert.equal(reads, 1);
  assert.equal(attempts, calls);
  const registeredRead = composed.read;
  composed.read = custom.read;
  const changed = await api.checkEditedCopy(composed, source, read, edit, written);
  composed.read = registeredRead;
  assert.deepEqual(changed[0], fail[0]);
  assert.equal(reads, 2);
  const beforeProxy = attempts;

  const getter = {
    ...edit,
    get name() {
      return edit.name;
    },
  };

  await audit("accessor", dxfEditor, source, read, getter, written, false);
  await audit("proxy", dxfEditor, source, read, new Proxy(edit, {}), written, false);
  assert.equal(attempts, beforeProxy);
  assert.deepEqual(source, original);
  assert.ok(errors >= 15);
  assert.equal(
    call("tsdraft_edit_audit", Uint8Array.of(0, 0, 0, 0, 255, 255, 255, 255), 256, true)?.length ??
      0,
    0,
  );
  console.log("Edit audit native replies", hits, "negative cases", errors, "size retries", retries);
}
