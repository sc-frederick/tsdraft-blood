// From blood/, build tsdraft.edit_plan_check.main --dev -o dist/edit-plan-check
// with Blood. Pass an optional saved *.read / *.edit directory as argument 3.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import * as core from "../src/index.ts";
import { XREF_NOT_DRAWN } from "../cli/src/xref-file.ts";

const driver = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/edit-plan-check"));
const source = "/work/Plans & Details/測量.dxf";

const saved = (obj) =>
  JSON.parse(JSON.stringify(obj, (_, value) => (value instanceof Set ? [...value] : value)));

const box = ([x0, y0, x1, y1]) => ({ min: [x0, y0], max: [x1, y1] });

function expected(read, edit) {
  const applied = read.sha256 === edit.sha256;
  const repaths = edit.statements.some((s) => s.kind === "xref");

  const preview =
    applied && !repaths
      ? core.editPreview(read, edit)
      : {
          edited: read,
          drawn: read,
          erased: new Set(),
          moved: new Set(),
          added: new Set(),
          blocks: new Set(),
          redrawn: new Set(),
          whole: false,
        };

  const diagnostics = core
    .lintEdit(edit, read)
    .map((d) => {
      const place =
        d.handle === undefined
          ? undefined
          : core.statementPlace(read, { kind: "erase", handles: [d.handle] });

      const sheet = place?.layouts[0];
      const bounds = place?.model ?? sheet?.box;

      return {
        ...d,
        message:
          d.rule === "edit-hash"
            ? d.message +
              ": the file changed after the edit was planned, so the pictures draw it as it is, without the edit"
            : d.message,
        ...(bounds && { bounds: box(bounds) }),
        ...(!place?.model && sheet && { layout: sheet.layout }),
      };
    })
    .sort((a, b) => Number(a.severity === "warning") - Number(b.severity === "warning"));

  if (repaths)
    diagnostics.push({ rule: "edit-xref", severity: "warning", message: XREF_NOT_DRAWN });

  const statements = edit.statements.map((statement) => {
    const place = core.statementPlace(read, statement, preview.edited);

    return {
      kind: statement.kind,
      call: null,
      handles: statement.handles ?? (statement.handle ? [statement.handle] : []),
      box: place.model ? box(place.model) : null,
      layouts: place.layouts.map((l) => ({ name: l.layout, box: box(l.box) })),
    };
  });

  return saved([
    preview,
    {
      source,
      name: edit.name,
      sha256: edit.sha256,
      read: read.sha256,
      applied,
      erased: preview.erased.size,
      moved: preview.moved.size,
      statements,
    },
    diagnostics,
  ]);
}

const dir = mkdtempSync(join(tmpdir(), "tsdraft-plan-"));
let count = 0;
let refused = 0;

function compare(label, input, plan, reject = false) {
  const read = saved(input);
  const edit = saved(plan);
  const paths = [join(dir, "read.json"), join(dir, "edit.json")];
  writeFileSync(paths[0], JSON.stringify(read));
  writeFileSync(paths[1], JSON.stringify(edit));

  const result = spawnSync(driver, [...paths, source], {
    encoding: "utf8",
    maxBuffer: 160 * 1024 * 1024,
  });

  assert.ifError(result.error);

  if (reject) {
    assert.equal(result.status, 1, label);
    assert.equal(result.stdout, "");

    if (reject instanceof RegExp) assert.match(result.stderr, reject);
    refused++;

    return;
  }

  assert.equal(result.status, 0, label + " " + result.stderr);
  const actual = JSON.parse(result.stdout);
  const wanted = expected(read, edit);

  for (const [i, name] of ["preview", "summary", "diagnostics"].entries())
    assert.deepEqual(actual[i], wanted[i], label + " " + name);
  count++;

  return actual[0].edited;
}

const move = (handles, transform = { by: [1, -2] }) => ({ kind: "move", handles, transform });
const change = (handle, changes) => ({ kind: "change", handle, changes });
const erase = (...handles) => ({ kind: "erase", handles });

function drawing() {
  const d = core.createDrawing({ units: "in" });
  d.line([0, 0], [6, 4]);
  d.circle([1, 2], 1);
  d.text([1, 1], "ROOM", { height: 1 });
  d.block("DETAIL", { base: [1, 2] }, () => d.line([1, 2], [3, 2]));
  d.insert("DETAIL", [50, 60], { rotation: 90, scale: [-2, 3] });

  for (const [name, x] of [
    ["West", 50],
    ["East", 26],
    ["Site", 1],
  ]) {
    d.layout(name, { paper: "ARCH D" }, (s) => {
      s.viewport([1, 1], 10, 10, { center: [x, x === 1 ? 1 : 58], ratio: 1 });
      d.line([0, 0], [2, 1]);
    });
  }

  return d.build();
}

