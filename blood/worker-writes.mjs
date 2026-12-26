// Edited copies of a file, the audits of right and wrong copies, and a set's PDF.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as reference from "../src/index.ts";
import { storedPng } from "../src/raster.ts";
import { readDWGBytes } from "../src/read/dwg/reader.ts";
import { Records } from "../src/write/dwg/edit-records.ts";
import { copyOf } from "../src/write/dwg/edit.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { frameData, frameFile, linkedFrame } from "../test/ole-drawing.ts";
import { withArrays, withFrame } from "./check-import-dwg-fields.mjs";

const { createDrawing, editDrawing, toDWG, toDXF } = reference;
const move = (...handles) => ({ kind: "move", handles, transform: { by: [1.25, -2] } });
const erase = (...handles) => ({ kind: "erase", handles });
const change = (handle, changes) => ({ kind: "change", handle, changes });
const xref = (name, path) => ({ kind: "xref", name, changes: { path } });
const whole = { geometry: true, oleObjects: true, olePictures: true };

const formats = (drawing) => [
  ["dxf", new TextEncoder().encode(toDXF(drawing))],
  ["dwg", toDWG(drawing)],
];

// The right copies and reads come from TypeScript, so that each side is asked the same.
function writer({ library, record }, group, ext, bytes) {
  const [editor, own] = ["dxf", "dwg"].includes(ext)
    ? [library[ext + "Editor"], reference[ext + "Editor"]]
    : [];

  const reader = ext === "dwg" ? library.readDWG : library.readDXF;
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const named = (label) => `${group} ${label} ${ext}`;

  const plan = (statements, extra = {}) => ({
    format: 0,
    file: "closed/source." + ext,
    sha256,
    name: "rev-1",
    statements,
    ...extra,
  });

  const read = (label, only, data = bytes) =>
    record(named("read " + label), () => editor.read(data, only, undefined, true));

  async function audit(label, edit, copy, passes, given, data = bytes) {
    const report = await record(named("audit " + label), () =>
      library.checkEditedCopy(editor, data, given, edit, copy),
    );

    assert.equal(
      report.every((c) => c.passed),
      passes,
      named(label),
    );

    return report;
  }

  async function write(label, edit, given, data = bytes) {
    const found = await record(named("lint " + label), () => library.lintEdit(edit, given));
    const copy = await record(named("write " + label), () => editor.edit(data, edit, given));

    if (found.some((d) => d.severity === "error")) {
      assert.equal(copy, undefined, named(label));

      return;
    }

    await audit(label, edit, copy, true, given, data);
    const after = await record(named("edited " + label), () => library.editedRead(given, edit));
    const blocks = reference.addedBlocks(given, after);
    await record(named("reread " + label), () => reader(copy, { ...whole, blocks }));

    return copy;
  }

  const wrong = (edit, given, data = bytes) => own.edit(data, edit, given);

  return { plan, read, audit, write, wrong, sha256 };
}

