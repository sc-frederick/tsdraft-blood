// Drive the standalone editor using a real filtered read, never a synthetic
// "only" attached to a full read. A refusal must leave stdout empty.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import {
  checkDrawingRead,
  checkEdit,
  createDrawing,
  dwgEditor,
  dxfEditor,
  editDrawing,
  lintEdit,
  rectangleRoute,
  toDWG,
  toDXF,
} from "../src/index.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
const temp = mkdtempSync(resolve(tmpdir(), "tsdraft-rewrite-scope-"));
const request = resolve(temp, "request.json");

const near = {
  areas: [
    [
      [10, 10],
      [0, 0],
    ],
  ],
};

const sheet = { layouts: ["plan"] };
const revision = { number: "B" };
let accepted = 0;
let refused = 0;
let reads = 0;

function invoke(command, bytes, json, options = false, path = "-") {
  writeFileSync(request, Buffer.isBuffer(json) ? json : JSON.stringify(json));

  const result = spawnSync(binary, [command, ...(options ? ["--options"] : []), request, path], {
    input: bytes,
    maxBuffer: 64 * 1024 * 1024,
  });

  assert.ifError(result.error);
  assert.equal(result.signal, null);

  return result;
}

function example() {
  const d = createDrawing({ units: "in" });
  d.layer("REV", { color: 1 });
  d.xref("BASE", "base.dwg");
  d.line([2, 2], [4, 3]);
  d.circle([120, 120], 3);
  d.text([3, 6], "A A", { height: 0.3 });
  d.layout("Plan", { paper: "ANSI B" }, (p) => {
    p.viewport([1, 1], 10, 8, { center: [5, 5], ratio: 1 });
    d.line([2, 3], [6, 3]);
  });
  d.layout("Other", { paper: "ANSI B" }, () => d.line([3, 4], [7, 4]));

  return d.build();
}

