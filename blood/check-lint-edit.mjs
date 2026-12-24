// Check complete diagnostic arrays, including their order, after the same
// JSON round trip as the standalone command. No builder call sites survive it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import {
  rectangleRoute,
  createDrawing,
  checkDrawingRead,
  editDWG,
  checkEdit,
  editDrawing,
  lintEdit,
  readDWG,
  readDXF,
  toDWG,
  toDXF,
} from "../src/index.ts";
import permit from "../examples/plan-set/set.ts";
import { withFields, withLeaders, withArrays } from "./check-import-dwg-fields.mjs";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
const temp = mkdtempSync(resolve(tmpdir(), "tsdraft-lint-edit-"));
const editFile = resolve(temp, "edit.json");
const readFile = resolve(temp, "read.json");
const rules = new Set();
let count = 0;

function check(label, r, statements = [], extra = {}) {
  const read = JSON.parse(JSON.stringify(r));

  const edit = JSON.parse(
    JSON.stringify({
      format: 0,
      name: "R1",
      file: "workshop.dwg",
      sha256: r.sha256,
      statements,
      ...extra,
    }),
  );

  assert.deepEqual(checkEdit(edit), [], label + " shape");
  assert.deepEqual(checkDrawingRead(read), [], label + " read");
  const expected = lintEdit(edit, read);
  writeFileSync(editFile, JSON.stringify(edit));
  writeFileSync(readFile, JSON.stringify(read));

  const actual = spawnSync(binary, ["lint-edit", editFile, readFile], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });

  assert.equal(actual.status, 0, label + " " + (actual.error?.message ?? actual.stderr));
  assert.equal(actual.stdout, JSON.stringify(expected) + "\n", label);
  count++;

  for (const d of expected) rules.add(d.rule);
}

const move = (handles, transform = { by: [1, 2] }) => ({ kind: "move", handles, transform });
const copy = (handles, transform = { by: [1, 2] }) => ({ kind: "copy", handles, transform });
const erase = (...handles) => ({ kind: "erase", handles });
const change = (handle, changes) => ({ kind: "change", handle, changes });
const layer = (name, changes) => ({ kind: "layer", name, changes });
const viewport = (handle, changes) => ({ kind: "viewport", handle, changes });
const xref = (name, path) => ({ kind: "xref", name, changes: { path } });
const stretch = (handles, window, by = [1, 1]) => ({ kind: "stretch", handles, window, by });
const vertices = (handle, points, bulges) => ({ kind: "vertices", handle, points, bulges });

const window = [
  [0, 0],
  [10, 10],
];

const far = [
  [1000, 1000],
  [1010, 1010],
];

const project = (r, fn) =>
  editDrawing({ file: "workshop.dwg", name: "R1", sha256: r.sha256 }, fn).build(r);

