import assert from "node:assert/strict";
import { fromJSON, DrawingError, toJSON } from "../src/index.ts";
import permit from "../examples/plan-set/set.ts";
import site from "../examples/site-plan.ts";
import { cases, full, r12, replaced } from "../test/shape-sweep.ts";

function outcome(read, input) {
  try {
    return { drawing: read(input) };
  } catch (error) {
    assert.ok(error instanceof DrawingError, String(error));

    return { message: error.message, diagnostics: error.diagnostics };
  }
}

export function checkModel(engine) {
  assert.notEqual(engine.fromJSON, fromJSON);

  function compare(json, name = json.slice(0, 120)) {
    assert.deepStrictEqual(outcome(engine.fromJSON, json), outcome(fromJSON, json), name);
  }

  for (const [name, drawing] of Object.entries({ permit, site, full, r12 })) {
    const text = toJSON(drawing);
    assert.deepStrictEqual(engine.fromJSON(text), fromJSON(text), name);
  }

  const drawing = {
    format: 0,
    dxf: "R2018",
    units: "ft",
    layers: [{ name: "0", color: 7 }],
    entities: [],
  };

  assert.equal(engine.fromJSON(drawing), drawing);

  const getter = {
    ...drawing,
    get extra() {
      throw new Error("unexpected getter");
    },
  };

  assert.deepStrictEqual(outcome(engine.fromJSON, getter), outcome(fromJSON, getter));

  for (const text of [
    "",
    "[",
    '{"format":0,}',
    "null",
    "42",
    "[]",
    "{}",
    "false",
    '"drawing"',
    '{"format":0,"2":0,"name":0,"1":0,"2":true,"__proto__":0,"constructor":true}',
    '{"format":1,"format":0,"entities":[null],"entities":[],"dxf":"R2018","units":"in","layers":[]}',
    '{"format":0,"dxf":"R12","units":"in","layers":[],"entities":[{"kind":0,"kind":"point","layer":"0","at":[1e400,0]}]}',
    '{"format":0,"\\ud800":true}',
    '{"format":0,"\ud800":true}',
    '{"format":0,"x":' + "[".repeat(200) + "0" + "]".repeat(200) + "}",
    ...[
      "-0",
      "-0.00e3",
      "1.2e-6",
      "1e-7",
      "1e21",
      "1e18",
      "1e400",
      "true",
      "{}",
      "[]",
      "null",
      '"0"',
    ].map((value) => '{"format":' + value + "}"),
  ])
    compare(text);

  for (const changes of [
    { dxf: "R13", Layers: [], layer: [], ltypes: [], linteypeScale: 1 },
    { entities: [null, {}, { kind: [] }, { kind: "constructor" }, { kind: 'λ\\"🚲' }] },
    {
      entities: [
        {
          kind: "line",
          layer: 0,
          from: [0, false],
          too: [],
          ltype: 5,
          weight: 0,
          color: [null, "1", 5],
        },
      ],
    },
    {
      entities: [
        { kind: "spline", fitPoints: null, controlPoints: [] },
        { kind: "spline", knots: [false] },
      ],
    },
    {
      blocks: [
        {
          attributes: [{}],
          entities: [
            { kind: "leader", shafts: [null, [[0]]], attributes: { 'x"y': 1, 2: 0, 1: true } },
          ],
        },
      ],
    },
    {
      layouts: [
        {
          viewports: [{}],
          links: [{ at: [1], view: [1, 2, null, 4] }],
          entities: [{ kind: "paragraph", columns: { heights: [null, 1], gutter: false } }],
        },
      ],
    },
    { xrefs: [{ attributes: 0, base: 0, entities: 0, attach: null, path: false, nam: 1 }] },
    { linetypes: [{ marks: [{ ["shape"]: 1 }, { text: null, ["shape"]: 1 }, { glyph: true }] }] },
    { entities: [{ kind: "circle", layer: "0", center: [0, 0], radius: -2 }] },
    { ["X".repeat(18000)]: true },
    { entities: Array.from({ length: 50 }, () => ({})) },
  ])
    compare(JSON.stringify({ ...drawing, ...changes }));

  // Use the upstream sweep's smallest self-contained drawing for each path.
  // Set TSDRAFT_MODEL_SWEEP=all to run every JSON-serializable replacement.
  for (const { smallest, value, whole, count } of cases()) {
    if (process.env.TSDRAFT_MODEL_SWEEP !== "all" && !whole) continue;
    let text;

    try {
      text = JSON.stringify(replaced(smallest.drawing, smallest.path, value));
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      // Cycles and BigInts have no JSON spelling.
      continue;
    }

    if (text !== undefined) compare(text, `shape sweep ${count} at ${smallest.path.join(".")}`);
  }
}
