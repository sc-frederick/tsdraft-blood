// Previews of edits: each picture before and after, what changed, and what lint says.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as reference from "../src/index.ts";
import { storedPng } from "../src/raster.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { BORDER, BORDER_PATH } from "../examples/plan-set/lib/frame.ts";
import { mtextHandles, withFields } from "../test/fields-dxf.ts";

const { createDrawing, toDWG, toDXF } = reference;
const move = (handles, transform = { by: [1, -2] }) => ({ kind: "move", handles, transform });
const copy = (handles, transform = { by: [10, 0] }) => ({ kind: "copy", handles, transform });
const change = (handle, changes) => ({ kind: "change", handle, changes });
const erase = (...handles) => ({ kind: "erase", handles });

async function editor(bench, file, bytes) {
  const { library, record, save, path, folder } = bench;
  const { preview } = await import("../cli/src/worker/preview.ts");
  const source = save(file, bytes);
  const reader = file.endsWith(".dwg") ? library.readDWG : library.readDXF;
  const read = await reader(readFileSync(source), { geometry: true, olePictures: true });
  const header = { name: "R1", file, sha256: read.sha256 };
  const plan = (statements, extra = {}) => ({ ...header, format: 0, statements, ...extra });

  // The library's own answers, also for a read no file holds.
  async function answers(name, steps, extra, given = read) {
    const edit = Array.isArray(steps) ? plan(steps, extra) : steps;
    const label = file + " " + name;
    await record(label + " lint", () => library.lintEdit(edit, given));
    const shown = await record(label + " preview", () => bench.editPreview(given, edit));

    for (const [i, statement] of edit.statements.entries())
      await record(label + " place " + i, () =>
        library.statementPlace(given, statement, shown?.edited),
      );

    return { edit, shown };
  }

  async function compare(name, steps, { extra, refuses, ...options } = {}) {
    const { edit } = await answers(name, steps, extra);
    const label = file + " " + name + " worker";

    return record(label, async () => {
      const { timings, files, ...result } = await preview({
        id: 1,
        type: "preview",
        cwd: folder,
        width: 1600,
        changes: true,
        ...options,
        plan: { source: path(file), root: folder, edit, calls: [], fontFiles: [], sheets: [] },
      });

      assert.ok(timings && files);
      assert.ok(result.ok, label + " " + JSON.stringify(result.diagnostics));

      return result;
    }).then((result) => {
      assert.equal(result === undefined, refuses === true, label);

      return result;
    });
  }

  return { read, header, plan, answers, compare };
}

