import assert from "node:assert/strict";
import permit from "../examples/plan-set/set.ts";
import * as reference from "../src/tables.ts";
import { tableAPI } from "./table-api.mjs";

const style = {
  name: "Schedules",
  textHeight: 0.2,
  textStyle: "Labels",
  title: { textHeight: 0.3, fill: 7, align: "left", lineweight: 0.35 },
  header: { color: 2, lineweight: 0.25 },
  data: { valign: "bottom" },
};

const font = { name: "Labels", font: "Arial", widthFactor: 0.9, obliqueAngle: 12 };

const table = {
  kind: "table",
  style: style.name,
  layer: "NOTES",
  at: [-6, 12],
  rotation: 30,
  columns: [2.1, 3, 1.5],
  title: "Panel schedule",
  titleHeight: 0.9,
  header: [{ text: "Load", columnSpan: 2 }, null, "kW"],
  rows: [
    [
      { text: "Zone\\PA", rowSpan: 2, align: "right", color: 6 },
      "Cooling and ventilation",
      { block: "Fan", blockScale: 1.1 },
    ],
    [
      null,
      { text: "Lighting", textHeight: 0.4, fill: 3 },
      { block: "Fan", align: "right", valign: "top" },
    ],
    ["", "Total", "12"],
  ],
  rowHeights: [0.4, null, 1.1],
};

const bounds = Object.freeze([-2, -1, 2, 1]);

const blocks = [
  { name: "Fan", entities: [{ kind: "line", layer: "FANS", from: [-2, -1], to: [2, 1] }] },
];

const styleOf = (name) => (name === font.name ? font : undefined);
const boxOf = (name) => (name === "Fan" ? bounds : undefined);

function callbacks(log) {
  let n = 0;

  return {
    textHeight(text) {
      log.push(["text", text]);

      return text.row === 2 && text.column === 0 ? 8 : 0.35;
    },
    blockBox(name) {
      log.push(["block", name]);
      n++;

      if (n === 1) return [-1, 0, 1, 2];

      return n === 2 ? bounds : undefined;
    },
  };
}

function reusedBox() {
  const box = [0, 0, 2, 1];

  return () => {
    box[2] += 1;
    box[3] *= 2;

    return box;
  };
}

function reusedStyle() {
  const result = { ...font };

  return () => {
    result.widthFactor += 0.25;

    return result;
  };
}

