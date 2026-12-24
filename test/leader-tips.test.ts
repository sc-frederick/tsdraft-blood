import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createDrawing,
  editDrawing,
  editPreview,
  inspectReadText,
  inspectText,
  readDXF,
  toDXF,
  type Drawing,
  type InspectOptions,
  type Point,
} from "../src/index.ts";
import { inspectWithin } from "../src/inspect.ts";

const scale = { units: "in", ratio: 12 } as const;
const style = { name: "NOTES", textHeight: 1.25, arrowSize: 1, landing: 2, gap: 0.5 };
const paperStyle = { name: "SHEET", textHeight: 0.1, arrowSize: 0.1, landing: 0.2, gap: 0.05 };

function check(drawing: Drawing, options: InspectOptions = { scale }) {
  return inspectText(drawing, { checkLeaderTips: true, ...options }).filter(
    (w) => w.rule === "leader-tip-off-target",
  );
}

function electrical() {
  const d = createDrawing({ units: "in" });
  const bulge = Math.tan(Math.PI / 8);
  d.hatch(
    [
      {
        points: [
          [0, 0],
          [-2, 2],
          [-4, 0],
          [-2, -2],
        ],
        bulges: [bulge, bulge, bulge, bulge],
      },
    ],
    { id: "disconnect" },
  );
  d.rect([1, -3], 6, 6, { id: "Switch" });

  return d;
}

test("at 1:12 a disconnect arrow can hit the hatched circle and still miss the switch by an inch", () => {
  const point = (target?: string) => {
    const d = electrical();
    d.leaderStyle(style);
    d.leader("DISCONNECT", {
      style: "NOTES",
      at: [-12, 10],
      to: [0, 0],
      id: "arrow",
      ...(target && { target }),
    });

    return d.build();
  };

  const nearest = point();
  const named = point("SWITCH");
  assert.deepEqual(check(nearest), []);
  assert.deepEqual(check(point("disconnect")), []);
  const [miss, ...rest] = check(named);
  assert.equal(rest.length, 0);
  assert.equal(miss?.id, "arrow");
  assert.deepEqual(miss?.bounds, { min: [0, 0], max: [0, 0] });
  assert.match(miss!.message, /SWITCH.*0\.05 in.*1:12/);
  assert.deepEqual(check(named, { scale: { ...scale, ratio: 20 } }), []);
  assert.deepEqual(check(named, { scale, leaderTipTolerance: 1 / 12 }), []);
  assert.equal(check(named, { scale, leaderTipTolerance: 0.08 }).length, 1);
  assert.deepEqual(check(named, {}), []);
  assert.ok(!inspectText(named, { scale }).some((w) => w.rule === "leader-tip-off-target"));
  assert.equal(toDXF(named), toDXF(nearest));
  assert.throws(() => check(named, { scale, leaderTipTolerance: -1 }), RangeError);
  assert.throws(() => check(named, { scale, leaderTipTolerance: Infinity }), RangeError);
  assert.throws(
    () =>
      electrical()
        .leaderStyle(style)
        .leader("BAD", { style: "NOTES", at: [2, 2], to: [0, 0], target: "" }),
    /target/,
  );
});

test("a handle names the same switch in a file under the drawing and in a preview of additions", async () => {
  const read = await readDXF(toDXF(electrical().build()), { geometry: true });
  const target = read.model.entities!.find((e) => e.kind === "polyline")!.handle!;
  const d = createDrawing({ units: "in" });
  d.leaderStyle(style);
  d.leader("DISCONNECT", { style: "NOTES", at: [-12, 10], to: [0, 0], target });
  d.leader("BOX", { style: "NOTES", at: [12, 10], to: [1, 0], target });
  d.leader("CIRCLE", { style: "NOTES", at: [-12, -10], to: [-2, 0] });
  const over = check(d.build(), { scale, over: { read } });
  assert.deepEqual(
    over.map((w) => w.entity),
    [0],
  );

  const edit = editDrawing({ file: "panel.dxf", sha256: read.sha256, name: "rev" }, (e) => {
    e.model((m) => {
      m.leaderStyle(style);
      m.leader("DISCONNECT", { style: "NOTES", at: [-12, 10], to: [0, 0], target });
      m.leader("BOX", { style: "NOTES", at: [12, 10], to: [1, 0], target });
      m.leader("CIRCLE", { style: "NOTES", at: [-12, -10], to: [-2, 0] });
    });
  }).build(read);

  const shown = editPreview(read, edit);
  const added = shown.edited.model.entities!.filter((e) => e.kind === "multileader");

  const tips = (handles: ReadonlySet<string>) =>
    inspectReadText(shown.edited, { handles, scale, checkLeaderTips: true }).filter(
      (w) => w.rule === "leader-tip-off-target",
    );

  assert.deepEqual(
    tips(shown.added).map((w) => w.handle),
    [added[0]!.handle],
  );
  assert.deepEqual(tips(new Set([added[1]!.handle!])), []);
  assert.ok(tips(shown.added)[0]!.message.includes(target));
});