async function drawings(bench) {
  const d = createDrawing({ units: "in" });
  d.line([0, 0], [7, 2]);
  d.circle([3, 4], 1);
  d.text([4, 3], "EXISTING", { height: 0.2 });
  d.layer("Guide", { plot: false }, () => d.line([0, 1], [6, 7]));
  d.block("Part", {}, () => d.line([0, 0], [1, 2]));
  d.insert("Part", [1, 1]);

  for (const name of ["Café", "Cafè"])
    d.layout(name, { paper: "ARCH D" }, (s) => {
      s.viewport([1, 1], 11, 11, { center: [4, 3], ratio: 1 });
      d.text([14, 7], name, { height: 0.35 });
    });
  d.layout("Blank", { paper: "ANSI A" }, () => {});
  const drawing = d.build();

  for (const [ext, bytes] of [
    ["dxf", toDXF(drawing)],
    ["dwg", toDWG(drawing)],
  ]) {
    const { read, header, compare } = await editor(bench, "plan." + ext, bytes);
    const [line, circle, , guide] = read.model.entities.map((e) => e.handle);
    const insert = read.model.entities.find((e) => e.kind === "insert").handle;
    const member = read.blocks.find((b) => b.name === "Part").entities[0].handle;
    const sheet = read.layouts.find((l) => l.name === "Café");
    const paper = sheet.entities[0].handle;
    const far = { by: [16, -7] };
    const mixed = [move([line, paper], far), erase(circle)];

    const viewport = (changes) => ({
      kind: "viewport",
      handle: sheet.viewports[0].handle,
      changes,
    });

    await compare("unchanged", []);
    const sparse = await compare("mixed", mixed);

    for (const mark of ["erased", "moved-from", "moved"])
      assert.ok(sparse.changes.svg.includes(`data-change="${mark}"`));
    await compare("no changes requested", [erase(circle)], { changes: false });
    await compare("insert", [move([insert], far)]);
    await compare("viewport", [viewport({ width: 8 }), move([line, paper], far)]);
    await compare("block", [move([member], far), erase(circle)]);
    await compare("whole without changes", [move([member], far)], { changes: false });
    await compare("redrawn and copied", [viewport({ height: 9 }), copy([line], far)]);
    await compare("layer", [
      { kind: "layer", name: "Guide", changes: { plot: true } },
      move([guide], far),
    ]);
    await compare("non-plotting", [move([guide], far)], { drawNoPlot: true });
    await compare("model view", mixed, { view: { box: [1, 1, 9, 6] } });
    await compare("layout view", mixed, { view: { box: [0, 0, 9, 7], layout: "Café" } });
    await compare("one layout", [move([paper], far)], { extra: { only: { layouts: ["Café"] } } });
    const stale = await compare("stale", mixed, { extra: { sha256: "0".repeat(64) } });
    assert.ok(stale.diagnostics.some((x) => x.rule === "edit-hash"));
    const unknown = await compare("unknown handle", [move([line], far), erase("DEADBEEF")]);
    assert.ok(unknown.diagnostics.some((x) => x.rule === "edit-missing"));

    const add = reference
      .editDrawing(header, (e) => {
        e.model((m) => m.layer("0", () => m.text([4, 3], "ADDED", { height: 0.2 })));
        e.layout("Blank", (m) => m.layer("0", () => m.circle([1, 1], 0.5)));
      })
      .build(read);

    const added = await compare("additions", add);
    assert.match(added.changes.svg, /data-change="added"/);
    assert.ok(added.diagnostics.some((x) => x.rule === "text-overlaps-text"));
  }
}

function statementsDrawing() {
  const d = createDrawing({ units: "in" });
  d.line([0, 0], [6, 4]);
  d.circle([1, 2], 1);
  d.text([1, 1], "ROOM", { height: 1 });
  d.block("DETAIL", { base: [1, 2] }, () => d.line([1, 2], [3, 2]));
  d.insert("DETAIL", [50, 60], { rotation: 90, scale: [-2, 3] });

  for (const [name, x] of [
    ["West", 50],
    ["East", 26],
    ["Site", 1],
  ])
    d.layout(name, { paper: "ARCH D" }, (s) => {
      s.viewport([1, 1], 10, 10, { center: [x, x === 1 ? 1 : 58], ratio: 1 });
      d.line([0, 0], [2, 1]);
    });

  return d.build();
}

