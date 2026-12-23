import assert from "node:assert/strict";
import {
  createDrawing,
  readDXF,
  toDXF,
  readDWG,
  toDWG,
  sheetShows,
  spaceShows,
  nearPoint,
  xrefAreas,
} from "../src/index.ts";
import { questionsAPI } from "./questions.mjs";

export async function checkQuestions(call) {
  let hits = 0;

  const api = questionsAPI((name, ...args) => {
    assert.equal(name, "tsdraft_questions");
    const data = call(name, ...args);

    if (data && data.length !== 4) hits++;

    return data;
  });

  const readers = { sheetShows, spaceShows, nearPoint, xrefAreas };

  function same(method, read, ...args) {
    const expected = readers[method](read, ...args);
    const before = hits;
    const actual = api[method](read, ...args);
    assert.equal(hits, before + 1, method + " must run in Blood");
    assert.deepStrictEqual(actual, expected);

    return actual;
  }

  const d = createDrawing({ units: "in" });
  d.layer("INK", { color: 3 }, () => {
    d.line([8, 0], [0, 8]);
    d.line([0, 0], [2, 2]);
    d.rect([-100, -100], 200, 200);
    d.circle([3, 1], 0.5);
    d.text([1, 1], "Plan", { height: 0.25 });
    d.paragraph("Layer\\PNotes", { at: [1, 3], height: 0.2 });
  });
  d.layout("Turned", { paper: "ARCH D" }, (s) => {
    d.text([2, 1], "PAPER", { height: 0.25 });
    s.viewport([1, 1], 10, 10, { center: [0, 0], ratio: 1, twist: 45 });
  });
  const drawing = d.build();
  const dxf = await readDXF(toDXF(drawing), { geometry: true });
  const dwg = await readDWG(toDWG(drawing), { geometry: true });

  for (const file of [dxf, dwg]) {
    same("spaceShows", file);
    same("spaceShows", file, { layout: "turned" });
    same("sheetShows", file, "Turned");
    same("sheetShows", file, "absent");
    same("nearPoint", file, [2, 2], { within: 30 });
    same("nearPoint", file, [5, 4], { within: 3, sheet: "Turned", most: 2 });
    same("nearPoint", file, [1, 1], { layout: "absent" });
    same("nearPoint", file, [1, 1], { within: 1, limits: { entities: 1 } });
    same("sheetShows", file, "Turned", { limits: { work: 3 } });
  }

  const plan = createDrawing({ units: "ft" });
  plan.layer("LABEL", { color: 4 }, () => plan.text([5, 50], "PLAN", { height: 2 }));
  plan.layer("NOTES", { color: 1 }, () => plan.text([80, 5], "NOTE", { height: 2 }));
  plan.block("TAG", {}, () => {
    plan.line([0, 0], [4, 4]);
    plan.text([1, 1], "MARK", { height: 1 });
  });
  plan.insert("TAG", [12, 52]);
  const model = await readDXF(toDXF(plan.build()), { geometry: true });
  const host = createDrawing({ units: "ft" });
  host.xref("BASE", "base.dwg", { attach: true });
  host.layer("X-MODEL", { color: 8 }, () => host.insert("BASE", [0, 0]));
  host.layout("A-101", { paper: "ARCH D" }, (s) => {
    host.text([1, 1], "SHEET", { height: 0.25 });
    s.viewport([2, 2], 10, 8, { center: [50, 30], ratio: 120, frozenLayers: ["BASE|NOTES"] });
  });
  const read = await readDXF(toDXF(host.build()), { geometry: true });
  const xrefs = { BASE: model };
  same("spaceShows", model);
  same("sheetShows", read, "A-101");
  same("spaceShows", read, { xrefs });
  same("sheetShows", read, "A-101", { xrefs });
  same("nearPoint", read, [2.6, 8.1], { sheet: "A-101", within: 0.5, xrefs });
  same("xrefAreas", read, "A-101", "base");
  same("xrefAreas", read, "absent", "BASE");
  const insert = read.model.entities.find((e) => e.kind === "insert");

  function placed(item) {
    return { ...read, model: { ...read.model, entities: [item] } };
  }

  const array = { columns: 3, rows: 2, columnSpacing: 10, rowSpacing: 12 };
  const copies = { ...insert, at: [10, 20], rotation: 90, scale: [-2, 4], array };

  const window = [
    [14, 24],
    [6, 16],
  ];

  same("xrefAreas", placed(copies), [window], "BASE");
  same("xrefAreas", placed(copies), Array(1025).fill(window), "BASE");

  const outline = [
    [0, 40],
    [30, 40],
    [30, 60],
    [0, 60],
  ];

  for (const inverted of [false, true]) {
    const clipped = { ...insert, clip: { outline, inverted } };
    delete clipped.handle;
    const file = placed(clipped);
    same("sheetShows", file, "A-101", { xrefs });
    same("spaceShows", file, { xrefs });
    same("xrefAreas", file, "A-101", "BASE");

    for (const work of [3, 6, 8, 12, 16, 25]) same("spaceShows", file, { xrefs, limits: { work } });
  }

  const child = createDrawing({ units: "ft" });
  child.xref("PARENT", "parent.dwg", { attach: true });
  child.insert("PARENT", [0, 0]);
  const branch = await readDXF(toDXF(child.build()), { geometry: true });
  same("spaceShows", read, { xrefs: { BASE: { read: branch, xrefs: { PARENT: model } } } });
  const drawing2 = createDrawing({ units: "in" });
  drawing2.block("B", {}, () => {
    drawing2.circle([1, 1], 0.4, { color: "ByBlock" });
    drawing2.attribute("ID", [1, 2], { height: 0.2 });
  });
  drawing2.layer("NEW", { color: 5 }, () => {
    drawing2.insert("B", [0, 0], { attributes: { ID: "R32" } });
    drawing2.line([-1, 0], [1, 0], { color: [10, 20, 30] });
  });
  const tagged = await readDXF(toDXF(drawing2.build()), { geometry: true });
  same("spaceShows", tagged);
  const background = read.layouts.find((l) => l.name === "A-101");

  for (const edge of [
    { kind: "circle", center: [2.5, 8], radius: 1 },
    {
      kind: "polyline",
      points: [
        [2, 8],
        [3, 8],
      ],
      bulges: [1, 1],
      closed: true,
    },
  ]) {
    const cut = {
      ...background,
      entities: [...background.entities, { ...edge, layer: "0", handle: "000ABC" }],
      viewports: background.viewports.map((v) => ({ ...v, clipBy: "abc" })),
    };

    const clipped = { ...read, layouts: [cut] };
    same("sheetShows", clipped, "A-101", { xrefs });
    same("xrefAreas", clipped, "A-101", "BASE");
  }

  const dense = {
    ...model,
    model: {
      ...model.model,
      entities: Array.from({ length: 300 }, (_, i) => ({
        kind: "line",
        layer: "0",
        from: [i, i],
        to: [i, i + 1],
      })),
    },
  };

  same("spaceShows", dense);

  const object = {
    kind: "workbook",
    classId: "00020820-0000-0000-C000-000000000046",
    linked: false,
  };

  const frame = {
    kind: "ole-frame",
    layer: "0",
    corners: [
      [0, 2],
      [5, 0],
    ],
    object,
  };

  const framed = { ...model, model: { ...model.model, entities: [frame] } };
  const shown = same("spaceShows", framed);
  assert.equal(shown.entities[0].object, object);
  const roundtrip = questionsAPI(call);
  assert.equal(roundtrip.nearPoint(framed, [1, 1]).entities[0].object, object);
  const fallback = questionsAPI(() => assert.fail("Accessor reached Blood"));
  let accesses = 0;

  const actual = fallback.spaceShows(model, {
    get layout() {
      accesses++;

      return undefined;
    },
  });

  assert.deepStrictEqual(actual, spaceShows(model));
  assert.equal(accesses, 1);
  const maps = { xrefs: new Map([["BASE", model]]) };
  assert.deepStrictEqual(fallback.spaceShows(read, maps), spaceShows(read, maps));
  const high = { limits: { work: 5000000 } };
  assert.deepStrictEqual(fallback.spaceShows(model, high), spaceShows(model, high));
}
