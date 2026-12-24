import assert from "node:assert/strict";
import { drawingTables } from "../src/index.ts";
import permit from "../examples/plan-set/set.ts";
import { auxiliaryAPI } from "./auxiliary-api.mjs";

const decoder = new TextDecoder();

function tablesFixture() {
  const hidden = { name: "SCHED", textHeight: 1 };
  const style = { name: "Sched", textHeight: 0.25, textStyle: "LABEL" };

  const table = {
    kind: "table",
    style: "sched",
    layer: "0",
    at: [0, 1],
    columns: [3, 4],
    rows: [
      ["Test", { block: "FAN", blockScale: 1.4 }],
      [{ block: "Fan" }, { block: "Missing" }],
    ],
  };

  const line = { kind: "line", layer: "0", from: [0, 0], to: [1, 1] };

  return {
    units: "in",
    tableStyles: [hidden, style],
    textStyles: [{ name: "Label", font: "Arial" }],
    blocks: [
      { name: "fan", entities: [line] },
      { name: "Fan", entities: [] },
    ],
    entities: [line, table, { ...table, style: "none" }],
    layouts: [
      { name: "Empty", entities: [] },
      { name: "L-01", entities: [line, line, { ...table, id: "S1" }] },
    ],
  };
}

function compareTables(api, drawing) {
  const bounds = [-2, -1, 2, 1];

  const expected = [],
    actual = [];

  const boxes =
    (log) =>
    (...args) => {
      log.push(args);

      return log.length % 3 ? bounds : undefined;
    };

  const standard = drawingTables(drawing, boxes(expected));
  const result = api.drawingTables(drawing, boxes(actual));
  assert.deepEqual(result, standard);
  assert.deepEqual(actual, expected);
  assert.ok(actual.length >= 4);

  for (const [entities] of actual)
    assert.deepEqual(entities, [{ kind: "insert", layer: "0", block: "fan", at: [0, 0] }]);
  assert.equal(result.length, 2);

  for (const [i, item] of result.entries()) {
    assert.equal(item.name, "*T" + (i + 1));
    assert.equal(item.table, standard[i].table);
    assert.equal(item.style, drawing.tableStyles[1]);
    assert.equal(item.picture.columns, item.table.columns);

    for (const b of item.picture.blocks) if (b.box) assert.equal(b.box, bounds);
  }

  assert.deepEqual(result[1].place, { index: 2, id: "S1", layout: "L-01" });
}

function liveTables(draw) {
  const drawing = tablesFixture();
  const layout = drawing.layouts[1];
  const second = layout.entities[2];
  drawing.tableStyles.push({ name: "After", textHeight: 0.7 });
  let calls = 0;

  const result = draw(drawing, () => {
    if (++calls === 1) {
      layout.name = "Revised";
      layout.entities.shift();
      second.id = "S2";
      second.style = "AFTER";
      second.rows = [["New", "Cells"]];
      drawing.entities[2].style = "Sched";
    }

    return [-1, -1, 1, 1];
  });

  assert.equal(result.length, 3);
  assert.equal(result[2].table, second);
  assert.equal(result[2].style, drawing.tableStyles[2]);
  assert.deepEqual(result[2].place, { index: 1, id: "S2", layout: "Revised" });

  return { result, calls };
}

function checkTables(call, api, hits) {
  assert.deepEqual(liveTables(api.drawingTables), liveTables(drawingTables));
  const drawing = tablesFixture();
  const original = structuredClone(drawing);
  compareTables(api, drawing);
  assert.ok(hits.picture > 0);

  for (const doc of [
    drawing,
    permit,
    { ...drawing, tableStyles: [] },
    { ...drawing, entities: [], layouts: [] },
  ])
    assert.deepEqual(api.drawingTables(doc), drawingTables(doc));
  assert.deepEqual(drawing, original);
  const invalid = { ...drawing, entities: [{ ...drawing.entities[1], columns: [] }], layouts: [] };
  const empty = api.drawingTables(invalid, assert.fail)[0].picture;
  assert.equal(empty, drawingTables(invalid)[0].picture);
  const issue = new Error("boxing failed");
  let calls = 0;
  assert.throws(
    () =>
      api.drawingTables(drawing, () => {
        calls++;
        throw issue;
      }),
    (e) => e === issue,
  );
  assert.equal(calls, 1);

  // Decline before selecting the tables, before a cell is measured,
  // or only after the user's box callback has already run.
  for (const decline of ["selection", "prepare", "picture"]) {
    let declined = 0;

    const partial = auxiliaryAPI((symbol, input, ...rest) => {
      const op =
        symbol === "tsdraft_auxiliary" ? "selection" : JSON.parse(decoder.decode(input)).op;

      if (op === decline) {
        declined++;

        return;
      }

      return call(symbol, input, ...rest);
    });

    compareTables(partial, drawing);
    assert.deepEqual(liveTables(partial.drawingTables), liveTables(drawingTables));
    assert.ok(declined);
  }

  let reads = 0;

  const accessor = {
    ...drawing,
    get entities() {
      reads++;

      return drawing.entities;
    },
  };

  const result = api.drawingTables(accessor, () => undefined);
  assert.equal(reads, 1);
  assert.deepEqual(
    result,
    drawingTables(drawing, () => undefined),
  );
  assert.deepEqual(
    api.drawingTables({
      get entities() {
        throw issue;
      },
    }),
    [],
  );
  const many = { ...drawing, layouts: [], entities: Array(32).fill(invalid.entities[0]) };
  assert.deepEqual(api.drawingTables(many), drawingTables(many));
}

export function checkDrawingTables(call) {
  const hits = { 1: 0, picture: 0 };

  const api = auxiliaryAPI((symbol, input, ...args) => {
    const output = call(symbol, input, ...args);

    if (symbol === "tsdraft_auxiliary") {
      if (output?.length > 4) hits[input[0]]++;
    } else if (
      symbol === "tsdraft_table" &&
      JSON.parse(decoder.decode(input)).op === "picture" &&
      output?.length > 4
    )
      hits.picture++;

    return output;
  });

  checkTables(call, api, hits);

  for (const n of Object.values(hits)) assert.ok(n > 0);

  return hits;
}