async function statements(bench) {
  const drawing = statementsDrawing();

  for (const [ext, bytes] of [
    ["dxf", toDXF(drawing)],
    ["dwg", toDWG(drawing)],
  ]) {
    const { read, header, plan, answers, compare } = await editor(bench, "steps." + ext, bytes);
    const [line, circle, text] = read.model.entities.map((e) => e.handle);
    const member = read.blocks.find((b) => b.name === "DETAIL").entities[0].handle;
    const paper = read.layouts.find((l) => l.name === "West").entities[0].handle;
    const view = read.layouts.find((l) => l.name === "Site").viewports[0].handle;
    const missing = change(circle, { layer: "MISSING" });
    const xref = (name, path) => ({ kind: "xref", name, changes: { path } });

    const window = [
      [-3, -3],
      [3, 3],
    ];

    const points = [
      [12, -1],
      [15, 4],
    ];

    const mirror = [
      [0, 0],
      [1, 2],
    ];

    for (const [name, steps, extra] of [
      ["move and erase", [move([line.toLowerCase(), circle]), erase(text)]],
      ["paper", [move([paper]), change(text, { text: "UPDATED" })]],
      ["conflict", [move([circle]), erase(circle), move([text])]],
      ["invalid mixed", [change(paper, { layer: "MISSING" }), move([line]), erase("ABCDEF")]],
      ["stale", [move([member]), change(paper, { layer: "MISSING" })], { sha256: "f".repeat(64) }],
      ["between views", [move([member], { by: [0, 8] })]],
      ["stretch", [{ kind: "stretch", handles: [line], by: [1, -5], window }]],
      ["vertices", [{ kind: "vertices", handle: line, points }]],
      [
        "layer and viewport",
        [
          { kind: "layer", name: "0", changes: { locked: true } },
          { kind: "viewport", handle: view, changes: { width: 12 } },
        ],
      ],
      ["mirror", [copy([line, circle], { mirror })]],
      ["rotation", [move([line, circle], { rotate: 25, scale: 2, about: [1, 1], by: [-1, 4] })]],
      ["repath", [xref("NOT-HERE", "other.dwg"), move([line])]],
      ["repeated targets", [move(Array(2048).fill(line))]],
      ["copy twice", [copy([line, line, text])]],
      ["copy a missing handle", [copy(["FFFFFFF", circle])]],
      ["same layer", [change(line, { layer: read.model.entities[0].layer })]],
      [
        "missing and frozen layers",
        [missing, { kind: "layer", name: "0", changes: { frozen: true } }],
      ],
    ]) {
      await compare(name, steps, { extra });
    }

    const { additions } = reference
      .editDrawing(header, (e) =>
        e.model((m) => {
          m.line([5, 5], [6, 5], { id: "wall" });
          m.text([5, 6], "NEW", { height: 1, id: "note" });
        }),
      )
      .build(read);

    await compare("addition", [], { extra: { additions } });
    await compare("addition beside a refused change", [missing, move([line])], {
      extra: { additions },
    });

    // Reads that no file here gives.
    const { handseed: _, ...noNext } = read.header;
    const attached = { name: "base", overlay: false, handle: "AB11", path: "old.dwg" };
    const locked = read.layers.map((l) => ({ ...l, locked: true }));
    const { edited } = reference.editPreview(read, plan([], { additions }));
    const wall = edited.model.entities.find((e) => e.mark?.id === "wall").handle;

    for (const [name, given, steps, extra] of [
      ["path", { ...read, xrefs: [attached] }, [xref("BASE", "new.dwg")]],
      [
        "stable ordering",
        { ...read, layers: locked },
        [move([line]), erase("ABCDEF"), change(paper, { layer: "MISSING" })],
      ],
      ["copy without a next handle", { ...read, header: noNext }, [copy([line]), missing]],
      [
        "addition without a next handle",
        { ...read, header: noNext },
        [move([line])],
        { additions },
      ],
      ["replaced addition", edited, [move([line])], { additions }],
      ["copied addition", edited, [copy([wall])], { additions }],
    ])
      await answers(name, steps, extra, given);
    const steps = Array.from({ length: 1100 }, () => erase("FFFFFF"));
    await bench.record("malformed statement " + ext, () =>
      bench.library.lintEdit(plan([move(["not-a-handle"])]), read),
    );
    await bench.record("many refused statements " + ext, () =>
      bench.library.lintEdit(plan(steps), read),
    );
  }
}

