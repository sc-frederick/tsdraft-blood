// Exercise the ordinary fluent API as well as each raw ABI operation.
// A reference retry must not count as a completed command.
import assert from "node:assert/strict";
import * as ts from "../src/index.ts";
import { authorAPI } from "./author-api.mjs";
import { checkAuthorAnnotation } from "./check-author-annotation.mjs";
import { checkAuthorDimension } from "./check-author-dimension.mjs";
import { checkAuthorHatch } from "./check-author-hatch.mjs";
import { checkAuthorInsert } from "./check-author-insert.mjs";
import { checkAuthorLeader } from "./check-author-leader.mjs";
import { checkAuthorMedia } from "./check-author-media.mjs";
import { checkAuthorPath } from "./check-author-path.mjs";
import { checkAuthorSettings } from "./check-author-settings.mjs";
import { checkAuthorViewport } from "./check-author-viewport.mjs";
import { checkAuthorSpline } from "./check-author-spline.mjs";
import { checkAuthorTable } from "./check-author-table.mjs";
import { checkAuthorText } from "./check-author-text.mjs";

const corner = [-0, 1];

const line = [
  [0, 0],
  [8, 0],
  [8, 4],
  [0, 4],
];

const points = [
  [-0, 1.25],
  [2, 3],
  [5, 8],
  [9, 2],
];

const operations = [
  ["line", corner, [7.23523623, -2], { id: "first", color: 3 }],
  ["circle", corner, 3],
  ["point", corner, { rotation: -90 }],
  ["point", [-0, -0], { rotation: -720 }],
  ["arc", corner, 5, 329, 380.5],
  ["ellipse", corner, [1.000001, 3], 0.51234567],
  ["ellipse", corner, [0, 3], 1, { startParameter: 90, endParameter: -30 }],
  ["rect", corner, 7, 5],
  ["polyline", line, true, { width: 0.25 }],
  ["donut", corner, 1, { inside: 0.25 }],
  ["cloud", line, { arc: 2.4 }],
  ["hatch", line, { pattern: { name: "brick", scale: 0.75 } }],
  ["image", "logo.png", corner, { pixels: [31, 17], width: 16 }],
  ["underlay", "site.pdf", corner, { pageSize: [36, 24] }],
  ["wipeout", line],
  ["spline", points],
  ["controlSpline", points],
  ["text", corner, "NOTES", { style: "body", rotation: 0.25 }],
  ["paragraph", "A\nB", { at: corner, width: 20, height: 1 }],
  ["table", { style: "index", at: [0, 0], columns: [6], rows: [["ID"]] }],
  ["leader", "Notes", { at: [4, 2], to: [0, 0], style: "callout" }],
];

function draw(api, complete) {
  const d = api.createDrawing();
  assert.ok(d instanceof api.DrawingBuilder);
  d.textStyle({ name: "Body", font: "Arial" });
  d.patterns([{ name: "Brick", lines: [{ angle: 0, base: [0, 0], offset: [0, 1] }] }]);
  d.tableStyle({ name: "Index", textHeight: 1 });
  d.leaderStyle({ name: "Callout", textHeight: 0.1, arrowSize: 0.05, landing: 0.1, gap: 0.05 });

  d.layer("A-DETAIL", { color: 1 }, () => {
    for (const [op, ...args] of operations) {
      const before = complete?.();
      assert.equal(d[op](...args), d);

      if (complete) assert.equal(complete(), before + 1, "Blood declined " + op);
    }
  });

  const earlier = d.build();
  d.dimensionStyle({
    name: "Plan",
    textStyle: "Body",
    textHeight: 1,
    arrowSize: 1,
    extensionOffset: 0.5,
    extensionBeyond: 1,
    textGap: 0.5,
    precision: 2,
    jogAngle: 30,
  });
  const style = { style: "PLAN" };
  const start = complete?.();
  d.linearDimension([-0, 0], [50, 30], [0, 5], { ...style, along: -35 });
  d.alignedDimension([2, 0], [40, 0], -5.123456789, style);
  d.radiusDimension([0, 0], [30, 40], style);
  d.diameterDimension([10, 0], [10, 20], style);
  d.joggedRadiusDimension([0, 0], [30, 40], [20, 20], [24, 30], style);
  d.angularDimension([0, 0], [2, 0], [0, 2], [3, 3], style);
  d.arcLengthDimension([0, 0], 10, 30, 120, [0, 13], style);
  d.ordinateDimension([3, 2], [3, 12], { ...style, axis: "x" });

  if (complete) assert.equal(complete(), start + 8, "Blood declined a dimension");

  d.block("Tag", { base: [1, 0] }, () => d.line([1, 0], [2, 0]));
  const before = complete?.();
  d.insert("Tag", [1, 2]);
  d.insert("tag", [-0, 1], { scale: [1, -2], rotation: -111.25 });
  d.insert("TAG", [2, 1], { scale: -1, rotation: 0 });

  if (complete) assert.equal(complete(), before + 3, "Blood declined an insert");
  assert.throws(() => d.insert("TAG", [0, 1], { scale: [1, 0] }), ts.DrawingError);
  d.layout("Sheet A", { paper: "ARCH D" }, () => d.circle([7, 9], 4));

  return [earlier, d.build()];
}