function examples(format, r) {
  const [line, circle, text] = r.model.entities.map((e) => e.handle);
  const member = r.blocks.find((b) => b.name === "DETAIL").entities[0].handle;
  const paper = r.layouts.find((l) => l.name === "West").entities[0].handle;
  const view = r.layouts.find((l) => l.name === "Site").viewports[0].handle;

  const plan = (statements, extra = {}) => ({
    format: 0,
    file: "sample." + format,
    name: "R1",
    sha256: r.sha256,
    statements,
    ...extra,
  });

  const check = (name, statements, extra) =>
    compare(format + " " + name, r, plan(statements, extra));

  check("empty", []);
  check("move and erase", [move([line.toLowerCase(), circle]), erase(text)]);
  check("paper", [move([paper]), change(text, { text: "UPDATED" })]);
  check("conflict", [move([circle]), erase(circle), move([text])]);
  check("invalid mixed", [change(paper, { layer: "MISSING" }), move([line]), erase("ABCDEF")]);
  check("stale", [move([member]), change(paper, { layer: "MISSING" })], { sha256: "f".repeat(64) });
  check("move between views", [move([member], { by: [0, 8] })]);
  check("stretch", [
    {
      kind: "stretch",
      handles: [line],
      by: [1, -5],
      window: [
        [-3, -3],
        [3, 3],
      ],
    },
  ]);
  check("vertices", [
    {
      kind: "vertices",
      handle: line,
      points: [
        [12, -1],
        [15, 4],
      ],
    },
  ]);
  check("layer and viewport", [
    { kind: "layer", name: "0", changes: { locked: true } },
    { kind: "viewport", handle: view, changes: { width: 12 } },
  ]);
  check("mirror", [
    {
      kind: "copy",
      handles: [line, circle],
      transform: {
        mirror: [
          [0, 0],
          [1, 2],
        ],
      },
    },
  ]);
  check("rotation", [move([line, circle], { rotate: 25, scale: 2, about: [1, 1], by: [-1, 4] })]);
  check("repath", [
    { kind: "xref", name: "NOT-HERE", changes: { path: "other.dwg" } },
    move([line]),
  ]);
  compare(
    format + " path",
    { ...r, xrefs: [{ name: "base", overlay: false, handle: "AB11", path: "old.dwg" }] },
    plan([{ kind: "xref", name: "BASE", changes: { path: "new.dwg" } }]),
  );
  compare(
    format + " stable ordering",
    { ...r, layers: r.layers.map((l) => ({ ...l, locked: true })) },
    plan([move([line]), erase("ABCDEF"), change(paper, { layer: "MISSING" })]),
  );
  check("repeated targets", [move(Array(2048).fill(line))]);

  const copy = (handles) => ({ kind: "copy", handles, transform: { by: [10, 0] } });
  const missing = change(circle, { layer: "MISSING" });
  check("copy twice", [copy([line, line, text])]);
  check("copy a missing handle", [copy(["FFFFFFF", circle])]);
  check("same layer", [change(line, { layer: r.model.entities[0].layer })]);
  check("missing and frozen layers", [
    missing,
    { kind: "layer", name: "0", changes: { frozen: true } },
  ]);

  const { additions } = core
    .editDrawing({ file: "sample." + format, name: "R1", sha256: r.sha256 }, (e) =>
      e.model((m) => {
        m.line([5, 5], [6, 5], { id: "wall" });
        m.text([5, 6], "NEW", { height: 1, id: "note" });
      }),
    )
    .build(r);

  check("addition", [], { additions });
  check("addition beside a refused change", [missing, move([line])], { additions });
  // Without the next free handle, nothing can be copied or added.
  const { handseed: _, ...header } = r.header;
  compare(format + " copy without a next handle", { ...r, header }, plan([copy([line]), missing]));
  compare(
    format + " addition without a next handle",
    { ...r, header },
    plan([move([line])], { additions }),
  );
  const { edited } = core.editPreview(r, plan([], { additions }));
  compare(format + " replaced addition", edited, plan([move([line])], { additions }));
  const { handle } = edited.model.entities.find((e) => e.mark?.id === "wall");
  compare(format + " copied addition", edited, plan([copy([handle])], { additions }));
  compare(format + " malformed", r, plan([move(["not-a-handle"])]), true);
}

async function inlineFont() {
  // Preserve a font spelling held by a file. A new drawing cannot introduce it.
  const d = core.createDrawing({ units: "ft" });
  d.paragraph("{\\fArial;FIRM}", { at: [0, 0], height: 1, width: 20 });
  d.paragraph("PLAIN", { at: [0, 10], height: 1, width: 20 });
  const dxf = core.toDXF(d.build()).replace("{\\fArial;FIRM}", "{\\fFirm Serif|b0;FIRM}");
  const read = await core.readDXF(dxf, { geometry: true });
  const handle = read.model.entities.find((e) => e.value === "PLAIN").handle;

  const edited = compare("file MTEXT", read, {
    format: 0,
    file: "notes.dxf",
    name: "R2",
    sha256: read.sha256,
    statements: [change(handle, { text: "{\\fFirm Serif|b0;NEW NOTE}" })],
  });

  const file = join(dir, "note.json");

  for (const snapshot of [read, edited]) {
    writeFileSync(file, JSON.stringify(snapshot));
    const svg = spawnSync(driver, ["svg", file], { encoding: "utf8" });
    assert.ifError(svg.error);
    assert.equal(svg.status, 0, svg.stderr);
    assert.equal(svg.stdout, core.readPicture(snapshot).svg);
  }
}