async function texts(bench) {
  // Keep a font spelling the file holds. A new drawing cannot introduce it.
  const d = createDrawing({ units: "ft" });
  d.paragraph("{\\fArial;FIRM}", { at: [0, 0], height: 1, width: 20 });
  d.paragraph("PLAIN", { at: [0, 10], height: 1, width: 20 });
  const firm = toDXF(d.build()).replace("{\\fArial;FIRM}", "{\\fFirm Serif|b0;FIRM}");
  const notes = await editor(bench, "notes.dxf", firm);
  const plain = notes.read.model.entities.find((e) => e.value === "PLAIN").handle;
  await notes.compare("held font", [change(plain, { text: "{\\fFirm Serif|b0;NEW NOTE}" })]);
  await notes.compare("unheld font", [change(plain, { text: "{\\fOther Serif|b0;NEW}" })]);

  const styled = createDrawing();
  styled.textStyle({ name: "NOTE", font: "Arial" });
  styled.leaderStyle({
    name: "MARK",
    textHeight: 0.18,
    arrowSize: 0.18,
    landing: 0.36,
    gap: 0.09,
    textStyle: "NOTE",
  });
  styled.leader("ABOVE", { style: "MARK", at: [12, 22], to: [10, 20], side: "above" });
  styled.leader("BELOW", { style: "MARK", at: [12, 32], to: [10, 34], side: "below" });
  const leaders = await editor(bench, "leaders.dxf", toDXF(styled.build()));
  await leaders.compare(
    "vertical notes",
    leaders.read.model.entities.map((e) => change(e.handle, { height: 0.36 })),
  );

  const chain = createDrawing();
  chain.block("B0", {}, () => {});

  for (let i = 1; i <= 128; i++)
    chain.block("B" + i, {}, () => chain.insert("B" + (i - 1), [1, 2]));
  chain.insert("B128", [0, 0]);
  chain.line([0, 0], [1, 1]);
  const empty = await editor(bench, "chain.dxf", toDXF(chain.build()));
  await empty.compare("empty chain", [
    move([empty.read.model.entities.find((e) => e.kind === "insert").handle]),
  ]);
}

// A conflict on an owner need not cover its attributes or its picture.
async function owners(bench) {
  const d = createDrawing({ units: "in" });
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
  const drawing = d.build();

  for (const [ext, bytes] of [
    ["dxf", toDXF(drawing)],
    ["dwg", toDWG(drawing)],
  ]) {
    const { read, compare } = await editor(bench, "owners." + ext, bytes);
    const [tag, dim, note] = read.model.entities.map((e) => e.handle);
    await compare("tag", [move([tag]), erase(tag)]);
    await compare("dimension", [move([dim]), erase(dim)]);
    await compare("missing attribute", [
      change(tag, { attributes: { MISSING: "X" } }),
      move([note]),
    ]);
    await compare("attribute", [change(tag, { attributes: { NO: "8" } }), move([dim, note])]);
  }
}

async function files(bench) {
  const gradient = {
    name: "linear",
    colors: [
      [255, 0, 0],
      [0, 0, 255],
    ],
  };

  const under = createDrawing();
  under.line([1, 2], [6, 7]);
  bench.save("media/base.dwg", toDWG(under.build()));
  const pixels = new Uint8Array([12, 23, 34, 56, 67, 78]);
  bench.save("media/tile.png", storedPng(2, 1, 3, pixels));

  const points = [
    [0, 0],
    [4, 0],
    [4, 2],
    [0, 2],
  ];

  const d = createDrawing({ units: "in" });
  d.hatch([{ points }], { gradient });
  d.image("tile.png", [0, 0], { width: 2, pixels: [2, 1] });
  d.xref("Base", "base.dwg");
  d.insert("Base", [1, 2]);
  const bytes = toDXF(d.build());
  const { read, compare } = await editor(bench, "media/host.dxf", bytes);
  const [hatch, image] = read.model.entities.map((e) => e.handle);
  const kept = await compare("keep and redraw definitions", [move([image])]);
  assert.match(kept.svg, /data:image\/png/);
  assert.match(kept.changes.svg, /linearGradient/);
  await compare("remove gradient", [erase(hatch)]);
  const repath = { kind: "xref", name: "Base", changes: { path: "other.dwg" } };
  const repathed = await compare("repath", [repath]);
  assert.ok(repathed.diagnostics.some((x) => x.rule === "edit-xref"));
  const absent = await editor(bench, "absent/host.dxf", bytes);
  await absent.compare("files that are not there", [move([absent.read.model.entities[1].handle])]);

  const workshop = readFileSync(new URL("../test/workshop.dwg", import.meta.url));
  const shop = await editor(bench, "shop.dwg", workshop);
  const [outline, circle, text] = shop.read.model.entities.map((e) => e.handle);
  await shop.compare("mixed", [move([outline, text]), erase(circle)]);
  await shop.compare("copies", [
    copy([outline, circle, text], { rotate: 25, about: [1, 2], by: [8, 1] }),
  ]);
  await shop.compare("erase all", [erase(text, outline, circle)]);

  bench.save(BORDER_PATH, toDWG(xrefs[BORDER]));
  const set = await editor(bench, "permit-edit.dxf", toDXF(permit));
  const line = set.read.model.entities.find((e) => e.kind === "line" && e.handle).handle;
  const moved = await set.compare("permit set", [move([line])]);
  assert.equal(moved.layouts.length, 15);
}