test("each arrow must reach a stroke or filled area, never another shaft or note of its own leader", () => {
  const d = createDrawing({ units: "in" });
  d.leaderStyle(style);
  d.circle([0, 0], 4);
  d.line([10, 0], [20, 10]);
  d.layer("OFF", { off: true }, () => d.line([-2, 0], [2, 0]));
  d.layer("FROZEN", { frozen: true }, () => d.circle([10, 12], 2));
  d.layer("GUIDE", { plot: false }, () => d.line([7, 10], [14, 10]));
  d.leader("FEATURES", {
    style: "NOTES",
    at: [24, 32],
    to: [
      [0, 0],
      [4, 0],
      [10, 10],
      [15, 5],
      [0, 4.6],
      [0, 4.61],
    ],
  });
  const drawing = d.build();

  const expected = [
    [0, 0],
    [10, 10],
    [0, 4.61],
  ];

  assert.deepEqual(
    check(drawing).map((w) => w.bounds!.min),
    expected,
  );
  assert.deepEqual(
    check(drawing, { scale, drawNoPlot: true }).map((w) => w.bounds!.min),
    expected,
  );
});

test("a paper arrow can reach a nested symbol through a twisted viewport unless frozen there", () => {
  const plan = (frozenLayers: string[]) => {
    const d = createDrawing({ units: "in" });
    d.leaderStyle(paperStyle);
    d.layer("VALVE");
    d.block("INNER", {}, () => d.layer("VALVE", () => d.line([0, -3], [0, 3])));
    d.block("SYMBOL", {}, () => d.insert("INNER", [6, 0]));
    d.insert("SYMBOL", [0, 0], { id: "valve", scale: [2, 1] });
    d.layout("E-1", { paper: "ARCH D" }, (s) => {
      s.viewport([1, 1], 4, 4, { center: [0, 0], ratio: 12, twist: 90, frozenLayers });
      d.leader("VALVE", { style: "SHEET", at: [8, 7], to: [3, 4], target: "valve" });
    });

    return d.build();
  };

  assert.deepEqual(check(plan([]), {}), []);
  const [miss] = check(plan(["VALVE"]), {});
  assert.equal(miss?.layout, "E-1");
  assert.deepEqual(miss?.bounds?.min, [3, 4]);
});

test("only the visible portion of a line or arc can catch an arrow through a viewport", () => {
  const plan = (x: number) => {
    const d = createDrawing({ units: "in" });
    d.leaderStyle(paperStyle);
    d.line([x, -13], [x, -11]);
    d.circle([x + 1, 12], 1);
    d.layout("E-2", { paper: "ARCH D" }, (s) => {
      s.viewport([1, 1], 4, 4, { center: [0, 0], ratio: 12 });
      d.leader("EQUIPMENT", {
        style: "SHEET",
        at: [8, 7],
        to: [
          [4.99, 2],
          [4.99, 4],
        ],
      });
    });

    return d.build();
  };

  assert.equal(check(plan(24.1), {}).length, 2);
  assert.deepEqual(check(plan(23.9), {}), []);
});

