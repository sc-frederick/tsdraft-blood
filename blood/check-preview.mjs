// Compare both projections of an edit, including the order of the drawing
// sets, using the same serialized inputs that cross the native boundary.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import {
  createDrawing,
  checkEdit,
  editDWG,
  editDXF,
  editDrawing,
  editPreview,
  editedRead,
  readDWG,
  readDXF,
  toDWG,
  toDXF,
} from "../src/index.ts";
import permit from "../examples/plan-set/set.ts";

import { checkPreviewAdditions } from "./check-preview-add.mjs";
import { checkPreviewLive } from "./check-preview-live.mjs";
import { createAdapters } from "./engine.mjs";

const hits = { preview: 0, audit: 0 };

const native = process.argv.includes("--live")
  ? (await import("./native.mjs")).nativeEngine((call) => call)
  : undefined;

const live = native
  ? createAdapters((name, ...args) => {
      const result = native(name, ...args);

      if (result?.length && result.length !== 4) {
        if (name === "tsdraft_output") hits.preview++;

        if (name === "tsdraft_edit_audit") hits.audit++;
      }

      return result;
    })
  : undefined;

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
const temp = mkdtempSync(resolve(tmpdir(), "tsdraft-preview-"));
const editFile = resolve(temp, "edit.json");
const readFile = resolve(temp, "read.json");

function plain(v) {
  return JSON.parse(
    JSON.stringify(v, (_, x) => (x instanceof Set || x instanceof Map ? [...x] : x)),
  );
}

let count = 0;

function check(label, input, statements = [], extra = {}) {
  const read = plain(input);

  const edit = plain({
    format: 0,
    name: "R1",
    file: "workshop.dwg",
    sha256: read.sha256,
    statements,
    ...extra,
  });

  assert.deepEqual(checkEdit(edit), [], label + " shape");
  const expected = plain(editPreview(read, edit));
  assert.deepEqual(expected.edited, plain(editedRead(read, edit)), label + " reference");
  writeFileSync(readFile, JSON.stringify(read));
  writeFileSync(editFile, JSON.stringify(edit));

  const actual = spawnSync(binary, ["edit-preview", editFile, readFile], {
    encoding: "utf8",
    maxBuffer: 24 * 1024 * 1024,
  });

  assert.equal(actual.status, 0, label + " " + (actual.error?.message ?? actual.stderr));
  assert.deepEqual(JSON.parse(actual.stdout), expected, label);

  if (live) {
    const before = hits.preview;
    const original = editPreview(input, edit);
    const preview = live.editPreview(input, edit);
    assert.deepEqual(preview, original, label + " live");
    assert.deepEqual(live.editedRead(input, edit), original.edited, label + " edited");
    assert.deepEqual(
      live.editPreviewJSON(JSON.stringify(read), JSON.stringify(edit)),
      editPreview(read, edit),
      label + " saved",
    );

    assert.equal(hits.preview, before + 3, label + " native previews");

    if (original.edited === input) assert.equal(preview.edited, input, label + " unchanged");

    for (const entity of preview.drawn.model.entities ?? []) {
      assert.ok(preview.edited.model.entities.includes(entity), label + " shared drawing record");
    }
  }

  count++;
}

const by = { by: [1, 2] };
const turn = { rotate: 20, scale: 2, about: [1, 2], by: [1, 2] };
const move = (handles, transform = by) => ({ kind: "move", handles, transform });
const copy = (handles, transform = by) => ({ kind: "copy", handles, transform });
const erase = (...handles) => ({ kind: "erase", handles });
const change = (handle, changes) => ({ kind: "change", handle, changes });
const stretch = (handles, window) => ({ kind: "stretch", handles, window, by: [1, 1] });

const project = (r, fn) =>
  editDrawing({ file: "workshop.dwg", name: "R1", sha256: r.sha256 }, fn).build(r);

const adding = (model, layouts = {}) => ({ additions: { model, layouts, definitions: {} } });