async function basic(bench) {
  const d = createDrawing();
  d.layer("Ink", { color: 1 }, () => d.line([1, 2], [3, 4]));
  d.circle([7, 8], 2);
  d.text([10, 12], "Check", { height: 1 });

  for (const [ext, bytes] of formats(d.build())) {
    const { plan, read, audit, write, wrong, sha256 } = writer(bench, "basic", ext, bytes);
    const given = await read("whole");
    const [line, circle, text] = given.model.entities.map((e) => e.handle);
    const action = plan([move(line)]);
    await write("move", action, given);
    await audit("not moved", action, bytes, false, given);
    await audit(
      "moved too much",
      action,
      wrong(plan([move(line), move(circle)]), given),
      false,
      given,
    );
    await write("nothing", plan([]), given);
    await write("erase", plan([erase(circle)]), given);
    await write("text", plan([change(text, { text: "Replacement" })]), given);
    await write("layer", plan([{ kind: "layer", name: "Ink", changes: { color: 3 } }]), given);
    const transform = { by: [4, 5] };
    await write("copy", plan([{ kind: "copy", handles: [circle], transform }]), given);
    const source = { file: "closed/source." + ext, name: "rev-1", sha256 };

    const added = editDrawing(source, (e) =>
      e.model((m) => {
        m.layer("0", () => m.line([8, 9], [10, 11]));
        m.block("DetailMark", {}, () => m.line([0, 0], [1, 0]));
        m.insert("DetailMark", [3, 3]);
      }),
    ).build(given);

    await write("additions", added, given);

    for (const [label, edit] of [
      ["unknown handle", plan([erase("FFFFFF")])],
      ["moved and erased", plan([move(line), erase(line)])],
      ["two refusals", plan([change(circle, { layer: "Absent" }), erase("FFFFFF")])],
      ["stale", plan([move(line)], { sha256: "0".repeat(64) })],
    ])
      await write(label, edit, given);
  }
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

const area = (from, to) => ({ areas: [[from, to]] });

// The plan selects geometry, never the records to audit. Change a hidden
// record without changing the filtered read to exercise that distinction.
async function scoped(bench) {
  const near = area([10, 10], [0, 0]);
  const sheet = { layouts: ["plan", "PLAN"] };
  const both = { ...sheet, ...area([110, 110], [130, 130]) };

  for (const [ext, bytes] of formats(withLayouts())) {
    const { plan, read, audit, write, wrong } = writer(bench, "scoped", ext, bytes);
    const full = await read("whole");
    const part = await read("area", near);
    const page = await read("sheet", sheet);
    const union = await read("both", both);
    const [wall, far] = full.model.entities.map((e) => e.handle);
    const [paper, hidden] = full.layouts.map((l) => l.entities[0].handle);
    assert.equal(part.model.entities.length, 1);
    assert.equal(page.layouts[1].entities, undefined);
    assert.equal(union.model.entities.length, 2);
    const action = plan([move(wall)], { only: near });
    await write("area", action, part);
    await write("sheet", plan([move(wall), move(paper)], { only: sheet }), page);
    await write("both", plan([erase(far), move(paper)], { only: both }), union);
    const { statements: _, ...header } = plan([]);

    const mark = editDrawing({ ...header, only: sheet }, (b) =>
      b.layout("Plan", (d) => d.line([1, 1], [3, 1])),
    ).build(page);

    const marked = await write("mark", mark, page);
    const again = await read("marked", near, marked);
    await write("repeat", plan([], { only: near, sha256: again.sha256 }), again, marked);

    const outside = editDrawing({ ...header, only: near }, (b) =>
      b.model((d) => d.line([121, 121], [125, 122])),
    ).build(part);

    await audit("outside the area", outside, wrong(outside, part), false, part);
    const by = { by: [60, 0] };

    for (const [label, only, before, statement] of [
      ["erase past the area", near, part, erase(far)],
      ["erase on another sheet", sheet, page, erase(hidden)],
      ["move out", near, part, { kind: "move", handles: [wall], transform: by }],
      ["copy out", sheet, page, { kind: "copy", handles: [wall], transform: by }],
    ])
      await write(label, plan([statement], { only }), before);

    for (const target of [far, hidden]) {
      const altered = wrong(plan([move(wall), move(target)]), full);
      const report = await audit("unseen " + target, action, altered, false, part);
      const { problems } = report.find((c) => c.check === "before-after");
      assert.ok(problems.some((p) => p.includes("record " + target + " changed")));
    }
  }
}

// Preserve the record's schema, handle, and valid frame and file checksums.
// This makes a byte change invisible to a comparison of projected xrefs.
function changeRecord(bytes, handle, fields) {
  const { document } = readDWGBytes(bytes);
  const records = new Records(document);
  const index = records.indexOfHex(handle);
  assert.equal(records.kind(index), "BLOCK_RECORD");
  const { rec, pad } = records.decoded(index);
  const changed = records.encode(index, { ...rec, ...fields }, pad);

  return copyOf(document, { records: new Map([[index, changed]]) });
}

function withSection(bytes, name) {
  const { document } = readDWGBytes(bytes);
  const data = document.container.sections.find((s) => s.name === name).data.slice();
  data[0] ^= 1;

  return copyOf(document, { sections: new Map([[name, data]]) });
}

async function repaths(bench) {
  const d = createDrawing({ units: "ft" });
  d.xref("BASE", "base.dwg", { attach: true });
  d.xref("SURVEY", "survey.dwg");
  d.block("TREE", {}, () => d.circle([0, 0], 1));
  d.insert("BASE", [0, 0]);
  d.insert("SURVEY", [1, 1]);
  d.insert("TREE", [5, 5]);

  for (const [ext, bytes] of formats(d.build())) {
    const { plan, read, audit, write, wrong } = writer(bench, "repath", ext, bytes);
    const given = await read("whole");
    const first = xref("base", "..\\1_Model\\A-101 PLAN.dwg");
    const edit = plan([first]);
    const both = plan([xref("survey", "D:/Plans/Études/図面.DWG"), first]);
    const same = plan([xref("BASE", "base.dwg")]);
    const copy = await write("one", edit, given);
    const double = await write("two", both, given);
    await write("same path", same, given);
    await write("server path", plan([xref("BASE", "\\\\server\\jobs\\日本語.dwg")]), given);
    await audit("not repathed", edit, bytes, false, given);
    await audit("one too many", edit, double, false, given);
    await audit("one too few", both, copy, false, given);
    await audit(
      "another path",
      edit,
      wrong(plan([xref("BASE", "wrong.dwg")]), given),
      false,
      given,
    );
    await audit("not the same", same, copy, false, given);

    if (ext === "dwg") {
      const [base, survey] = given.xrefs;
      const tree = given.blocks.find((b) => b.name === "TREE");
      // An incomplete legacy escape is a legal folder name. The audit
      // compares the exact reference encoding, even for a supplied copy.
      const literal = plan([xref("BASE", "sub\\U+0041\\M+base.dwg")]);
      await write("escape in a path", literal, given);
      await audit("escaped", edit, wrong(literal, given), false, given);
      await audit("other section", edit, withSection(copy, "AcDb:AuxHeader"), false, given);

      for (const [i, [handle, fields]] of [
        [base.handle, { description: "Extra" }],
        [survey.handle, { description: "Extra" }],
        [tree.handle, { description: "Extra" }],
        [base.handle, { insertUnits: 4 }],
        [base.handle, { isOverlaidXref: 1 }],
      ].entries())
        await audit("other record " + i, edit, changeRecord(copy, handle, fields), false, given);
      const described = changeRecord(bytes, base.handle, { description: "Kept on source" });
      await audit("same, described", same, described, false, given);
      const kept = await read("described", undefined, described);
      const patch = { ...edit, sha256: kept.sha256 };
      await write("described", patch, kept, described);
      await audit("description lost", patch, copy, false, kept, described);
    } else {
      const longer = Buffer.concat([copy, Buffer.from("after EOF")]);
      await audit("after the end", edit, longer, false, given);
    }

    for (const [label, statements] of [
      ["no such xref", [xref("NONE", "x.dwg")]],
      ["a block", [xref("TREE", "x.dwg")]],
      ["a DXF path", [xref("BASE", "bad.dxf")]],
      ["a leading space", [xref("BASE", " leading.dwg")]],
      ["a wildcard", [xref("BASE", "bad*.dwg")]],
      ["an escape", [xref("BASE", "prefix\\M+10041.dwg")]],
      ["twice", [first, xref("BASE", "again.dwg")]],
      ["beside another", [first, erase(given.model.entities[0].handle)]],
    ])
      await write(label, plan(statements), given);
  }
}

// A single paper-space mark on a large model, and what a read says of embedded frames.
async function files(bench) {
  const { library, record } = bench;

  for (const [ext, bytes] of formats(permit)) {
    const { plan, read, write } = writer(bench, "permit", ext, bytes);
    const given = await read("whole");
    const { statements: _, ...header } = plan([]);

    const edit = editDrawing(header, (e) =>
      e.layout("C-101", (sheet) => sheet.layer("0", () => sheet.line([1, 2], [4, 5]))),
    ).build(given);

    await write("mark", edit, given);
  }

  for (const [i, data] of [frameData(), linkedFrame("C:/Reports/Loads.xlsx", true)].entries()) {
    await record("frame dxf " + i, () => library.readDXF(frameFile(data), whole));
    await record("frame dwg " + i, () => library.readDWG(withFrame(data), whole));
  }

  // A block can overflow the shared geometry budget yet fit in the independent block budget.
  const array = "0\nINSERT\n2\nDETAIL\n70\n1000\n71\n350\n44\n1\n45\n1\n";

  const blocks = ["A", "B"]
    .map((h) => `0\nBLOCK\n330\n${h}\n2\nPART${h}\n${array}0\nENDBLK\n`)
    .join("");

  const file =
    `0\nSECTION\n2\nBLOCKS\n${blocks}0\nENDSEC\n0\nSECTION\n2\nENTITIES\n` +
    "0\nINSERT\n2\nPARTB\n0\nENDSEC\n0\nEOF\n";

  await record("large blocks dxf", () => library.readDXF(file, { ...whole, blocks: ["B"] }));
  await record("large arrays dwg", () => library.readDWG(withArrays(), whole));
  const old = createDrawing({ dxf: "R12" }).line([0, 0], [1, 2]).build();
  const { plan, read, write } = writer(bench, "R12", "dxf", new TextEncoder().encode(toDXF(old)));
  await write("nothing", plan([]), await read("whole"));
}

const page = (name, body) =>
  `<svg data-picture="3" data-layout="${name}" data-paper="ANSI A" viewBox="0 -8 11 8">${body}</svg>`;

const line = (layer) =>
  `<line data-layer="${layer}" x1="0" y1="0" x2="3" y2="2" stroke="#003399"/>`;

const label = (layer, font, transform = "") =>
  `<text data-layer="${layer}" data-font="${font}" data-height="1" fill="#000000" ${transform}>/F4 /oc5 /OC /oc6 BDC (\\) Ω</text>`;

async function plots({ library, record }) {
  const layers = Array.from({ length: 110 }, (_, i) => line("Layer " + i));

  const a = page("A", label("A&amp;B", "Arial") + layers.join("") + label("/oc4", "Courier New"));

  const b = page(
    "B",
    label("B", "Times New Roman", 'transform="scale(0)"') +
      label("/oc4", "Courier New") +
      layers.toReversed().join("") +
      label("A&amp;B", "Arial"),
  );

  const link = '<rect x="1" y="-2" width="1" height="1" visibility="hidden" data-link="B"/>';
  const form = '<g opacity="0.3">' + line("New") + label("/oc4", "Arial") + "</g>";

  const shade =
    '<defs><linearGradient id="s" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1" y2="0" spreadMethod="pad" gradientTransform="matrix(2 0 0 3 0 0)"><stop offset="0" stop-color="#bbaacc"/><stop offset="1" stop-color="#0102ff"/></linearGradient></defs><path d="M 0 0 L 2 0 L 1 2 Z" fill="url(#s)" stroke="none"/>';

  const png = Buffer.from(storedPng(1, 1, 4, Uint8Array.of(10, 20, 30, 127))).toString("base64");
  const image = `<defs><image id="r" width="1" height="1" preserveAspectRatio="none" href="data:image/png;base64,${png}"/></defs><use href="#r" data-layer="Photo"/>`;

  // More layers than a set of drawings has, and a page several times as long as its picture.
  const many = Array.from({ length: 16384 }, (_, i) => line(i)).join("");
  const steps = " L 1 1 L 2 2".repeat(160);
  const long = `<path d="M 0 0${steps}" data-layer="9999" transform="translate(123456789.0123 987654321.0543)" fill="none" stroke="#000000"/>`;
  const again = page("Again", image);

  for (const [name, sheets] of [
    ["permit", permit.layouts.map(({ name }) => reference.toSVG(permit, { layout: name, xrefs }))],
    [
      "mixed",
      [
        a,
        a,
        b,
        page("Blank", ""),
        page("Link", "<g>" + link + "</g>"),
        page("Form", form),
        page("Shade", shade),
        page("Image", image),
        b,
        again,
        a,
      ],
    ],
    ["large", [page("Layers", many), page("One more", line("new")), page("Long", long)]],
  ]) {
    await record("plot " + name, () => library.svgToPDF(sheets, { title: "Combined • Set" }));

    for (const [i, sheet] of sheets.entries())
      await record(`plot ${name} ${i}`, () => library.svgToPDF([sheet]));
  }
}

export async function cases(bench) {
  await basic(bench);
  await scoped(bench);
  await repaths(bench);
  await files(bench);
  await plots(bench);
}
