import assert from "node:assert/strict";
import { toDXFR12 } from "./dxf-r12.mjs";
import { createDrawing } from "../src/drawing.ts";
import { toDXF } from "../src/dxf.ts";
import { DrawingError } from "../src/lint.ts";
import { toSVG } from "../src/svg.ts";
import { toPDF } from "../src/pdf.ts";

export function checkDXFR12(engine, call) {
  function check(drawing) {
    assert.equal(engine.toDXFR12(drawing), toDXF(drawing, { version: "R12" }));
  }

  function reject(drawing) {
    let expected;
    assert.throws(
      () => toDXF(drawing, { version: "R12" }),
      (error) => {
        expected = error;

        return error instanceof DrawingError;
      },
    );
    assert.throws(
      () => engine.toDXFR12(drawing),
      (error) => {
        assert.ok(error instanceof DrawingError);
        assert.equal(error.message, expected.message);
        assert.deepEqual(error.diagnostics, expected.diagnostics);

        return true;
      },
    );
  }

  const empty = createDrawing().build();
  check(empty);
  const used = [];

  const written = toDXFR12(empty, (symbol, ...args) => {
    const result = call(symbol, ...args);

    if (result && result.length !== 4) used.push(symbol);

    return result;
  });

  assert.equal(written, toDXF(empty, { version: "R12" }));
  assert.deepEqual(used, ["tsdraft_output", "tsdraft_drawing_r12"]);
  const sample = createDrawing({ units: "ft", dxf: "R12" });
  sample.layer("A-$_1", { color: 255 }, () => {
    sample.line([-0, -0.0000004], [0.1 + 0.2, -1.2345675]);
    sample.polyline([
      [1, 2],
      [3, 4],
    ]);
    sample.rect([5, 6], 20, 10);
    sample.circle([1e21, -9.999999999999998e99], 0.000001);
    sample.arc([0, 0], 5, 359.9999999, 90.0000004);
    sample.arc([1, 1], 4, 270, 359.9999999);
  });
  sample.text([1, 2], "Ø 25 – café x^2 \\U+00E9 \\m+11234", { rotation: 90 });
  sample.text([0, 0], "");
  sample.text([2, 2], "微".repeat(512), { rotation: 0.0000001 });
  const drawing = sample.build();
  check(drawing);

  const defaults = {
    ...drawing,
    layers: drawing.layers.map((layer) => ({
      ...layer,
      linetype: "Continuous",
      lineweight: "Default",
      plot: true,
      off: false,
      locked: false,
      frozen: false,
    })),
    entities: drawing.entities.map((entity) => ({
      ...entity,
      color: "ByLayer",
      transparency: "ByLayer",
      linetype: "BYLAYER",
      lineweight: "ByLayer",
      linetypeScale: 1,
      ...(entity.kind === "text" && { style: "STANDARD", align: "left", valign: "baseline" }),
    })),
  };

  check(defaults);
  assert.equal(engine.dxfJSON(JSON.stringify(defaults)), toDXF(defaults));
  const options = { background: [19, 11, 7], strokeWidth: 2, margin: 1, plotTransparency: true };

  for (const settings of [{}, options]) {
    const expected = toSVG(defaults, settings);
    assert.equal(engine.svgJSON(JSON.stringify(defaults), settings), expected);
    assert.equal(engine.toSVG(defaults, settings), expected);
  }

  assert.throws(() => engine.toPDF(defaults), /There is no layout to plot/);

  // A DXF target does not constrain display. Unknown viewport layers use
  // the default pen, and a missing block leaves an empty group.
  const loose = {
    ...empty,
    dxf: "R12",
    layouts: [
      {
        name: "A",
        paper: "ANSI A",
        viewports: [
          { layer: "FRAME", corner: [1, 1], width: 5, height: 4, center: [0, 0], ratio: 1 },
        ],
        entities: [{ kind: "insert", layer: "0", block: "PENDING", at: [2, 1], id: "legend" }],
      },
    ],
  };

  reject(loose);
  const sheet = { layout: "A" };
  assert.equal(engine.toSVG(loose, sheet), toSVG(loose, sheet));
  assert.equal(engine.svgJSON(JSON.stringify(loose), sheet), toSVG(loose, sheet));
  assert.deepEqual(engine.toPDF(loose), toPDF(loose));
  assert.deepEqual(engine.plotJSON(JSON.stringify(loose)), toPDF(loose));
  assert.equal(engine.toDXF(drawing), toDXF(drawing));
  assert.equal(engine.toDXF(empty, { version: "R12" }), toDXF(empty, { version: "R12" }));
  assert.equal(engine.toDXF(empty), toDXF(empty));
  assert.throws(() => engine.toDXF(empty, { version: "R13" }), /Unsupported DXF/);
  // Preserve entity spelling even when it differs from the layer definition.
  check({
    ...drawing,
    dxf: "R2018",
    layers: [...drawing.layers].reverse(),
    entities: drawing.entities.map((e) => (e.layer === "0" ? e : { ...e, layer: "a-$_1" })),
  });

  const name = "A".repeat(31);
  const points = Array.from({ length: 4096 }, (_, i) => [i / 3, -i / 7]);
  const layers = Array.from({ length: 256 }, (_, i) => ({ name: "L" + i, color: 1 + (i % 255) }));
  check({
    ...empty,
    layers: [...layers, { name, color: 1 }, ...empty.layers],
    entities: [
      { kind: "polyline", layer: name, points, closed: true },
      ...layers.map(({ name: layer }, i) => ({
        kind: "circle",
        layer,
        center: [i, -i],
        radius: 1 + i,
      })),
    ],
  });
  check(empty);

  // Repeating a long value exhausts lint’s budget with only a check-capped warning.
  const repeated = createDrawing().text([0, 0], "x".repeat(32_000)).build().entities[0];
  reject({ ...empty, entities: Array(520).fill(repeated) });
  reject(null);
  reject({ ...empty, layers: [] });
  reject({ ...empty, layers: [...empty.layers, { name: "bad name", color: 0 }] });
  reject({ ...empty, entities: [null, { kind: "line", layer: "0" }] });
  reject(createDrawing().point([1, 2]).build());
  reject({
    ...empty,
    entities: [
      { kind: "circle", layer: "missing", center: [Infinity, 0], radius: -1 },
      { kind: "text", layer: "0", at: [1, 2], value: "a\r\nb", height: 1, rotation: 0 },
    ],
  });
}