try {
  const bytes = readFileSync(resolve(import.meta.dirname, "../test/workshop.dwg"));
  const r = await readDWG(bytes, { geometry: true });
  const [p, c, t] = r.model.entities.map((e) => e.handle);
  check("identity", r);
  check("erase", r, [erase(t, p, c)]);
  check("move", r, [move([t, p, c])]);
  check("rotate", r, [move([p, c, t], turn)]);
  check("mirror", r, [
    move([p, c], {
      mirror: [
        [0, 0],
        [0, 1],
      ],
    }),
  ]);
  check("copy", r, [copy([t, p, c], turn)]);
  check("stretch", r, [
    stretch(
      [p, c, t],
      [
        [0, 0],
        [10, 10],
      ],
    ),
  ]);
  check("outside", r, [
    stretch(
      [p, c, t],
      [
        [1000, 1000],
        [1111, 1111],
      ],
    ),
  ]);
  check("repoint", r, [
    {
      kind: "vertices",
      handle: p,
      points: [
        [0, 0],
        [3, 2],
        [3, 3],
        [0, 3],
      ],
      bulges: [0, 0, 0, 0],
    },
  ]);
  check("mixed", r, [
    move([p]),
    erase(c),
    change(t, { text: { replace: ["SHOP", "ROOM"] }, height: 1 }),
  ]);
  check("traits", r, [
    change(c, { layer: "0", color: 2, lineweight: 25 }),
    change(p, { trueColor: 345678 }),
  ]);
  check("layers", r, [{ kind: "layer", name: "OUTLINE", changes: { locked: true, on: false } }]);
  const xr = { overlay: false, name: "base", path: "before.dwg", handle: "AB11" };
  check("xref", { ...r, xrefs: [xr] }, [
    { kind: "xref", name: "BASE", changes: { path: "dir/base.dwg" } },
  ]);
  const add = (q) => q.model((m) => m.layer("0", () => m.line([1, 1], [4, 3], { id: "wall" })));
  const plan = project(r, add);
  check("model addition", r, [], plan);
  check(
    "new layer",
    r,
    [],
    project(r, (q) => q.model((m) => m.layer("MARK", { color: 4 }, () => m.circle([5, 7], 2)))),
  );
  check(
    "copy and add",
    r,
    [],
    project(r, (q) => {
      q.copy([c], { by: [20, 0] });
      add(q);
    }),
  );
  const line = { kind: "line", from: [1, 1], to: [3, 3], layer: "0", id: "A" };
  check("paper addition", r, [], adding([], { "A-101": [line] }));
  const previous = await readDWG(editDWG(bytes, plan, r), { geometry: true });

  const compareLive = native && checkPreviewLive(native, r, previous, plan);
  check("replace in place", previous, [], adding([{ ...line, id: "wall" }]));
  check(
    "change kind",
    previous,
    [],
    adding([{ kind: "circle", center: [0, 0], radius: 2, layer: "0", id: "wall" }]),
  );
  check("drop prior", previous);

  const annotations = createDrawing({ units: "in" });
  annotations.textStyle({ name: "BODY", font: "Arial" });
  annotations.leaderStyle({
    name: "NOTES",
    textStyle: "BODY",
    textHeight: 0.18,
    arrowSize: 0.18,
    landing: 0.36,
    gap: 0.09,
  });

  for (const [i, side] of ["left", "right", "above", "below"].entries()) {
    annotations.leader("NEW", { style: "NOTES", at: [2, 2 + i], to: [0, i], side });
  }

  annotations.paragraph("STORED", { at: [0, 10], height: 1 });
  annotations.paragraph("PLAIN", { at: [0, 20], height: 1 });
  annotations.paragraph("FIRST\\NSECOND", {
    at: [0, 30],
    height: 1,
    width: 10,
    columns: { height: 3 },
  });
  const tabs = "\\pxi-3,l3,tr3;";
  const font = "\\fFirm Serif|b0;";

  const callouts = await readDXF(
    toDXF(annotations.build()).replace("STORED", tabs + "{" + font + "A}"),
    { geometry: true },
  );

  const handles = callouts.model.entities.map((e) => e.handle);
  const left = callouts.model.entities.find((e) => e.direction?.[0] === -1);
  assert.ok(left);
  check("quarter turn of a leftward leader", callouts, [
    move([left.handle], { rotate: 90, about: [3.25, -7.5], scale: 2.5, by: [1, 2] }),
  ]);

  check(
    "move multileader notes",
    callouts,
    handles
      .slice(0, 4)
      .map((h) => change(h, { text: "NEW\\PSECOND LINE", width: 2, height: 0.24, color: 4 })),
  );
  check("fractional leader placement", callouts, [
    change(handles[1], { text: "NEW NOTE", width: 8 / 7, height: 1 / 3 }),
  ]);
  check("keep file codes and dynamic columns", callouts, [
    change(handles[4], { text: tabs + "NOTE" }),
    change(handles[5], { text: font + "TITLE" }),
    change(handles[6], { text: { replace: ["SECOND", "LAST"] } }),
  ]);

  // An unread frame contributes a kind but no pen to the layer census.
  const frame = createDrawing({ units: "ft" });
  frame.line([0, 0], [10, 0]);

  const unread = await readDXF(
    toDXF(frame.build()).replace("ENTITIES", "ENTITIES\r\n0\r\nOLE2FRAME\r\n5\r\nFFFE\r\n8\r\n0"),
    { geometry: true },
  );

  assert.equal(unread.model.unread[0].handle, "FFFE");
  check("erase unread frame", unread, [erase("FFFE")]);

  if (compareLive) {
    const result = compareLive(unread, [erase("FFFE")]);
    assert.equal(
      result.edited.model.census.layers["0"].lineweights,
      unread.model.census.layers["0"].lineweights,
    );
  }

  const media = createDrawing({ units: "in" });
  media.layout("Sheet", { paper: "ANSI A" }, () => {});
  const external = new TextEncoder().encode(toDXF(media.build()));
  const empty = await readDXF(external, { geometry: true });

  const addMedia = (space) => (m) => {
    m.image("plan.png", [0, 0], { pixels: [40, 30], width: 4, id: space + "map" });
    m.underlay("ref.pdf", [4, 5], { pageSize: [12, 7], id: space + "page" });
  };

  const marked = editDrawing({ file: "media.dxf", name: "R1", sha256: empty.sha256 }, (e) => {
    e.model(addMedia("model-"));
    e.layout("Sheet", addMedia("sheet-"));
  }).build(empty);

  const issued = await readDXF(editDXF(external, marked, empty), { geometry: true });
  assert.equal(issued.images[0].images, 2);
  assert.equal(issued.underlays[0].underlays, 2);
  check("retire marked media in model and layout", issued, [], { file: "media.dxf" });
  await checkPreviewAdditions(check, live, hits, media.build());

  check(
    "add notes",
    r,
    [],
    project(r, (q) =>
      q.model((m) => {
        m.text([4, 2], "LEFT", { height: 0.2 });
        m.paragraph("PARA", { at: [1, 2], width: 5, height: 1 });
      }),
    ),
  );
  check(
    "aligned addition",
    r,
    [],
    project(r, (q) => q.model((m) => m.text([1, 2], "NOTE", { height: 1, align: "center" }))),
  );
  check(
    "new text style",
    r,
    [],
    project(r, (q) =>
      q.model((m) => {
        m.textStyle({ name: "CALLOUT", font: "Arial" });
        m.text([4, 5], "NOTE", { style: "CALLOUT", height: 1 });
      }),
    ),
  );
  check("model and paper", r, [], adding([line], { "A-101": [{ ...line, id: "B" }] }));
  check("two spaces with definitions", r, [], {
    additions: {
      model: [{ ...line, layer: "MARK" }],
      layouts: { "A-101": [{ ...line, id: "B", layer: "SECOND" }] },
      definitions: {
        layers: [
          { name: "MARK", color: 3 },
          { name: "SECOND", color: 4 },
        ],
      },
    },
  });

  const sheet = await readDWG(toDWG(permit), { geometry: true });
  const view = sheet.layouts.flatMap((l) => l.viewports)[0].handle;
  check("sheet move", sheet, [move([view])]);
  check("sheet resize", sheet, [{ kind: "viewport", handle: view, changes: { width: 200 } }]);
  check("sheet freeze", sheet, [
    { kind: "viewport", handle: view, changes: { freeze: [sheet.layers[1].name], on: false } },
  ]);
  const drawing = createDrawing({ units: "in" });
  drawing.layer("REV", { color: 1 }, () => {});
  drawing.layer("A", { color: 2 }, () => {
    drawing.line([2, 2], [4, 3]);
    drawing.polyline(
      [
        [1, 2],
        [2, 3],
        [4, 2],
      ],
      false,
    );
    drawing.circle([4, 6], 1);
  });
  drawing.layout("S", { paper: "ANSI B" }, (s) =>
    s.viewport([0, 0], 10, 10, { center: [5, 5], ratio: 1 }),
  );
  const revisions = createDrawing({ units: "in" });
  revisions.layer("G-ANNO-REVS", { color: 3 });
  revisions.block("TB", {}, () => {
    for (const n of [1, 2])
      for (const [i, prefix] of ["REV", "DATE", "DESC", "BY"].entries())
        revisions.attribute(prefix + n, [i * 3, 1 - 0.2 * n], { value: "", height: 0.08 });
  });
  revisions.block("REVDELTA", {}, () => {
    revisions.polyline(
      [
        [-0.1, 0],
        [0.1, 0],
        [0, 0.15],
      ],
      true,
    );
    revisions.attribute("REV", [0, 0.04], { value: "", height: 0.08, align: "center" });
  });
  revisions.line([0, 0], [2, 1]);
  revisions.layout("S", { paper: "ANSI B" }, (s) => {
    s.viewport([1, 2], 10, 8, { center: [4, 4], ratio: 1 });
    revisions.insert("TB", [0, 0], {
      attributes: { REV1: "1", DATE1: "10/01/26", DESC1: "PERMIT", BY1: "SF" },
    });
  });
  const curves = createDrawing({ units: "in" });
  curves.point([1, 2], { rotation: 45 });
  curves.arc([0, 0], 2, 5, 175);
  curves.ellipse([4, 2], [3, 1], 0.6, { startParameter: 270, endParameter: 40 });
  curves.spline(
    [
      [0, 0],
      [3, 4],
      [6, 1],
    ],
    { startTangent: [3, 4], endTangent: [1, -1] },
  );
  curves.polyline(
    [
      [0, 0],
      [2, 3],
      [3, 1],
    ],
    false,
    { bulges: [0.1, 0] },
  );
  const blocks = createDrawing({ units: "ft" });
  blocks.block("ONCE", {}, () => {
    blocks.circle([0, 0], 1);
    blocks.attribute("NO", [0, 0], { value: "1", height: 0.25, align: "center" });
  });
  blocks.insert("ONCE", [5, 5], { attributes: { NO: "7" } });
  blocks.dimensionStyle({
    name: "D",
    textHeight: 0.1,
    arrowSize: 0.1,
    extensionOffset: 0,
    extensionBeyond: 0,
    textGap: 0,
    precision: 0,
  });
  blocks.linearDimension([0, 0], [10, 0], [0, 2], { style: "D" });
  blocks.textStyle({ name: "NOTES", font: "Arial", widthFactor: 0.7 });
  blocks.text([10, 5], "Old", { style: "NOTES", height: 2, align: "center", rotation: 90 });
  blocks.paragraph("OLD", { at: [1, 2], height: 0.25, width: 3 });

  for (const [format, reader] of [
    ["DXF", (d) => readDXF(toDXF(d), { geometry: true })],
    ["DWG", (d) => readDWG(toDWG(d), { geometry: true })],
  ]) {
    const read = await reader(drawing.build());
    const [wall, path, round] = read.model.entities.map((e) => e.handle);
    check(format + " mixed", read, [move([wall]), copy([path]), erase(round)]);

    for (const placement of [{ model: true }, { layout: "S" }]) {
      const cloud = project(read, (q) => {
        q.move([wall], { by: [1, 1] });
        q.revision({ number: "2", date: "12/01/26", description: "RELOCATE WALL", by: "SF" }).cloud(
          {
            window: [
              [2, 2],
              [6, 6],
            ],
          },
          { ...placement, layer: "REV", offset: 0.5, arc: 2 },
        );
      });

      check(format + " cloud " + Object.keys(placement)[0], read, [], cloud);
    }

    const cr = await reader(curves.build());
    const controls = cr.model.entities.map((e) => e.handle);
    check(format + " rotate curves", cr, [move(controls, turn)]);
    check(format + " copy curves", cr, [
      copy(controls, {
        mirror: [
          [1, 2],
          [4, 6],
        ],
      }),
    ]);
    check(format + " stretch arc", cr, [
      stretch(
        [controls[1]],
        [
          [1, 0],
          [3, 1],
        ],
      ),
    ]);
    check(format + " stretch curve", cr, [
      stretch(controls.slice(-1), [
        [1.9, 2],
        [2.1, 3],
      ]),
    ]);
    const form = await reader(revisions.build());

    const row = project(form, (q) =>
      q
        .revision({ number: "2", date: "12/01/26", description: "GRID", by: "SF" })
        .row({ layout: "S" }),
    );

    check(format + " revision row", form, [], row);

    const issue = project(form, (q) => {
      const rev = q.revision({ number: "2", date: "12/01/26", description: "GRID", by: "SF" });
      rev.row({ layout: "S" });
      rev.delta([12, 4], { layout: "S" });
    });

    check(format + " revision row and delta", form, [], issue);

    const tb = form.layouts
      .find((l) => l.name === "S")
      .entities.find((e) => e.kind === "insert").handle;

    check(format + " title block move", form, [move([tb])]);
    check(format + " title block copy", form, [copy([tb])]);
    const b = await reader(blocks.build());
    const [insert, dim, label, note] = b.model.entities.map((e) => e.handle);
    const child = b.blocks.find((o) => o.name === "ONCE").entities[0].handle;

    if (compareLive) {
      // A conflict on the owner need not cover its attributes or picture.
      compareLive(b, [move([insert]), erase(insert)]);
      compareLive(b, [move([dim]), erase(dim)]);
      compareLive(b, [change(insert, { attributes: { MISSING: "X" } }), move([label])]);
    }

    check(
      format + " add insert",
      b,
      [],
      project(b, (q) => q.model((m) => m.insert("ONCE", [1, 2], { attributes: { NO: "3" } }))),
    );
    check(format + " block", b, [move([child])]);
    check(format + " insert", b, [move([insert], turn)]);
    check(format + " attribute", b, [change(insert, { attributes: { NO: "X" } })]);
    check(format + " copy insert", b, [copy([insert])]);
    check(format + " dimension", b, [move([dim])]);
    check(format + " stretch dimension", b, [
      stretch(
        [dim],
        [
          [-10, -10],
          [20, 20],
        ],
      ),
    ]);
    check(format + " copy dimension", b, [copy([dim])]);
    check(format + " mirror paragraph", b, [
      move([note], {
        mirror: [
          [0, 0],
          [0, 1],
        ],
      }),
    ]);
    check(format + " erase dimension", b, [erase(dim)]);
    check(format + " aligned", b, [change(label, { text: "PLAN" })]);
    check(format + " paragraph", b, [change(note, { text: "NEW", width: 6 })]);
  }

  console.log("edit-preview agrees on " + count + " edits");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