try {
  const bytes = readFileSync(resolve(import.meta.dirname, "../test/workshop.dwg"));
  const r = await readDWG(bytes, { geometry: true });
  const [p, c, t] = r.model.entities.map((e) => e.handle);
  const locked = { ...r, layers: r.layers.map((l) => ({ ...l, locked: true })) };
  check("no changes", r);
  check("census only", await readDWG(bytes), [erase(c)]);
  check("format and hash", { ...r, version: "AC1027" }, [erase(c)], { sha256: "f".repeat(64) });
  check("canonical conflict", locked, [
    move([p, p, c]),
    change("00" + p.toLowerCase(), { color: 2 }),
    copy([c, c, c]),
  ]);
  check("nonexistent", r, [
    erase("fbe"),
    move(["ABD"]),
    copy(["BC"]),
    change("CAD", { layer: "missing" }),
  ]);
  check("missing in partial", { ...r, only: { areas: [window] } }, [erase("abc")]);
  check(
    "unread",
    {
      ...r,
      model: {
        ...r.model,
        unread: [
          { kind: "OLE2FRAME", layer: "0", handle: "ABC" },
          { kind: "HELIX", layer: "0", handle: "DEF" },
        ],
      },
    },
    [erase("ABC", "DEF"), move(["ABC"])],
  );
  check("empty copy seed", { ...r, header: {} }, [copy([p])]);
  check("low copy seed", { ...r, header: { handseed: "1" } }, [copy([t])]);
  check("repeat layers", r, [
    layer("OUTLINE", { locked: true }),
    layer("outline", { on: false }),
    layer("0", { frozen: true, linetype: "ByLayer" }),
    layer("A|WALL", { plot: false }),
  ]);
  check("missing named records", r, [
    change(c, { layer: "MISSING", linetype: "does-not-exist", text: "impossible" }),
    layer("LABEL", { linetype: "?missing" }),
  ]);
  check("mixed xrefs", r, [xref("ghost", "base.dwg"), move([c]), xref("Ghost", "base.dwg")], {
    sheets: ["plan.pdf"],
  });
  const xr = { overlay: false, name: "base", path: "before.dwg", handle: "AB11" };

  for (const path of [
    "C:\\folder\\base.dwg",
    "base.dxf",
    "base",
    "bad|name.dwg",
    " base.dwg",
    "\u3000base.dwg",
    "base.dwg\u00a0",
    "base.",
    "dir/ok.dwg",
    "sub\tbase.dwg",
    "sub\0base.dwg",
    "sub😀base.dwg",
    "sub\tbase.dxf",
  ])
    check("xref path " + path, { ...r, xrefs: [xr] }, [xref("BASE", path)]);

  for (const patch of [{ handle: undefined }, { path: "" }, { paths: 2 }, { name: "sub|base" }])
    check("xref record", { ...r, xrefs: [{ ...xr, ...patch }] }, [
      xref(patch.name ?? xr.name, "after.dwg"),
    ]);

  for (const text of [
    "NEW ROOM Ω",
    "x\ny",
    "x\fy",
    "Z".repeat(65535),
    { replace: ["SHOP", "ROOM"] },
    { replace: ["O", "Z"] },
    { replace: ["absent", "α"] },
  ])
    check("line text", locked, [change(t, { text })]);
  check("wrong kinds", r, [
    change(c, { width: 2 }),
    change(p, { height: 3 }),
    change(t, { attributes: { A: "a" } }),
  ]);
  check("unchanged stretches", r, [stretch([p, c, t], far)]);
  check("whole stretch", r, [
    stretch(
      [p, c, t],
      [
        [-1, -1],
        [400, 400],
      ],
    ),
  ]);
  check("closed vertices", r, [
    vertices(p, [
      [1, 2],
      [3, 4],
      [1, 2],
    ]),
  ]);
  check("other vertices", r, [vertices(c, window)]);
  check("repoint", r, [
    vertices(
      p,
      [
        [0, 0],
        [3, 2],
        [3, 3],
        [0, 3],
      ],
      [0, 0, 0, 0],
    ),
  ]);
  check("invalid count", r, [
    vertices(
      p,
      [
        [0, 0],
        [3, 2],
        [3, 3],
      ],
      [0, 0],
    ),
  ]);
  check("diagnostic limit", r, [
    erase(...Array.from({ length: 1013 }, (_, i) => (0xf0000 + i).toString(16))),
  ]);

  const many = Array.from({ length: 1003 }, (_, i) => ({
    ...r.model.entities[1],
    handle: (0x1000 + i).toString(16),
  }));

  check("warning limit", { ...locked, model: { ...r.model, entities: many } }, [
    erase(...many.map((e) => e.handle)),
  ]);
  const sheet = await readDWG(toDWG(permit), { geometry: true });
  const view = sheet.layouts.flatMap((l) => l.viewports)[0].handle;

  for (const s of [
    erase(view),
    copy([view]),
    move([view], { rotate: 13, about: [0, 0] }),
    move([view], { by: [100, 200] }),
    change(view, { color: 3 }),
    viewport(view, { width: 200 }),
    viewport(view, { freeze: ["missing"] }),
    viewport("FABAB", { on: false }),
    viewport(sheet.model.entities[0].handle, { on: true }),
  ])
    check("sheet " + s.kind, sheet, [s]);

  for (const [format, read] of [
    ["dwg", sheet],
    ["dxf", await readDXF(toDXF(permit), { geometry: true })],
  ]) {
    const handles = read.model.entities.flatMap((e) => (e.handle ? [e.handle] : []));
    check(format + " model erase", read, [erase(...handles)]);
    check(format + " model transform", read, [
      move(handles, { rotate: 20, scale: 2, about: [0, 0] }),
    ]);
    check(format + " model copy", read, [copy(handles)]);
    check(format + " model stretch", read, [stretch(handles, far)]);
    check(
      format + " model changes",
      read,
      handles.map((h) => change(h, { color: 4 })),
    );
  }

  const selected = await readDWG(bytes, {
    geometry: true,
    only: {
      areas: [
        [
          [-20, -20],
          [200, 200],
        ],
      ],
    },
  });

  for (const s of [
    move([p, c, t], { by: [9000, 5000] }),
    move([p, c], { by: [2, 4] }),
    copy([p, c], { by: [9000, 0] }),
    stretch([p, c], window),
    vertices(p, [
      [250, 250],
      [260, 250],
      [270, 260],
    ]),
    change(t, { text: "A" }),
    viewport(r.layouts[0].viewports[0].handle, { center: [1e4, 1e4] }),
  ])
    check("partial " + s.kind, selected, [s]);
  const add = (q) => q.model((m) => m.layer("0", () => m.line([1, 1], [4, 3], { id: "wall" })));
  const plan = project(r, add);
  check("add", r, [], plan);
  check("add without seed", { ...r, header: {} }, [], plan);
  check(
    "add new layer",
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
  const line = { kind: "line", from: [1, 1], to: [3, 3], layer: "OUTLINE", id: "A" };
  const adding = (model, layouts = {}) => ({ additions: { model, layouts, definitions: {} } });
  const dimensions = createDrawing({ units: "in" });
  dimensions.layer("DIM");
  dimensions.dimensionStyle({
    name: "DIMS",
    textHeight: 1,
    arrowhead: "architectural-tick",
    arrowSize: 0.25,
    extensionOffset: 0.25,
    extensionBeyond: 0.25,
    textGap: 0.25,
    precision: 0,
    textFit: "leader",
  });
  const fitSource = toDXF(dimensions.build());
  const fitRead = (source) => readDXF(source, { geometry: true });
  const leader = await fitRead(fitSource);
  const free = await fitRead(fitSource.replace("\r\n279\r\n1\r\n", "\r\n279\r\n2\r\n"));
  assert.equal(free.dimensionStyles.find((s) => s.name === "DIMS").textMove, 2);
  const dim = { layer: "DIM", style: "DIMS", text: "WIDE" };

  for (const reach of [1, 8]) {
    const at = [reach, reach];

    const arcs = [
      { ...dim, kind: "angular-dimension", vertex: [0, 0], from: [4, 0], to: [0, 4], at },
      {
        ...dim,
        kind: "arc-length-dimension",
        center: [0, 0],
        radius: 4,
        startAngle: 0,
        endAngle: 90,
        at,
      },
    ];

    check("DIMTMOVE 2 arcs at " + reach, free, [], adding(arcs));
    check("DIMTMOVE 1 arcs at " + reach, leader, [], adding(arcs));
  }

  const span = {
    ...dim,
    kind: "linear-dimension",
    from: [0, 0],
    to: [4, 0],
    line: [0, 4],
    id: "span",
  };

  const upright = { ...span, to: [0, 4], line: [6, 0], angle: 90, id: "upright" };
  const level = await fitRead(fitSource.replace("\r\n74\r\n0\r\n", "\r\n"));
  check("DIMTOH 1 upright", level, [], adding([upright]));
  check("mixed DIMTOH 1 placement", level, [], adding([span, upright]));
  check("mixed DIMTOH 1 reversed", level, [], adding([upright, span]));

  for (const [label, before, after] of [
    ["unknown DIMTMOVE", "279\r\n1", "279\r\n3"],
    ["DIMJUST", "279\r\n1", "279\r\n1\r\n280\r\n2"],
    ["DIMTAD", "77\r\n1", "77\r\n4"],
    ["DIMTOFL", "172\r\n1", "172\r\n0"],
    ["DIMSOXD", "174\r\n0", "174\r\n0\r\n175\r\n1"],
    ["DIMATFIT", "279\r\n1", "279\r\n1\r\n289\r\n2"],
    ["DIMGAP", "147\r\n0.25", "147\r\n0"],
  ]) {
    const file = fitSource.replace("\r\n" + before + "\r\n", "\r\n" + after + "\r\n");
    assert.notEqual(file, fitSource, label);
    check(label, await fitRead(file), [], adding([span]));
  }

  check("duplicate id", r, [], adding([line, { ...line, id: "a" }]));
  check("cross space duplicate", r, [], adding([line], { "A-101": [line] }));
  check("missing layout", r, [], adding([], { "No sheet": [line] }));
  check("paper", r, [], adding([], { "A-101": [{ ...line, layer: "0" }] }));
  check("reserved id", r, [], adding([{ ...line, id: "@ABC" }]));
  check("missing coordinates", r, [], adding([{ kind: "line" }]));
  check("unknown type", r, [], adding([{ kind: "unknown" }]));

  for (const changes of [{ on: false }, { frozen: true }, { plot: false }])
    check("hidden on changed layer", r, [layer("OUTLINE", changes)], adding([line]));
  const previous = await readDWG(editDWG(bytes, plan, r), { geometry: true });
  const prior = previous.model.entities.find((e) => e.mark?.id === "wall");
  assert.ok(prior);
  const later = project(previous, add);
  check("reused handle", previous, [], later);
  check("copy prior", previous, [copy([prior.handle])], { additions: later.additions });
  check(
    "changed kind",
    previous,
    [],
    adding([{ kind: "circle", center: [0, 0], radius: 2, layer: "0", id: "wall" }]),
  );

  const missing = {
    ...previous,
    model: { ...previous.model, entities: previous.model.entities.filter((e) => e !== prior) },
  };

  check("erased mark", missing, [], later);
  check("excluded mark", { ...missing, only: { areas: [window] } }, [], later);
  check(
    "changed mark",
    {
      ...previous,
      model: {
        ...previous.model,
        entities: previous.model.entities.map((e) => (e === prior ? { ...e, to: [3, 4] } : e)),
      },
    },
    [],
    later,
  );

  const revision = { number: "2" };
  const revInfo = { ...revision, date: "12/01/26", description: "RELOCATE WALL", by: "SF" };
  const drawing = createDrawing({ units: "in" });
  drawing.layer("REV", { color: 1 }, () => {});
  drawing.layer("A", { color: 2 }, () => {
    drawing.line([2, 2], [4, 3]);
    drawing.line([27, 27], [28, 28]);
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
  drawing.layout("T", { paper: "ANSI B" }, (s) =>
    s.viewport([0, 0], 10, 10, { center: [5, 5], ratio: 1, twist: 30 }),
  );

  for (const [format, read] of [
    ["DXF", await readDXF(toDXF(drawing.build()), { geometry: true })],
    ["DWG", await readDWG(toDWG(drawing.build()), { geometry: true })],
  ]) {
    const [wall, remote, path, round] = read.model.entities.map((e) => e.handle);

    const rev = (label, st, part = {}) =>
      check(format + " revision " + label, read, st, { revision, ...part });

    const attributeNote = (m) => {
      m.block("TAG", {}, () =>
        m.circle([0, 0], 2).attribute("NUM", [0, 0], { height: 1, value: "A" }),
      );
      m.leaderStyle({
        name: "NOTE",
        textHeight: 0.15,
        arrowSize: 0.1,
        landing: 0.3,
        gap: 0.06,
        block: "TAG",
      });
      m.leader(
        { block: "TAG", attributes: { NUM: "8" } },
        { style: "NOTE", at: [6, 6], to: [0, 1] },
      );
    };

    check(
      format + " attributed leader preflight",
      read,
      [],
      project(read, (q) => {
        q.model(attributeNote);
        q.layout("S", attributeNote);
      }),
    );
    check(
      format + " new annotation styles",
      read,
      [],
      project(read, (q) =>
        q.model((m) => {
          m.dimensionStyle({
            name: "NEW",
            textHeight: 0.1,
            arrowSize: 0.1,
            extensionOffset: 0,
            extensionBeyond: 0,
            textGap: 0,
            precision: 0,
          });
          m.linearDimension([0, 0], [8, 0], [0, 3], { style: "NEW" });
          m.radiusDimension([0, 0], [3, 4], { style: "NEW" });
          m.diameterDimension([10, 0], [10, 2], { style: "NEW" });
          m.ordinateDimension([5, 2], [5, 12], { style: "NEW", axis: "x" });
          m.tableStyle({ name: "LIST", textHeight: 0.2 });
          m.table({ style: "LIST", at: [15, 6], columns: [2], rows: [["B"]] });
        }),
      ),
    );
    check(
      format + " column addition",
      read,
      [],
      project(read, (q) =>
        q.model((m) => {
          m.paragraph("FIRST\\NSECOND", {
            at: [0, 30],
            height: 1,
            width: 10,
            columns: { height: 3 },
          });
        }),
      ),
    );
    rev("erase", [erase(wall, remote, round)]);
    rev("move", [move([wall, remote])]);
    rev("change", [change(wall, { color: 1 })]);
    rev("stretch", [
      stretch(
        [wall, path],
        [
          [1.9, 2],
          [2.1, 3],
        ],
      ),
    ]);
    rev("vertices", [
      vertices(path, [
        [20, 10],
        [21, 10],
        [22, 11],
      ]),
    ]);
    rev("copy", [copy([wall, remote])]);
    rev("skip revision statements", [erase(wall), move([remote])], {
      revision: { number: "2", statements: [0] },
    });
    rev("bare addition", [], adding([{ ...line, layer: "A" }]));
    rev("paper addition", [], adding([], { S: [{ ...line, layer: "A" }] }));
    rev("new hidden layer", [layer("A", { on: false })], adding([{ ...line, layer: "A" }]));

    const cloud = (
      place,
      op,
      around = [
        [2, 2],
        [6, 6],
      ],
    ) =>
      project(read, (q) => {
        op(q);
        q.revision(revInfo).cloud(
          { window: around },
          { ...place, layer: "REV", offset: 0.5, arc: 2 },
        );
      });

    for (const placement of [{ model: true }, { layout: "S" }]) {
      rev(
        "enclosure",
        [],
        cloud(placement, (q) => q.move([wall], { by: [1, 1] })),
      );
      rev(
        "missed",
        [],
        cloud(placement, (q) => q.move([wall], { by: [15, 15] })),
      );
      rev(
        "outside",
        [],
        cloud(placement, (q) => q.erase(remote)),
      );
      rev(
        "copy in cloud",
        [],
        cloud(placement, (q) => q.copy([wall], { by: [1, 1] })),
      );
      rev(
        "added in cloud",
        [],
        cloud(placement, (q) => q.model((m) => m.layer("A", () => m.line([2, 2], [3, 3])))),
      );
      rev(
        "hidden cloud",
        [],
        cloud(placement, (q) => {
          q.erase(wall);
          q.layer("REV", { on: false });
        }),
      );
    }

    const frozen = structuredClone(read);
    frozen.layouts[0].viewports[0].frozenLayers.push("REV");
    check(
      "frozen cloud",
      frozen,
      [],
      cloud({ model: true }, (q) => q.erase(wall)),
    );
    const paper = read.layouts[0].name;

    for (const table of [
      "acad.ctb",
      "Grayscale.ctb",
      "Monochrome.ctb",
      "Screening 25%.ctb",
      "Firm-standard.ctb",
    ]) {
      const plotted = structuredClone(read);
      plotted.layouts[0].plotStyleTable = table;
      check(
        "plotted addition " + format + " " + table,
        plotted,
        [],
        adding([], { [paper]: [{ ...line, layer: "A" }] }),
      );
      check(
        "visible model ink " + format + " " + table,
        plotted,
        [],
        adding([{ ...line, layer: "A" }]),
      );

      for (const value of ["NOTE", " ", "\u3000", "\u00a0"])
        check(
          "model text ink " + JSON.stringify(value) + " " + format + " " + table,
          plotted,
          [],
          project(plotted, (q) =>
            q.model((m) => m.layer("A", () => m.text([5, 5], value, { height: 1 }))),
          ),
        );
    }
  }

  const blocks = createDrawing({ units: "ft" });
  blocks.block("ONCE", {}, () => {
    blocks.circle([0, 0], 1);
    blocks.attribute("NO", [0, 0], { value: "1", height: 0.25, align: "center" });
  });
  blocks.block("TWICE", {}, () => blocks.line([0, 0], [1, 1]));
  blocks.block("INNER", {}, () => blocks.line([1, 2], [2, 3]));
  blocks.block("OUTER", {}, () => blocks.insert("INNER", [1, 0]));
  blocks.insert("ONCE", [5, 5], { attributes: { NO: "7" } });
  blocks.insert("TWICE", [10, 5]);
  blocks.insert("TWICE", [15, 5]);
  blocks.insert("OUTER", [20, 5]);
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
  blocks.text([4, 8], "SHX", { height: 1, align: "right" });
  blocks.paragraph("OLD", { at: [1, 2], height: 0.25, width: 3 });

  const reflect = {
    mirror: [
      [0, 0],
      [0, 1],
    ],
  };

  const flip = {
    mirror: [
      [0, 0],
      [1, 0],
    ],
  };

  const scale = { scale: 2, about: [1, 1] };

  for (const [format, read] of [
    ["DWG", await readDWG(toDWG(blocks.build()), { geometry: true })],
    ["DXF", await readDXF(toDXF(blocks.build()), { geometry: true })],
  ]) {
    const sample = (label, ...st) => check(format + " " + label, read, st);

    const {
      model: { entities },
    } = read;

    const [insert] = entities;
    const tag = insert.attributes[0].handle;
    const dim = entities.find((e) => e.kind === "dimension").handle;
    const note = entities.find((e) => e.kind === "mtext").handle;
    const [label, shx] = entities.filter((e) => e.kind === "text").map((e) => e.handle);

    const children = ["ONCE", "TWICE", "INNER"].map(
      (name) => read.blocks.find((b) => b.name === name).entities[0].handle,
    );

    for (const s of [
      erase(...children),
      stretch(children, far),
      move(children),
      copy(children),
      move(children, reflect),
    ])
      sample("definition " + s.kind, s);

    for (const op of [
      erase(tag),
      move([tag]),
      change(tag, { text: "X" }),
      copy([insert.handle]),
      move([insert.handle], reflect),
      move([insert.handle], flip),
    ])
      sample("attachment " + op.kind, op);

    for (const attributes of [
      { NO: "A" },
      { nO: "🙂" },
      { None: "no" },
      { NO: { replace: ["7", "8"] } },
      { NO: "A", no: "B" },
    ])
      sample("change tag", change(insert.handle, { attributes }));

    for (const op of [
      copy([dim]),
      move([dim], scale),
      move([dim], reflect),
      stretch(
        [dim],
        [
          [-1, -1],
          [1, 1],
        ],
      ),
      stretch(
        [dim],
        [
          [-1, -1],
          [11, 3],
        ],
      ),
      stretch(
        [dim],
        [
          [9, -1],
          [11, 3],
        ],
        [1, 0],
      ),
    ])
      sample("dimension " + op.kind, op);

    for (const transform of [
      flip,
      reflect,
      {
        mirror: [
          [0, 0],
          [1, 1],
        ],
      },
    ])
      sample("mirroring", move([label, shx, note], transform));

    for (const text of ["PLAN", " REV ", "100%%d", "🙂"])
      sample("placement", change(label, { text }), change(shx, { text }));
    sample("placement height", change(label, { height: 4 }));
    check(
      format + " unavailable font",
      {
        ...read,
        textStyles: read.textStyles.map((s) => ({
          ...s,
          family: undefined,
          font: "unmeasured.shx",
        })),
      },
      [change(label, { text: "NEW" }), copy([shx], flip)],
    );
    sample("change paragraph", change(note, { text: "NEW", width: 6 }));
    check(format + " paragraph font", read, [change(note, { text: "{\\fArial;A}" })]);
  }

  const leaders = await readDWG(withLeaders(), { geometry: true });
  const [note, ...arrows] = leaders.model.entities.map((e) => e.handle);

  for (const s of [
    move(arrows),
    move([note]),
    move([note, ...arrows]),
    move(arrows, scale),
    move(arrows, reflect),
    copy(arrows),
    copy([note]),
    erase(...arrows),
    erase(note),
  ])
    check("leader note " + s.kind, leaders, [s]);
  const fields = await readDWG(withFields(), { geometry: true });
  const field = fields.model.entities[0].handle;

  for (const s of [
    change(field, { text: "PLAIN" }),
    change(field, { text: { replace: ["Site", "Lot"] } }),
    copy([field]),
    move([field]),
  ])
    check("field " + s.kind, fields, [s]);
  const arrays = await readDWG(withArrays(), { geometry: true });
  const group = arrays.model.entities.map((e) => e.handle);

  for (const s of [move(group, scale), move(group, flip), copy(group)])
    check("array " + s.kind, arrays, [s]);

  const nested = await readDXF(
    toDXF(blocks.build()).replaceAll("INNER", "*U4").replaceAll("OUTER", "*U3"),
    { geometry: true },
  );

  const head = nested.model.entities.find((e) => e.block === "*U3");
  const block = nested.blocks.find((b) => b.name === "*U4");
  assert.ok(head && block);

  const related = nested.model.entities
    .filter((e) => e.kind === "insert" || e.kind === "dimension")
    .map((e) => e.handle);

  check("copy nested anonymous definition", nested, [copy([head.handle])]);
  check("copy before addition", nested, [copy(related)], {
    additions: {
      model: [{ kind: "line", from: [0, 1], to: [2, 2], id: "after", layer: "0" }],
      layouts: {},
      definitions: {},
    },
  });
  check(
    "dynamic state",
    { ...nested, blocks: nested.blocks.map((b) => (b === block ? { ...b, stateOf: "1F" } : b)) },
    [copy([head.handle])],
  );
  const hex = (n) => n.toString(16).toUpperCase();

  for (const length of [1000, 1001]) {
    const chain = Array.from({ length }, (_, i) => ({
      ...block,
      handle: hex(0x10000 + i),
      name: "*U" + i,
      entities:
        i + 1 === length
          ? []
          : [{ ...head, handle: hex(0x20000 + i), blockHandle: undefined, block: "*U" + (i + 1) }],
    }));

    const entities = Array.from({ length: length === 1000 ? 12 : 1 }, (_, i) => ({
      ...head,
      handle: hex(0x30000 + i),
      block: "*U0",
      blockHandle: undefined,
    }));

    const handles = entities.map((e) => e.handle);
    check(
      "copy limit " + length,
      {
        ...nested,
        header: { ...nested.header, handseed: "50000" },
        model: { ...nested.model, entities },
        blocks: chain,
      },
      [copy(length === 1000 ? [handles[0], ...handles] : handles)],
    );
  }

  check("missing layer", r, [], adding([{ ...line, layer: "NEVER-DEFINED" }]));
  check("missing linetype", r, [], adding([{ ...line, linetype: "NOTREAL" }]));
  check(
    "missing style",
    r,
    [],
    adding([{ kind: "text", value: "MISSING", at: [1, 1], height: 1, style: "ABC", layer: "0" }]),
  );
  check("conflicting layer", r, [], {
    additions: {
      ...adding([line]).additions,
      definitions: { layers: [{ name: "OUTLINE", color: 198 }] },
    },
  });

  const more = Array.from({ length: 14 }, (_, i) => ({
    ...line,
    layer: "UNKNOWN" + i,
    id: "A" + i,
  }));

  check("many missing layers", r, [], adding(more));
  check(
    "new hidden layer",
    r,
    [],
    project(r, (q) =>
      q.model((m) => m.layer("OFF", { color: 4, off: true }, () => m.circle([3, 3], 1))),
    ),
  );
  check(
    "new styled label",
    r,
    [],
    project(r, (q) =>
      q.model((m) => {
        m.textStyle({ name: "NOTES", font: "Arial" });
        m.layer("OUTLINE", () => m.text([0, 1], "X", { height: 0.25, style: "NOTES" }));
      }),
    ),
  );

  const ink = createDrawing({ units: "in" });
  ink.layer("A-REV", { color: 1 });
  ink.text([10, 16.7], "MODEL NOTE", { height: 0.3 });
  ink.layout("X", { paper: "ARCH D" }, (sheet) => {
    sheet.viewport([0, 0], 16, 16, { center: [16, 16], ratio: 2 });
    ink.text([6, 8.35], "PAPER NOTE", { height: 0.15 });
  });
  ink.arc([12, 12], 3, 0, 90);
  ink.polyline(
    [
      [10, 10],
      [14, 10],
      [14, 14],
    ],
    false,
    { bulges: [0.25, 0.3] },
  );

  for (const [format, read] of [
    ["DWG", await readDWG(toDWG(ink.build()), { geometry: true })],
    ["DXF", await readDXF(toDXF(ink.build()), { geometry: true })],
  ]) {
    const [model, arc, curve] = read.model.entities.map((e) => e.handle);

    for (const factor of [1, 2]) {
      const place = factor === 2 ? { model: true } : { layout: "X" };

      const around = {
        window: [
          [4 * factor, 4 * factor],
          [8 * factor, 8 * factor],
        ],
      };

      const addCloud = (q, route) =>
        q.revision(revInfo).cloud(around, { ...place, arc: 1, offset: 0.25, route });

      check(
        format + " crossing",
        read,
        [],
        project(read, (q) => addCloud(q, rectangleRoute)),
      );
      check(
        format + " auto route",
        read,
        [],
        project(read, (q) => addCloud(q, undefined)),
      );
      check(
        format + " move into crossing",
        read,
        [],
        project(read, (q) => {
          q.move([model], { by: [0, -0.1] });
          addCloud(q, rectangleRoute);
        }),
      );
    }

    check(
      format + " revision with refused stretch",
      read,
      [
        stretch(
          [arc, curve],
          [
            [11, 13.5],
            [16, 16],
          ],
        ),
      ],
      { revision },
    );
    check(
      format + " arc and curve stretch",
      read,
      [
        stretch(
          [arc],
          [
            [11, 14.5],
            [16, 16],
          ],
        ),
        stretch(
          [curve],
          [
            [11, 13.5],
            [16, 16],
          ],
        ),
      ],
      { revision },
    );
    check(
      format + " arc and curve mirror",
      read,
      [
        move([arc, curve], {
          mirror: [
            [12, 0],
            [12, 1],
          ],
        }),
      ],
      { revision },
    );
    check(
      format + " arc and curve partial",
      {
        ...read,
        only: {
          areas: [
            [
              [0, 0],
              [20, 20],
            ],
          ],
        },
      },
      [
        stretch(
          [arc, curve],
          [
            [11, 14.5],
            [16, 16],
          ],
          [35, 40],
        ),
      ],
    );
    check(format + " curved revision", read, [erase(arc, curve)], { revision });
    check(
      format + " rotated curved revision",
      read,
      [move([arc, curve], { about: [12, 12], rotate: 45 })],
      { revision },
    );

    for (const area of [
      [
        [11, 14],
        [13, 16],
      ],
      [
        [13, 13],
        [14.5, 14.5],
      ],
      far,
      [
        [8, 8],
        [16, 16],
      ],
    ])
      check(format + " arc stretch", read, [stretch([arc, curve], area)]);
  }

  const paragraph = createDrawing({ units: "in" });
  paragraph.paragraph("LABEL", { at: [0, 0], height: 1, width: 6 });
  const rich = await readDWG(toDWG(paragraph.build()), { geometry: true });
  const [old] = rich.model.entities;

  for (const [value, from, to = "NEW"] of [
    ["TITLE", "TIT", "%%p"],
    ["A %%d", "°", "degrees"],
    ["A%%pB", "±", "+"],
    ["\\U+0041BC", "AB"],
    ["A\\PB", "A\nB", "C\nD"],
    ["A\\NB", "A\nB"],
    ["A\nB", "A\nB"],
    ["A\\~B", "A B"],
    ["A{\\H2x;B}C", "AB"],
    ["A{\\H2x;B}C", "BC"],
    ["A{\\H2x;BC}D", "AB"],
    ["A\\H2x;BC", "AB"],
    ["A\\LB\\lC", "AB"],
    ["A\\S1#2;B", "1#2"],
    ["A\\S1#2;B", "1"],
    ["A\\S1#2;B", "#2"],
    ["A\\S1\\;2;B", "1;2"],
    ["A{B}C", "ABC", "{\\new}"],
    ["A\\{B\\}", "{B}"],
    ["Ω abc 🧭", "abc 🧭", "📍"],
    ["ABABA", "ABA"],
  ])
    check(
      "formatted replacement " + value,
      { ...rich, model: { ...rich.model, entities: [{ ...old, value }] } },
      [change(old.handle, { text: { replace: [from, to] } })],
    );

  const paragraphRead = (value, fields = {}) => ({
    ...rich,
    model: { ...rich.model, entities: [{ ...old, value, ...fields }] },
  });

  const firm = "\\fFirm Serif|b0;";
  const tabs = "\\pxi-3,l3,tr3;";

  const paragraphCode = (value, text) =>
    check("whole paragraph " + text, paragraphRead(value), [change(old.handle, { text })]);

  paragraphCode(firm + "A", firm + "B");
  paragraphCode(firm + "A", "\\fFirm Serif|b1;B");
  paragraphCode(firm + "A", "\\FFirm Serif|b0;B");
  paragraphCode(firm + "A", "\\fUnknown;B");
  paragraphCode("\\" + firm + "A", firm + "B");
  paragraphCode("\\S" + firm + "A;", firm + "B");
  paragraphCode("\\FFirm;A", "\\FFirm;B");
  paragraphCode(tabs + "A", tabs + "B");
  paragraphCode(tabs + "A", "B\\P" + tabs + "C");
  paragraphCode(tabs + "A", "\\pxi-2,l3,tr3;B");
  paragraphCode(firm + tabs + "A", tabs + firm + "B" + firm + "C");
  paragraphCode("A", "\\pqc;A\\P\\pqr;B");
  paragraphCode("A", "{\\fArial|i1;A}");

  const columns = { gutter: 5, height: 3 };
  const replace = { replace: ["ONE", "ONE\nMORE"] };

  for (const [value, changes, col = columns] of [
    ["FIRST\\NSECOND", { text: { replace: ["SECOND", "LAST"] } }],
    ["ONE\\PTWO\\NMARK", { text: replace }],
    ["ONE\\NTWO", { text: replace }, { gutter: 5, heights: [3] }],
    ["ONE\\NTWO", { text: replace, width: 7 }],
    ["ONE\\NTWO", { height: 0.5 }],
    ["ONE\\NTWO", { text: "A\\NB" }],
    ["ONE", { text: "A\\PB\\PC" }],
    ["ONE", { width: 4 }],
    ["ONE", { width: 7 / 3, height: 1 / 7 }, { gutter: 2 / 3, height: 8 / 7 }],
    ["ONE", { width: 2 }, { ...columns, count: 2 }],
    [Array(1000).fill("X").join("\\N") + "ONE", { text: replace }],
  ])
    check(
      "paragraph columns " + JSON.stringify(changes),
      paragraphRead(value, { width: 10, columns: col }),
      [change(old.handle, changes)],
    );

  const leadersDrawing = createDrawing();
  leadersDrawing.textStyle({ name: "BODY", font: "Arial" });
  leadersDrawing.leaderStyle({
    name: "NOTE",
    textStyle: "BODY",
    textHeight: 0.18,
    arrowSize: 0.18,
    landing: 0.36,
    gap: 0.09,
  });
  leadersDrawing.leader("PIPE NOTE", { style: "NOTE", at: [2, 2], to: [0, 0] });
  const callouts = await readDXF(toDXF(leadersDrawing.build()), { geometry: true });
  const [callout] = callouts.model.entities;

  for (const changes of [
    { text: "NEW\\PLINE", width: 2 },
    { text: "" },
    { height: 1, boxHeight: 0 },
    { text: "A".repeat(5001) },
    { text: "A".repeat(65535) },
    { text: "NEW", attributes: { A: "B" } },
    { text: { replace: ["PIPE", "DUCT"] } },
  ])
    check("multileader change", callouts, [change(callout.handle, changes)]);
  check(
    "multileader unmeasured font",
    {
      ...callouts,
      textStyles: callouts.textStyles.map((s) => ({ ...s, family: undefined, font: "firm.shx" })),
    },
    [change(callout.handle, { width: 2 })],
  );
  check(
    "multileader attachment",
    {
      ...callouts,
      model: { ...callouts.model, entities: [{ ...callout, textAttachment: 2 }] },
    },
    [change(callout.handle, { text: "NEW" })],
  );

  const styled = await readDWG(toDWG(blocks.build()), { geometry: true });

  const newLabel = {
    kind: "text",
    at: [1, 2],
    height: 1,
    layer: "0",
    value: "Door 5",
    align: "center",
    id: "door",
  };

  for (const style of ["Standard", "NOTES"]) {
    check("justified label " + style, styled, [], adding([{ ...newLabel, style }]));

    const substitute = {
      ...styled,
      textStyles: styled.textStyles.map((current) => ({
        ...current,
        family: undefined,
        font: "firm.shx",
      })),
    };

    check("substitute " + style, substitute, [], adding([{ ...newLabel, style }]));
    check("plain " + style, substitute, [], adding([{ ...newLabel, align: "left", style }]));
  }

  const pale = await readDXF(toDXF(drawing.build()), { geometry: true });
  check(
    "mixed ink",
    { ...pale, layouts: pale.layouts.map((l) => ({ ...l, plotStyleTable: "acad.ctb" })) },
    [],
    adding(
      [
        { ...line, id: "first", layer: "A" },
        { ...line, id: "second", layer: "A" },
      ],
      { S: [{ ...line, id: "last", layer: "A" }] },
    ),
  );
  check(
    "mixed ink unknown",
    { ...pale, layouts: pale.layouts.map((l) => ({ ...l, plotStyleTable: "Firm.ctb" })) },
    [],
    adding([{ ...line, id: "first", layer: "A" }], { S: [{ ...line, id: "last", layer: "A" }] }),
  );
  assert.ok(rules.size >= 30, "coverage of distinct edit rules");
  console.log(`Checked ${count} edit reports across ${rules.size} rules.`);

  if (process.argv.includes("--live")) {
    const { nativeEngine } = await import("./native.mjs");
    const { checkLintEditOptions } = await import("./check-lint-edit-options.mjs");
    await checkLintEditOptions(nativeEngine((call) => call));
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
