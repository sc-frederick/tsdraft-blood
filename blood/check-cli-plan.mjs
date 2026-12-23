import assert from "node:assert/strict";
import * as core from "../src/index.ts";
import { together, xrefParts } from "../cli/src/xref-areas.ts";
import { pastBlocks, sheetHint } from "../cli/src/xref-hint.ts";
import { layoutFile, pictureTwin, sheetStem } from "../cli/src/sheet-names.ts";
import { cliPlanAPI } from "./cli-plan.mjs";

function decline() {
  assert.fail("Expected a CLI plan from Blood");
}

function windowAt(x, y, width, height) {
  return [
    [x, y],
    [x + width, y + height],
  ];
}

function windows(api) {
  const a = [windowAt(0, 0, 5, 10)];
  const b = [windowAt(1, 2, 2, 2)];
  const c = [windowAt(-5, -10, 2, 22)];

  const reversed = [
    [
      [7, 12],
      [-9, -1],
    ],
  ];

  const signed = [
    [
      [-0, 0],
      [0, -0],
    ],
  ];

  const fractional = [windowAt(-1e50, 0.1, 1.5e50, Number.EPSILON)];
  const partial = [undefined, null, [], a, b, c, [...b, ...c, ...c], reversed, signed, fractional];

  for (const first of partial) {
    for (const second of partial) {
      for (const limit of [0, 1, 2, 4]) {
        const actual = api.together(first, second, limit, decline);
        const expected = together(first, second, limit);

        assert.deepEqual(actual, expected);
        assert.equal(actual === first, expected === first);
        assert.equal(actual === second, expected === second);

        for (const [i, area] of (expected ?? []).entries()) {
          if (first?.includes(area) || second?.includes(area)) assert.equal(actual[i], area);
        }
      }
    }
  }

  const batch = Array.from({ length: core.MOST_WINDOWS + 1 }, (_, i) => windowAt(i, -i, 2, 1));

  assert.deepEqual(
    api.together(null, batch, core.MOST_WINDOWS, decline),
    together(null, batch, core.MOST_WINDOWS),
  );
  const extra = api.together(a, batch, 2000, decline);

  assert.equal(extra.at(-1), batch.at(-1));
  assert.deepEqual(extra, together(a, batch, 2000));
}

function insert(block) {
  return { kind: "insert", block, at: [1, 2] };
}

function placements(api) {
  const read = {
    model: { entities: [insert("floor"), insert("detail"), insert("CLIPPED")] },
    layouts: [
      { name: "Plan", entities: [insert("border")], viewports: [] },
      { name: "Detail", viewports: [] },
    ],
    blocks: [
      { name: "FLOOR", entities: [insert("old")] },
      { name: "Floor", entities: [insert("storey")] },
      { name: "STOREY", entities: [insert("floor"), insert("nested")] },
      { name: "unused", entities: [insert("detail")] },
      { name: "BORDER", entities: [insert("title")] },
    ],
  };

  const inherited = [windowAt(0, 0, 3, 4)];
  const projections = [];

  const tools = {
    layerKey: core.layerKey,
    MOST_WINDOWS: 1,
    xrefAreas(host, layout, name) {
      assert.equal(host, read);
      projections.push([layout, name]);

      if (name !== "detail") return [];

      if (layout === inherited) return core.xrefAreas(host, layout, name);

      return [windowAt(layout === "Plan" ? 0 : -4, 0, 5, 10)];
    },
  };

  for (const incoming of [undefined, inherited, []]) {
    const actual = api.xrefParts(tools, read, incoming, decline, decline);
    const expected = xrefParts(tools, read, incoming);

    for (const name of [
      "Nested",
      "BORDER",
      "detail",
      "title",
      "floor",
      "old",
      "Clipped",
      "Unused",
    ]) {
      projections.length = 0;
      const wanted = expected(name);
      const calls = projections.splice(0);
      const got = actual(name);

      assert.deepEqual(got, wanted);
      assert.deepEqual(projections, calls);
    }
  }

  // Decline a window after the callback has run. A second projection could
  // be expensive or give different data. Only repeat the merge.
  let calls = 0;

  const infinite = [
    [
      [0, 0],
      [1, Infinity],
    ],
  ];

  const fallback = api.xrefParts(
    {
      ...tools,
      xrefAreas: () => {
        calls++;

        return infinite;
      },
    },
    read,
    inherited,
    decline,
    together,
  );

  assert.equal(fallback("detail"), infinite);
  assert.equal(calls, 1);
}