async function verify(format, editor, bytes) {
  const file = "source." + format;
  const edit = "edit-" + format;
  const name = "revision";

  async function open(input, only) {
    const read = await editor.read(input, only);
    assert.deepEqual(checkDrawingRead(read), []);
    const result = invoke("read-" + format, input, { geometry: true, only }, true);
    assert.equal(result.status, 0, result.stderr.toString());
    assert.deepEqual(JSON.parse(result.stdout), JSON.parse(JSON.stringify(read)));
    reads++;

    return read;
  }

  function plan(read, draw, only = read.only) {
    return JSON.parse(
      JSON.stringify(
        editDrawing({ file, name, sha256: read.sha256, ...(only && { only }) }, draw).build(read),
      ),
    );
  }

  function compare(label, input, read, change) {
    assert.deepEqual(checkEdit(change), []);
    const before = Buffer.from(input);
    const expected = editor.edit(input, change, read);
    const result = invoke(edit, input, change);
    assert.equal(result.status, 0, format + " " + label + " " + result.stderr);
    assert.ok(
      result.stdout.equals(expected),
      format +
        " " +
        label +
        " differs at byte " +
        result.stdout.findIndex((v, i) => v !== expected[i]),
    );
    assert.ok(before.equals(input));
    accepted++;

    return result.stdout;
  }

  function reject(label, input, change) {
    // A malformed plan is refused before stdin is read. Give the command
    // a file so an early exit cannot race the parent writing the pipe.
    const path = resolve(temp, file);
    writeFileSync(path, input);
    const result = invoke(edit, undefined, change, false, path);
    assert.ok(readFileSync(path).equals(input));
    assert.ok(result.status === 1 || result.status === 2, format + " " + label + " accepted");
    assert.equal(result.stdout.length, 0, label);
    assert.ok(result.stderr.length > 0, label);
    refused++;
  }

  function deny(label, input, read, change, rule) {
    assert.deepEqual(checkEdit(change), []);
    const errors = lintEdit(change, read, { format }).filter((d) => d.severity === "error");
    assert.ok(
      errors.some((e) => e.rule === rule),
      label + " " + JSON.stringify(errors),
    );
    assert.throws(() => editor.edit(input, change, read));
    reject(label, input, change);
  }

  const full = await open(bytes);
  const part = await open(bytes, near);
  const paper = await open(bytes, sheet);
  const [wall, far, note] = full.model.entities.map((e) => e.handle);
  const [first, second] = full.layouts.map((layout) => layout.entities[0].handle);
  assert.ok(part.model.entities.every((e) => e.handle !== far));
  assert.equal(paper.layouts[1].entities, undefined);
  const move = (e) => e.move([wall], { by: [1, 1] });
  const partial = plan(part, move, near);
  compare("empty scoped transaction", bytes, part, plan(part));
  const path = plan(part, (e) => e.xref("BASE", { path: "drawings/attached.dwg" }));
  compare("repath scoped attachment", bytes, part, path);
  deny("xref cannot share a revision", bytes, part, { ...path, revision }, "edit-xref");
  compare("reversed corners", bytes, part, partial);
  compare("metadata with an exempt statement", bytes, part, {
    ...partial,
    revision: { ...revision, statements: [0] },
  });
  compare("uncovered change warns", bytes, full, { ...plan(full, move), revision });
  compare(
    "selected paper",
    bytes,
    paper,
    plan(paper, (e) => e.move([first], { by: [2, 1] }), sheet),
  );
  compare("viewport model", bytes, paper, plan(paper, move, sheet));

  const both = {
    ...sheet,
    areas: [
      [
        [110, 110],
        [130, 130],
      ],
    ],
  };

  const combined = await open(bytes, both);
  compare(
    "paper and area",
    bytes,
    combined,
    plan(combined, (e) => e.erase(wall, far, first), both),
  );
  const mark = (e) => e.model((m) => m.circle([5, 5], 1, { id: "ring" }));
  const adding = plan(part, mark);
  const drawn = compare("partial addition", bytes, part, adding);
  const marked = compare("partial revision addition", bytes, part, { ...adding, revision });
  assert.ok(drawn.equals(marked));
  compare("full revision addition", bytes, full, { ...plan(full, mark), revision });

  const revised = plan(part, (e) => {
    move(e);
    e.revision({ number: "B", layer: "REV" }).cloud(
      {
        window: [
          [2, 2],
          [6, 6],
        ],
      },
      { model: true, arc: 1, offset: 0.25, route: rectangleRoute },
    );
  });

  compare("generated revision cloud", bytes, part, revised);
  const layoutMark = plan(paper, (e) => e.layout("Plan", (m) => m.line([1, 2], [3, 4])));
  compare("revision with paper addition", bytes, paper, {
    ...layoutMark,
    revision: { ...revision, rowAdditions: ["@layout/Plan/0"] },
  });

  const duplicate = JSON.stringify(layoutMark).replace(
    '"layouts":{"Plan":',
    '"layouts":{"Plan":[],"Plan":',
  );

  assert.notEqual(duplicate, JSON.stringify(layoutMark));
  reject("shadowed layout additions", bytes, Buffer.from(duplicate));
  const visible = await open(drawn, near);
  const replay = plan(visible, (e) => e.model((m) => m.circle([4, 5], 2, { id: "RING" })));
  compare("replace kept mark", drawn, visible, { ...replay, revision });
  compare("drop kept mark", drawn, visible, plan(visible));

  const hidden = await open(drawn, {
    areas: [
      [
        [100, 100],
        [140, 140],
      ],
    ],
  });

  deny("hidden prior mark", drawn, hidden, plan(hidden), "edit-only");
  deny("replace hidden mark", drawn, hidden, plan(hidden, mark), "edit-only");

  const blocked = (draw) => ({ ...plan(full, draw), only: near });
  deny(
    "outside handle",
    bytes,
    part,
    blocked((e) => e.erase(far)),
    "edit-missing",
  );
  deny(
    "unselected paper",
    bytes,
    paper,
    { ...plan(full, (e) => e.erase(second)), only: sheet },
    "edit-missing",
  );
  deny(
    "leave the area",
    bytes,
    part,
    blocked((e) => e.move([wall], { by: [80, 0] })),
    "edit-only",
  );
  deny(
    "copy beyond view",
    bytes,
    paper,
    { ...plan(full, (e) => e.copy([wall], { by: [80, 0] })), only: sheet, revision },
    "edit-only",
  );
  deny(
    "ambiguous replacement",
    bytes,
    full,
    plan(full, (e) => e.change(note, { text: { replace: ["A", "B"] } })),
    "edit-change",
  );
  deny(
    "duplicate reach",
    bytes,
    full,
    plan(full, (e) => {
      move(e);
      e.erase(wall);
    }),
    "edit-twice",
  );
  const hiddenTarget = blocked((e) => e.erase(far));
  hiddenTarget.statements[0].handle = wall;
  reject("conflicting selectors", bytes, hiddenTarget);
  const conflict = structuredClone(adding);
  conflict.additions.model.push({ ...conflict.additions.model[0], id: "RING" });
  deny("ambiguous addition", bytes, part, conflict, "edit-addition");
  const definitionsOnly = structuredClone(adding);
  definitionsOnly.additions.model = [];
  definitionsOnly.additions.definitions.layers = [{ name: "REV", color: 5 }];
  deny("unused conflicting layer", bytes, part, definitionsOnly, "edit-addition");
  const missing = structuredClone(adding);
  missing.additions.model[0].layer = "MISSING";
  deny("undefined layer", bytes, part, missing, "edit-addition");
  reject("malformed metadata", bytes, { ...partial, revision: { number: "B", statements: [1] } });
  reject("malformed coordinates", bytes, { ...partial, only: { areas: [[[2, 3], [4]]] } });
  reject("unknown layout", bytes, { ...partial, only: { layouts: ["missing"] } });
  reject("empty scope", bytes, { ...partial, only: {} });
  reject("excess windows", bytes, { ...partial, only: { areas: Array(1025).fill(near.areas[0]) } });
  reject("source mismatch", bytes, { ...partial, sha256: "0".repeat(64) });
  const truncated = bytes.subarray(0, 120);
  reject("truncated but correctly hashed source", truncated, {
    ...partial,
    sha256: createHash("sha256").update(truncated).digest("hex"),
  });

  if (format === "dxf") {
    const notes = createDrawing({ units: "in" });
    notes.paragraph("STORED", { at: [0, 0], height: 1, width: 20 });
    notes.paragraph("PLAIN", { at: [0, 5], height: 1, width: 20 });
    notes.paragraph("FIRST\\NSECOND", {
      at: [0, 10],
      height: 1,
      width: 10,
      columns: { height: 3 },
    });
    notes.paragraph("ONE\\PTWO\\NMARK", {
      at: [0, 15],
      height: 1,
      width: 10,
      columns: { height: 3 },
    });
    notes.textStyle({ name: "BODY", font: "Arial" });
    notes.leaderStyle({
      name: "ANNOTATION",
      textStyle: "BODY",
      textHeight: 0.18,
      arrowSize: 0.18,
      landing: 0.36,
      gap: 0.09,
    });

    for (const [i, side] of ["left", "right", "above", "below"].entries()) {
      notes.leader("NOTE", { style: "ANNOTATION", at: [2, 20 + i], to: [0, 18 + i], side });
    }

    const tabs = "\\pxi-3,l3,tr3;";
    const font = "\\fFirm Serif|b0;";

    const input = Buffer.from(
      toDXF(notes.build()).replace("STORED", tabs + "OLD {" + font + "FACE}"),
    );

    const sheetRead = await open(input);

    const [formatted, plain, columns, marked, ...leaders] = sheetRead.model.entities.map(
      (e) => e.handle,
    );

    const replaceText = (handle, text) => plan(sheetRead, (e) => e.change(handle, { text }));
    compare("kept tab stops", input, sheetRead, replaceText(formatted, tabs + "NEW"));
    compare(
      "file font in another paragraph",
      input,
      sheetRead,
      replaceText(plain, "{" + font + "NEW}"),
    );
    compare(
      "replace within a column",
      input,
      sheetRead,
      replaceText(columns, { replace: ["SECOND", "LAST"] }),
    );
    compare(
      "resize and place notes",
      input,
      sheetRead,
      plan(sheetRead, (e) => {
        for (const h of leaders) e.change(h, { text: "NEW\\PNOTE", width: 2, height: 0.24 });
      }),
    );
    deny(
      "unheld font options",
      input,
      sheetRead,
      replaceText(plain, "\\fFirm Serif|b1;NEW"),
      "edit-change",
    );
    deny("unheld tab stops", input, sheetRead, replaceText(plain, tabs + "NEW"), "edit-change");
    deny(
      "property on the wrong line",
      input,
      sheetRead,
      replaceText(formatted, "FIRST\\P" + tabs + "SECOND"),
      "edit-change",
    );
    deny(
      "whole value with column break",
      input,
      sheetRead,
      replaceText(columns, "A\\NB"),
      "edit-change",
    );
    deny(
      "extra column",
      input,
      sheetRead,
      replaceText(marked, { replace: ["ONE", "ONE\nMORE"] }),
      "edit-change",
    );
    deny("empty note", input, sheetRead, replaceText(leaders[0], ""), "edit-multileader");

    const kept = await open(input, {
      areas: [
        [
          [-4, -8],
          [32, 32],
        ],
      ],
    });

    compare(
      "scoped code and note placement",
      input,
      kept,
      plan(kept, (e) => {
        e.change(plain, { text: font + "HEAD" });
        e.change(leaders[0], { text: "DUCT\\PDETAIL" });
      }),
    );

    const lettering = createDrawing({ units: "in" });
    lettering.textStyle({ name: "TITLE", font: "Arial" });
    lettering.textStyle({ name: "CAPS", font: "romans.shx" });
    lettering.layer("A-NOTE", { color: 2 }, () => lettering.line([0, 0], [10, 0]));

    const custom = Buffer.from(
      toDXF(lettering.build())
        .replace("arial.ttf", "FIRMSERIF.TTF")
        .replace("Arial", "Firm Serif")
        .replace("romans.shx", "ROMANS.SHX"),
    );

    const customRead = await open(custom);
    assert.equal(customRead.textStyles.find((s) => s.name === "TITLE").family, "Firm Serif");
    compare(
      "preserve unknown paragraph style alongside measured capitals",
      custom,
      customRead,
      plan(customRead, (e) =>
        e.model((m) =>
          m.layer("A-NOTE", () => {
            m.paragraph("{\\LHEAD}", { at: [0, 10], height: 2, style: "TITLE" });
            m.text([0, 20], "CAPS", { height: 2, style: "CAPS", align: "center" });
          }),
        ),
      ),
    );
    const firm = createDrawing({ units: "in" });
    firm.textStyle({ name: "CAPS", font: "romans.shx" });
    firm.line([1, 0], [2, 3]);
    const source = Buffer.from(toDXF(firm.build()).replace("romans.shx", "firm.shx"));
    const read = await open(source, near);

    const justified = plan(read, (e) =>
      e.model((m) => m.text([3, 3], "TEST", { style: "CAPS", height: 1, align: "center" })),
    );

    deny("unmeasured justified addition", source, read, justified, "edit-addition");
  }
}

try {
  const drawing = example();
  await verify("dxf", dxfEditor, Buffer.from(toDXF(drawing)));
  await verify("dwg", dwgEditor, toDWG(drawing));
  console.log(
    "Standalone scopes matched " +
      accepted +
      " edits and " +
      reads +
      " reads, " +
      refused +
      " atomic refusals",
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