function command(api, method, args, dxf) {
  const d = new api.DrawingBuilder({ dxf });

  try {
    d[method](...args);

    return d.build().entities;
  } catch (error) {
    assert.ok(error instanceof ts.DrawingError, String(error));

    return [error.name, error.message];
  }
}

function primitiveChecks(api) {
  function compare(method, args, dxf = "R2018") {
    const reference = command(ts, method, args, dxf);
    const actual = command(api, method, args, dxf);
    assert.deepEqual(actual, reference, method + " " + JSON.stringify(args));
  }

  for (const value of [
    Number.NaN,
    Infinity,
    -Infinity,
    -0,
    -Number.MIN_VALUE,
    0,
    0.00000049,
    0.0000005,
    1,
    1.0000004,
    1.00000051,
    12,
    -90,
    360,
    1e99,
    1e100,
    Number.MAX_VALUE,
    null,
    false,
    "1",
    [],
    {},
    undefined,
  ]) {
    compare("line", [[value, 1], corner]);
    compare("point", [corner, { rotation: value }]);
    compare("circle", [corner, value]);
    compare("arc", [corner, 2, value, 61]);
    compare("arc", [corner, 2, 0, value]);
    compare("ellipse", [corner, [1, 0], value]);
    compare("ellipse", [corner, [1, 0], 0.5, { startParameter: value, endParameter: 10 }]);
  }

  for (const [a, b] of [
    [0, 0.0000001],
    [0.0000001, 0],
    [359.9999999, 0],
    [0, 359.9999999],
  ]) {
    compare("arc", [corner, 2, a, b]);
  }

  for (const [method, ...args] of operations.slice(0, 7)) compare(method, args, "R12");

  for (const invalid of [[], [1], Array(2), { 0: 1, 1: 2, length: 2 }, "12", undefined]) {
    compare("line", [invalid, [1, 2]]);
  }
}

function live(api) {
  const d = api.createDrawing();
  let read = 0;
  const p = [0, 7];
  Object.defineProperty(p, "0", {
    get() {
      return ++read;
    },
  });
  d.line(p, [3, 4]);
  assert.equal(read, 1);
  const first = d.build();
  assert.deepEqual(first.entities[0].from, [1, 7]);
  const copied = [0, 2];
  d.point(copied);
  copied[1] = 5;
  assert.deepEqual(d.build().entities[1].at, [0, 2]);
  assert.throws(() => d.circle([2, 0], -1, { id: "free" }), ts.DrawingError);
  d.arc([2, 0], 1, 45, 90, { id: "free" });
  assert.throws(() => d.point([3, 4], { id: "free" }), ts.DrawingError);
  assert.equal(first.entities.length, 1);

  const { entities } = d.build();
  assert.equal(entities.length, 3);
  assert.equal(entities[2].id, "free");
  const old = Object.getOwnPropertyDescriptor(globalThis, "TSDRAFT_RECORD_CALLS");

  try {
    globalThis.TSDRAFT_RECORD_CALLS = true;
    const tagged = api.createDrawing().line([0, 1], [0, 2]).build();
    assert.match(ts.callOf(tagged.entities, 0)?.file ?? "", /check-author-api\.mjs$/);
  } finally {
    if (old) Object.defineProperty(globalThis, "TSDRAFT_RECORD_CALLS", old);
    else delete globalThis.TSDRAFT_RECORD_CALLS;
  }
}

export function checkAuthorAPI(call) {
  checkAuthorDimension(call);
  checkAuthorSettings(call);
  checkAuthorInsert(call);
  checkAuthorViewport(call);
  checkAuthorAnnotation(call);
  checkAuthorPath(call);
  checkAuthorSpline(call);
  checkAuthorHatch(call);
  checkAuthorMedia(call);
  checkAuthorText(call);
  checkAuthorTable(call);
  checkAuthorLeader(call);
  let completed = 0;
  let checked = 0;

  const api = authorAPI((...args) => {
    const bytes = call(...args);

    if (args[0] === "tsdraft_author" && bytes?.length > 4) {
      const op = args[1][0] === 123 && JSON.parse(new TextDecoder().decode(args[1])).op;

      if (op !== "ink" && op !== "stroke") completed++;
    }

    if (args[0] === "tsdraft_dimension" && bytes?.length > 4) checked++;

    return bytes;
  });

  const expected = draw(ts);
  const actual = draw(api, () => completed);
  assert.deepEqual(actual, expected);
  assert.equal(checked, 8, "Blood must check the fit of every dimension");
  assert.equal(ts.toJSON(actual[1]), ts.toJSON(expected[1]));
  primitiveChecks(api);
  live(api);
  console.log(
    "Checked drawing commands, rollback and source locations.",
    completed,
    "Blood results",
  );
}
