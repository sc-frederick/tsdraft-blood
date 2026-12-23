import assert from "node:assert/strict";
import { createDrawing, toSVG, toPDF } from "../src/index.ts";
import sitePlan from "../examples/site-plan.ts";
import permitSet, { xrefs } from "../examples/plan-set/set.ts";
import { toSVG as render } from "./render.mjs";
import { modelViews } from "./views.mjs";

export function checkRender(engine) {
  assert.notEqual(engine.toSVG, toSVG);

  function check(label, drawing, options) {
    assert.equal(engine.toSVG(drawing, options), toSVG(drawing, options), label);
  }

  const d = createDrawing({ units: "in" });
  const origin = [37000000.000001, -24000000.000003];
  d.block("ROUND", {}, () => {
    d.circle([0, 0], 3);
    d.arc([1, 2], 4, 285, 213);
    d.line([-1, -2], [1, 2]);
    d.polyline(
      [
        [0, 0],
        [1, 1],
        [1, 2],
      ],
      true,
    );
  });
  d.insert("ROUND", origin, { rotation: 33, scale: [-2, 3] });
  d.arc(origin, 0.01, 0, 359.99999);
  d.line([0.0078125, -0.0078125], [-0.0000004, 0.0000005], { transparency: 50 });
  d.arc([0, 0], 5, 350, 10);
  d.circle([5, 5], 0.25);
  d.polyline([
    [0, 0],
    [2, 1],
    [5, 1],
  ]);
  d.text([1, 2], "A & B", { height: 1 });
  d.polyline(
    [
      [0, 0],
      [2, 1],
      [5, 1],
    ],
    false,
    { bulges: [0.5, 0] },
  );
  d.layout("A", { paper: "ARCH A" }, (sheet) => {
    sheet.viewport([1, 1], 7, 5, { center: origin, ratio: 12, twist: 23 });
    d.circle([0.5, 0.5], 0.25);
  });

  const drawing = d.build();
  check("mixed geometry", drawing, { plotTransparency: true });
  check("reflected insert and viewport", drawing, { layout: "A" });
  check("remote origin", drawing, { view: [36999990, -24000010, 37000010, -23999990] });
  assert.throws(() => engine.toSVG(drawing, { layout: "missing" }), RangeError);

  const lines = createDrawing({ units: "mm" });

  for (let i = 0; i < 600; i++) lines.line([i, -i], [i + 1, Math.sin(i)]);
  const many = lines.build();
  check("multiple batches", many);
  let calls = 0;

  const fallback = render(many, undefined, (symbol, bytes, capacity, optional) => {
    assert.equal(symbol, "tsdraft_render");
    assert.ok(bytes.length > 0 && capacity > 0 && optional);
    calls++;

    return undefined;
  });

  assert.equal(fallback, toSVG(many));
  assert.ok(calls > 1 && calls < 10);

  function refused() {
    throw new RangeError("Blood refused the batch");
  }

  assert.equal(render(drawing, { layout: "A" }, refused), toSVG(drawing, { layout: "A" }));

  // The renderer may retain geometry only for adjacent sheets in one plot.
  // Declining an index must restart the sheet using the drawing's own walk.
  let requests = 0;

  const decline = (name) => {
    if (name === "tsdraft_views") requests++;

    return undefined;
  };

  const views = modelViews(decline);
  const args = { layout: "A" };
  assert.equal(
    render(drawing, args, decline, undefined, views(drawing, args)),
    toSVG(drawing, args),
  );
  assert.equal(requests, 1);

  const source = createDrawing({ units: "in" });
  source.xref("Base", "base.dwg");
  source.insert("Base", [0, 0]);

  for (const name of ["Left", "Right"]) {
    source.layout(name, { paper: "ANSI A" }, (page) => {
      page.viewport([1, 1], 4, 4, { center: [name === "Left" ? 0 : 50, 0], ratio: 1 });
    });
  }

  const sheet = source.build();
  const near = { Base: createDrawing().circle([0, 0], 1).build() };
  const far = { Base: createDrawing().circle([50, 0], 1).build() };

  const sheets = [
    { drawing: sheet, layout: "Left", xrefs: near },
    { drawing: sheet, layout: "Right", xrefs: far },
    { drawing, layout: "A" },
    { drawing: sheet, layout: "Right", xrefs: near },
    { drawing: sheet, layout: "Left", xrefs: near },
  ];

  assert.deepEqual(engine.toPDF(sheets), toPDF(sheets));

  for (const size of [0.25, { percent: 6 }]) {
    const trial = createDrawing({ pointStyle: { figure: "cross", circle: true, size } });
    trial.block("MARK", {}, () => trial.point([0, 0]));
    trial.layer("GRID", { color: 4 }, () => {
      for (let i = -20; i <= 20; i++) {
        trial.line([i, 7], [i, -7]);
        trial.arc([i, i / 2], 0.2, 80, 135);
        trial.insert("MARK", [i + 0.1, 1.9], { scale: [-3, 2] });
      }
    });

    for (const angle of [0, 30, 90, 215]) {
      trial.layout("Sheet-" + angle, { paper: "ANSI A" }, (page) => {
        page.viewport([0, 0], 4, 4, { center: [0, 0], ratio: 1, twist: angle });
        page.viewport([4, 0], 4, 4, { center: [1, 1], ratio: 2, frozenLayers: ["GRID"] });
      });
    }

    const model = trial.build();
    assert.deepEqual(engine.toPDF(model), toPDF(model));
    model.entities[0].from[0] = 0;
    assert.deepEqual(engine.toPDF(model), toPDF(model));
  }

  const points = Array.from({ length: 4096 }, (_, i) => [i + 0.0078125, i / 3]);
  const path = { kind: "polyline", points, layer: "0", closed: true };
  check("large batch", { ...many, entities: [path] });
  points.push([1, 2]);
  check("oversize polyline", { ...many, entities: [path] });

  const sparse = [
    [1, 2],
    [3, 4],
  ];

  sparse[5] = [6, 7];
  check("first empty slot", { ...many, entities: [{ ...path, points: sparse }] });

  for (const [label, set, refs] of [
    ["site plan", sitePlan, undefined],
    ["permit set", permitSet, xrefs],
  ]) {
    check(label + " model", set, { xrefs: refs });

    for (const { name } of set.layouts ?? []) {
      check(label + " layout " + name, set, { layout: name, xrefs: refs });
    }
  }
}