async function fields(bench) {
  const d = createDrawing({ units: "in" });
  d.paragraph("Sheet Model", { at: [2, 1], height: 0.2 });
  const dxf = toDXF(d.build());
  const handle = mtextHandles(dxf).get("Sheet Model");
  const part = { code: "\\AcVar Ctab", evaluation: 63 };
  const template = "Sheet %<\\_FldIdx 0>%";
  const spec = { template, parts: [{ ...part, value: "Model" }] };
  const title = await editor(bench, "fields/title.dxf", withFields(dxf, { [handle]: spec }));
  assert.ok(title.read.model.entities[0].fieldText);
  await title.compare("move field", [move([handle])]);
  await title.compare("copy field", [copy([handle])]);

  const host = createDrawing({ units: "in" });
  host.xref("TB", "title.dwg");
  host.line([0, 0], [3, 2]);

  for (const name of ["First", "Second"])
    host.layout(name, { paper: "ARCH D" }, () => host.insert("TB", [0, 0]));
  const named = toDXF(host.build()).replace("title.dwg", "title.dxf");
  const sheets = await editor(bench, "fields/sheets.dxf", named);

  const drawn = await sheets.compare("dynamic fields", [
    move([sheets.read.model.entities[0].handle]),
  ]);

  for (const { name, svg } of drawn.layouts) assert.ok(svg.includes("Sheet " + name));

  // More fields than one picture works out force a whole redraw.
  const many = createDrawing({ units: "in" });
  many.line([0, 0], [4, 4]);
  const parts = Array.from({ length: 64 }, () => ({ ...part, value: "x" }));
  const slots = parts.map((_, i) => "%<\\_FldIdx " + i + ">%").join("");
  const values = Array.from({ length: 36 }, (_, i) => i + " " + "x".repeat(parts.length));

  for (const [i, value] of values.entries()) many.paragraph(value, { at: [0, i], height: 0.2 });
  const first = toDXF(many.build());
  const handles = mtextHandles(first);

  const specs = Object.fromEntries(
    values.map((value, i) => [handles.get(value), { template: i + " " + slots, parts }]),
  );

  const spent = await editor(bench, "fields/budget.dxf", withFields(first, specs));
  await spent.compare("past the field limit", [move([spent.read.model.entities[0].handle])]);
}

// The preview draws the file as it was before the edit, so toSVG refuses one that walks too much
// even where the edit takes that out or a view leaves it out.
async function tooMuch(bench) {
  const line = { kind: "line", layer: "0", from: [0, 0], to: [1, 1] };
  const insert = (block) => ({ kind: "insert", block, at: [0, 0], layer: "0" });
  const drawing = createDrawing({ units: "in" }).build();

  const blocks = [
    { name: "Fill", base: [0, 0], entities: Array(1000).fill({ ...line, layer: "Hidden" }) },
    { name: "Many", base: [0, 0], entities: Array(2100).fill(insert("Fill")) },
  ];

  const layers = [...drawing.layers, { name: "Hidden", color: 1, off: true }];
  const bytes = toDXF({ ...drawing, layers, blocks, entities: [insert("Many"), line] });
  const { read, compare } = await editor(bench, "many.dxf", bytes);
  const first = read.model.entities.find((e) => e.kind === "insert").handle;
  const shown = { kind: "layer", name: "0", changes: { color: 3 } };
  await compare("past the limit", [erase(first), shown], { refuses: true });
  await compare("view past the limit", [erase(first), shown], {
    refuses: true,
    view: { box: [0, 0, 2, 2] },
  });
}

export async function cases(bench) {
  await drawings(bench);
  await statements(bench);
  await texts(bench);
  await owners(bench);
  await files(bench);
  await fields(bench);
  await tooMuch(bench);
}