test("a model arrow needs a target at every plotted scale, but only in views showing its tip", () => {
  const d = createDrawing({ units: "ft" });
  d.leaderStyle(style);
  d.line([0, -2], [0, 2]);
  d.layer("NOTE", {}, () =>
    d.leader("SWITCH", { style: "NOTES", at: [6, 3], to: [0.1, 0], id: "in-view" }),
  );
  d.leader("REMOTE", { style: "NOTES", at: [400, 300], to: [398, 297] });
  d.layout("E-3", { paper: "ARCH D" }, (s) => {
    s.viewport([1, 1], 4, 4, { center: [0, 0], ratio: 48 });
    s.viewport([6, 1], 4, 4, { center: [0, 0], ratio: 12, frozenLayers: ["NOTE"] });
    s.viewport([11, 1], 4, 4, { center: [0, 0], ratio: 12 });
    s.viewport([16, 1], 4, 4, { center: [0, 0], ratio: 12 });
  });
  const found = check(d.build(), {});
  assert.deepEqual(
    found.map((w) => w.id),
    ["in-view"],
  );
  assert.match(found[0]!.message, /viewport #2 .*E-3.*1:12/);
});

for (const [units, per, paperUnits, plotScale] of [
  ["in", 1, 0, 1],
  ["in", 2, 0, 0.5],
  ["in", 1, 1, 25.4],
  ["mm", 25.4, 0, 1 / 25.4],
] as const) {
  test(`edited leader tips (${units}) use the printed tolerance at plot scale ${plotScale}`, async () => {
    const d = createDrawing({ units });
    d.line([0, -per], [0, per]);
    d.layout("Plan", { paper: units === "in" ? "ANSI B" : "A3" }, (s) => {
      s.viewport([12 * per, 2 * per], 4 * per, 4 * per, { center: [0, 0], ratio: 1 });
      d.line([2 * per, 3 * per], [2 * per, 5 * per]);
    });
    const read = await readDXF(toDXF(d.build()), { geometry: true });

    const layout = {
      ...read.layouts[0]!,
      media: "CUSTOM",
      paperSize: [431.8, 279.4] as const,
      plotRotation: 0,
      paperUnits,
      plotScale,
    };

    const file = { ...read, layouts: [layout] };

    const edit = editDrawing({ file: "plan.dxf", sha256: read.sha256, name: "notes" }, (e) => {
      e.layout("Plan", (page) => {
        page.leaderStyle(paperStyle);

        // One target on the layout, the other in the viewport. Each has a near hit and a miss.
        for (const x of [2, 14]) {
          for (const gap of [-0.04, 0.06]) {
            page.leader("NOTE", {
              style: "SHEET",
              at: [(x + Math.sign(gap)) * per, 7 * per],
              to: [(x + gap) * per, 4 * per],
            });
          }
        }
      });
    }).build(file);

    const preview = editPreview(file, edit);

    const warnings = inspectReadText(preview.edited, {
      handles: preview.added,
      checkLeaderTips: true,
    });

    assert.deepEqual(
      warnings.filter((w) => w.rule === "leader-tip-off-target").map((w) => w.bounds!.min[0]),
      [2.06, 14.06].map((x) => Number((x * per).toFixed(6))),
    );
  });
}

test("a stretched circle has an elliptical rim and a hollow center", () => {
  const d = createDrawing({ units: "in" });
  d.leaderStyle(style);
  d.block("SYMBOL", {}, () => d.circle([0, 0], 4));
  d.insert("SYMBOL", [10, 10], { scale: [2, 1] });
  d.leader("SYMBOL", {
    style: "NOTES",
    at: [32, 36],
    to: [
      [10, 10],
      [18, 10],
      [10, 14],
    ],
  });
  assert.deepEqual(
    check(d.build()).map((w) => w.bounds!.min),
    [[10, 10]],
  );
});

test("an arrowhead is needed and a whole layout counts at 1:1 without a viewport", () => {
  const d = createDrawing({ units: "in" });
  d.leaderStyle(paperStyle);
  d.leaderStyle({ ...paperStyle, name: "PLAIN", arrowhead: "none" });
  d.layout("Legend", { paper: "ARCH D" }, () => {
    d.leader("NO HEAD", { style: "PLAIN", at: [4, 5], to: [2, 4] });
    d.leader("NO SIZE", { style: "SHEET", at: [4, 7], to: [2, 6], arrowSize: 0 });
    d.leader("TEXT", { style: "SHEET", at: [4, 9], to: [2, 8] });
    d.text([2, 8], "X", { height: 0.1 });
    d.leader("DETAIL", { style: "SHEET", at: [4, 11], to: [2, 10], id: "empty" });
  });
  assert.deepEqual(
    check(d.build(), {}).map((w) => w.id),
    ["empty"],
  );
});

test("one drawing unit and one printed inch differ in a metric plot", () => {
  const d = createDrawing({ units: "mm" });
  d.leaderStyle(style);
  d.line([-60, 0], [60, 0]);
  d.leader("BEAM", {
    style: "NOTES",
    at: [0, 66],
    to: [
      [-18, 12.7],
      [18, 12.701],
    ],
  });
  const misses = check(d.build(), { scale: { units: "mm", ratio: 10 } });
  assert.deepEqual(
    misses.map((w) => w.bounds!.min),
    [[18, 12.701]],
  );
});

test("many separated tips fit the budget without a search of every line for each arrow", () => {
  const d = createDrawing({ units: "in" });
  d.leaderStyle(style);

  for (let i = 0; i < 1000; i++) {
    const x = 100 * (i % 40);
    const y = 100 * Math.floor(i / 40);
    d.line([x, y], [x + 10, y]);
    d.leader("NOTE", { style: "NOTES", at: [x + 10, y + 20], to: [x, y] });
  }

  const found = inspectWithin(d.build(), { scale, checkLeaderTips: true }, 500000);
  assert.equal(found.length, 0, JSON.stringify(found.slice(0, 2)));
});

test("an exhausted search never diagnoses missing geometry", () => {
  const d = createDrawing({ units: "in" });
  d.leaderStyle(style);
  d.leader("ITEM", { style: "NOTES", at: [10, 10], to: [0, 0] });
  const points: Point[] = Array.from({ length: 3000 }, (_, i) => [i, i % 3]);
  d.polyline(points, false);
  const result = inspectWithin(d.build(), { scale, checkLeaderTips: true }, 800);
  assert.deepEqual(
    result.map((w) => w.rule),
    ["text-check-capped"],
  );
});