// A conflict on an owner need not cover its attributes or its picture.
async function owners() {
  const d = core.createDrawing({ units: "in" });
  d.block("TAG", {}, () => {
    d.circle([0, 0], 1);
    d.attribute("NO", [0, 0], { value: "1", height: 0.5 });
  });
  d.insert("TAG", [5, 5], { attributes: { NO: "7" } });
  d.dimensionStyle({
    name: "DIMS",
    textHeight: 0.2,
    arrowSize: 0.2,
    extensionOffset: 0.1,
    extensionBeyond: 0.1,
    textGap: 0.1,
    precision: 2,
  });
  d.linearDimension([0, 0], [4, 0], [0, 1], { style: "DIMS" });
  d.text([8, 8], "NOTE", { height: 0.5 });

  for (const [format, read] of [
    ["dxf", await core.readDXF(core.toDXF(d.build()), { geometry: true })],
    ["dwg", await core.readDWG(core.toDWG(d.build()), { geometry: true })],
  ]) {
    const [tag, dim, note] = read.model.entities.map((e) => e.handle);

    for (const statements of [
      [move([tag]), erase(tag)],
      [move([dim]), erase(dim)],
      [change(tag, { attributes: { MISSING: "X" } }), move([note])],
      [change(tag, { attributes: { NO: "8" } }), move([dim, note])],
    ])
      compare(format + " owners " + JSON.stringify(statements), read, {
        format: 0,
        file: "owners." + format,
        name: "R1",
        sha256: read.sha256,
        statements,
      });
  }
}

async function verticalNote() {
  const drawing = core.createDrawing();
  drawing.textStyle({ name: "NOTE", font: "Arial" });
  drawing.leaderStyle({
    name: "MARK",
    textHeight: 0.18,
    arrowSize: 0.18,
    landing: 0.36,
    gap: 0.09,
    textStyle: "NOTE",
  });
  drawing.leader("ABOVE", { style: "MARK", at: [12, 22], to: [10, 20], side: "above" });
  drawing.leader("BELOW", { style: "MARK", at: [12, 32], to: [10, 34], side: "below" });
  const read = await core.readDXF(core.toDXF(drawing.build()), { geometry: true });
  compare("vertical note", read, {
    format: 0,
    file: "leaders.dxf",
    name: "R1",
    sha256: read.sha256,
    statements: read.model.entities.map((e) => change(e.handle, { height: 0.36 })),
  });
}

async function emptyChain() {
  const d = core.createDrawing();
  d.block("B0", {}, () => {});

  for (let i = 1; i <= 128; i++) d.block("B" + i, {}, () => d.insert("B" + (i - 1), [1, 2]));
  d.insert("B128", [0, 0]);
  d.line([0, 0], [1, 1]);
  const read = await core.readDXF(core.toDXF(d.build()), { geometry: true });
  const insert = read.model.entities.find((e) => e.kind === "insert");
  compare("empty chain", read, {
    format: 0,
    file: "chain.dxf",
    name: "R1",
    sha256: read.sha256,
    statements: [move([insert.handle])],
  });
}

function limits(read) {
  const plan = { format: 0, file: "limits.dxf", name: "R1", sha256: read.sha256 };
  const repeated = Array.from({ length: 1100 }, () => erase("FFFFFF"));
  compare(
    "incomplete preflight",
    read,
    { ...plan, statements: repeated },
    /Incomplete edit diagnostics/,
  );

  // A stale plan still gets a summary. The number of sheet lookups
  // must stay bounded even though no preview statements are applied.
  const layouts = Array.from({ length: 128 }, (_, i) => ({
    ...read.layouts[0],
    name: "Sheet " + i,
    entities: [],
    viewports: [],
  }));

  const targets = Array.from({ length: 33000 }, (_, i) => (i + 65536).toString(16));
  compare(
    "placement work",
    { ...read, layouts },
    { ...plan, sha256: "0".repeat(64), statements: [move(targets)] },
    /Edit placement exceeds its work limit/,
  );
}

try {
  await inlineFont();
  await verticalNote();
  await owners();
  const draft = drawing();
  const readDXF = await core.readDXF(core.toDXF(draft), { geometry: true });
  examples("dxf", readDXF);
  limits(readDXF);
  await emptyChain();
  examples("dwg", await core.readDWG(core.toDWG(draft), { geometry: true }));
  const pairs = process.argv[3];

  if (pairs)
    for (const filename of readdirSync(pairs)
      .filter((name) => name.endsWith(".edit"))
      .sort()) {
      const edit = JSON.parse(readFileSync(join(pairs, filename), "utf8"));
      const read = JSON.parse(readFileSync(join(pairs, filename.slice(0, -5) + ".read"), "utf8"));

      const invalid = !edit.statements.every(
        (s) => s.kind !== "xref" || s.changes.path.isWellFormed(),
      );

      compare(filename, read, edit, invalid && /Invalid edit JSON/);
    }

  console.log("CLI edit plan agrees on " + count + " edits, " + refused + " rejections");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