function hints(api) {
  const count = { "past the limit": 1 };

  const blocks = [
    { name: "A", handle: "01", other: count },
    { name: "a", handle: "02", other: count },
    { name: "A", handle: "03", other: count },
    { name: "missing", other: count },
    { name: "ok", handle: "04", other: {} },
    { name: "D", handle: "05", other: count },
  ];

  const model = {
    entities: [
      { kind: "dimension", blockHandle: "02" },
      insert("A"),
      insert("a"),
      insert("missing"),
      insert("ok"),
    ],
  };

  const layouts = [
    { name: "Detail", entities: [insert("D"), { kind: "table", blockHandle: "01" }] },
    { name: "Plan" },
  ];

  for (const read of [
    { model, blocks, layouts },
    { model: { ...model, other: count }, blocks, layouts },
    { model, blocks, layouts, only: {} },
    { model, blocks: [], layouts, only: {} },
  ]) {
    assert.deepEqual(api.pastBlocks(read, decline), pastBlocks(read));

    for (const most of [0, 1, 3, 4, 100])
      assert.deepEqual(api.sheetHint(read, most, decline), sheetHint(read, most));
  }
}

function pictures(api) {
  for (const folder of [undefined, "", "/Drawings/北", "İ/Σ"]) {
    const actual = new Set();
    const expected = new Set();

    for (const name of ["Plan", "plan", "AΣ"]) {
      for (const layout of [
        "Sheet",
        "sheet",
        "SHEET-2",
        "sheet",
        "A.B",
        "A B",
        "😀",
        "__",
        "a/b",
        "a*b",
        "",
        "😀",
        "A&B-02",
        "X".repeat(5000),
      ]) {
        const got =
          folder === undefined
            ? api.layoutFile(name, layout, actual, decline)
            : api.sheetStem(folder, name, layout, actual, decline);

        const wanted =
          folder === undefined
            ? layoutFile(name, layout, expected)
            : sheetStem(folder, name, layout, expected);

        assert.equal(got, wanted);
        assert.deepEqual(actual, expected);
      }
    }
  }

  for (const other of [
    "PLAN.DXF",
    "plan.js",
    "pLan.ctsx",
    "plan.jsx",
    "plan.mjs",
    "plan.mTsX",
    "plan.dwg",
    "plan.ts.bak",
    "plan.DwG2",
    "plan.png",
    "plan",
    "plan.txt",
    ".ts",
  ]) {
    const others = ["plan.dxf", "sheet.ts", other];

    for (const stem of ["Plan", ".ts"]) {
      assert.equal(
        api.pictureTwin("plan.dxf", stem, others, decline),
        pictureTwin("plan.dxf", stem, others),
      );
    }
  }
}

export function checkCliPlan(call) {
  const api = cliPlanAPI(call);

  windows(api);
  placements(api);
  hints(api);
  pictures(api);

  const fallback = cliPlanAPI(() => undefined);
  const taken = new Set(["x.layout-a"]);
  assert.equal(fallback.layoutFile("X", "A", taken, layoutFile), "X.layout-A-2");
  assert.deepEqual([...taken], ["x.layout-a", "x.layout-a-2"]);

  const source = {
    model: {},
    get blocks() {
      return assert.fail("Unexpected getter");
    },
  };

  assert.deepEqual(api.pastBlocks({ model: source, blocks: [] }, decline), []);
  assert.equal(
    api.pastBlocks(source, () => "deferred"),
    "deferred",
  );
}