export function checkTableAPI(call) {
  const decoder = new TextDecoder();
  const hits = new Map();
  let retries = 0;
  const count = (op) => hits.get(op) ?? 0;

  const api = tableAPI((name, bytes, capacity, optional) => {
    assert.equal(name, "tsdraft_table");
    const { op } = JSON.parse(decoder.decode(bytes));
    const out = call(name, bytes, capacity, optional);

    if (out?.length === 4) retries++;
    else if (out?.length) hits.set(op, count(op) + 1);

    return out;
  });

  function check(op, method, ...args) {
    const before = count(op);
    const expected = reference[method](...args);
    const actual = api[method](...args);
    assert.deepEqual(actual, expected, method);
    assert.equal(count(op), before + 1, method + " must finish in Blood");

    return actual;
  }

  for (const kind of ["header", "title", "data"]) check("style", "cellStyleOf", style, kind);
  check("margins", "tableMargins", style);
  check("margins", "tableMargins", { ...style, horizontalMargin: 0, verticalMargin: 0.1 });
  check("styleHandle", "validTableStyleHandle", "FÄN 青");
  check("dictionary", "tableStyleDictionaryHandle");

  for (const place of [{ index: 4 }, { id: "Fan-B", index: 0 }, { index: 1, layout: "A-101" }]) {
    check("partHandle", "tablePictureHandle", place, "part-C");
  }

  const rows = check("rows", "tableRows", table);
  assert.equal(rows[1].cells, table.header);
  assert.equal(rows[2].cells, table.rows[0]);
  assert.ok(Object.hasOwn(rows[3], "height"));
  const grid = check("grid", "gridCells", table);
  assert.equal(grid[1].content, table.header[0]);
  assert.equal(grid[3].content, table.rows[0][0]);
  const size = check("measure", "measureTable", table, style, [font], blocks);
  assert.equal(size.columns, table.columns);

  const expectedCalls = [],
    actualCalls = [];

  const expected = reference.tablePicture(table, style, callbacks(expectedCalls));
  const picture = api.tablePicture(table, style, callbacks(actualCalls));
  assert.deepEqual(picture, expected);
  assert.equal(picture.columns, table.columns);
  assert.equal(picture.blocks[0].box, bounds);
  assert.ok(!Object.hasOwn(picture.blocks[1], "box"));
  assert.deepEqual(actualCalls, expectedCalls);
  assert.equal(count("prepare"), 1);
  assert.equal(count("picture"), 1);
  const reused = () => ({ textHeight: () => 0.5, blockBox: reusedBox() });
  const shared = api.tablePicture(table, style, reused());
  assert.deepEqual(shared, reference.tablePicture(table, style, reused()));
  assert.equal(shared.blocks[0].box, shared.blocks[1].box);
  assert.equal(count("picture"), 2);
  assert.deepEqual(
    api.tableBox(table, picture, reusedStyle(), reusedBox()),
    reference.tableBox(table, picture, reusedStyle(), reusedBox()),
  );
  assert.equal(count("box"), 1);

  const changed = {
    textHeight(data) {
      data.height += 1;

      return 0;
    },
    blockBox: boxOf,
  };

  assert.deepEqual(
    api.tablePicture(table, style, changed),
    reference.tablePicture(table, style, changed),
  );
  const measures = api.tableMeasures(styleOf, boxOf);
  assert.equal(measures.blockBox, boxOf);
  const standard = reference.tableMeasures(styleOf, boxOf);

  for (const text of picture.texts) {
    assert.equal(measures.textHeight(text), standard.textHeight(text));
    check("paragraph", "tableParagraph", table, text);
  }

  assert.equal(count("height"), picture.texts.length);

  for (const rotation of [0, 90, 180, -35.125, 359.9999999, undefined]) {
    const placed = { ...table, rotation };
    check("matrix", "tableMatrix", placed);
    check("inserts", "tableInserts", placed, picture);
    check("box", "tableBox", placed, picture, styleOf);
    check("box", "tableBox", placed, picture, styleOf, () => [-12, 0, 1, 8]);
  }

  check("box", "tableBox", table, { rows: [], columns: [], texts: [], blocks: [] }, styleOf);

  // The system tangent for this slant can change the last bit of both ink edges.
  const tilted = {
    row: 0,
    column: 0,
    at: [0, 0],
    value: "Test",
    height: 1,
    width: 1,
    align: "left",
    valign: "middle",
    textStyle: "F",
  };

  check(
    "box",
    "tableBox",
    { layer: "0", at: [0, 0] },
    { rows: [], columns: [], texts: [tilted], blocks: [] },
    () => ({ name: "F", font: "txt.shx", obliqueAngle: 47.5 }),
  );
  check(
    "picture",
    "tablePicture",
    { ...table, rows: [["plain", "plain", "plain"]], rowHeights: undefined },
    style,
    standard,
  );

  // Actual schedules contain many wrapped rows, merged captions, rotated
  // placements, and sufficiently large results to exercise capacity retries.
  const schedules = [permit, ...permit.layouts]
    .flatMap((space) => space.entities)
    .filter((t) => t.kind === "table");

  assert.ok(schedules.length > 0);
  const named = (name) => permit.textStyles?.find((f) => f.name === name);
  const drawingMeasures = reference.tableMeasures(named, () => undefined);

  for (const t of schedules) {
    const s = permit.tableStyles.find((item) => item.name === t.style);
    check("measure", "measureTable", t, s, permit.textStyles, permit.blocks);
    const p = check("picture", "tablePicture", t, s, drawingMeasures);
    check("box", "tableBox", t, p, named);
  }

  assert.ok(retries > 0);

  // Declining after callbacks have run must not repeat user code.
  const decline = tableAPI((name, bytes, capacity, optional) => {
    if (JSON.parse(decoder.decode(bytes)).op === "prepare")
      return call(name, bytes, capacity, optional);
  });

  const replay = [];
  assert.deepEqual(decline.tablePicture(table, style, callbacks(replay)), expected);
  assert.deepEqual(replay, expectedCalls);
  const repeated = decline.tablePicture(table, style, reused());
  assert.deepEqual(repeated, shared);
  assert.equal(repeated.blocks[0].box, repeated.blocks[1].box);
  let called = 0;

  const once = decline.tableMeasures(() => {
    called++;

    return font;
  }, boxOf);

  assert.equal(once.textHeight(picture.texts[0]), standard.textHeight(picture.texts[0]));
  assert.equal(called, 1);
  const bad = { ...table, rows: [[null]], rowHeights: undefined };

  const fail = () => {
    throw new RangeError("bad measurement");
  };

  assert.equal(
    api.tablePicture(bad, style, { textHeight: fail }),
    reference.tablePicture(bad, style, standard),
  );
  assert.throws(() => api.tablePicture(table, style, { textHeight: fail }), /bad measurement/);
  assert.throws(() => api.tableBox(table, picture, fail), /bad measurement/);
  assert.deepEqual(
    api.measureTable({ ...table, at: [NaN, 0] }, style),
    reference.measureTable({ ...table, at: [NaN, 0] }, style),
  );
  assert.throws(
    () =>
      api.tableRows({
        get columns() {
          throw new Error("getter");
        },
      }),
    /getter/,
  );
  const sparse = { ...table, rows: [Array(3)] };
  assert.deepEqual(api.gridCells(sparse), reference.gridCells(sparse));

  for (const name of ["\ud800", "🧭"])
    assert.equal(api.validTableStyleHandle(name), reference.validTableStyleHandle(name));
  assert.throws(() => api.tablePictureHandle({ id: 12 }, "record"), TypeError);
  const unusual = { textHeight: 1, data: { textHeight: "bad" } };
  assert.deepEqual(api.cellStyleOf(unusual, "data"), reference.cellStyleOf(unusual, "data"));
}
