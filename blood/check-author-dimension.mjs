import assert from "node:assert/strict";
import { dimensionDrawnProblem } from "../src/dimensions.ts";
import { createDrawing } from "../src/index.ts";
import { requestBytes } from "./response.mjs";

const dimensions = {
  linearDimension: [
    [-0, 0],
    [50, 30],
    [0, 5],
  ],
  alignedDimension: [[2, 0], [40, 0], -5.123456789],
  radiusDimension: [
    [0, 0],
    [30, 40],
  ],
  diameterDimension: [
    [10, 0],
    [10, 20],
  ],
  joggedRadiusDimension: [
    [0, 0],
    [30, 40],
    [20, 20],
    [24, 30],
  ],
  angularDimension: [
    [0, 0],
    [2, 0],
    [0, 2],
    [3, 3],
  ],
  arcLengthDimension: [[0, 0], 10, 30, 120, [0, 13]],
  ordinateDimension: [
    [3, 2],
    [3, 12],
  ],
};

const textStyle = { name: "Notes", font: "Arial" };

const dimensionStyle = {
  name: "Plan",
  textStyle: textStyle.name,
  textHeight: 1,
  arrowSize: 1,
  extensionOffset: 0.5,
  extensionBeyond: 1,
  textGap: 0.5,
  precision: 2,
  jogAngle: 30,
};

function packet(op, fields = {}, args = dimensions[op]) {
  const options = { style: "PLAN", ...(op === "ordinateDimension" && { axis: "x" }), ...fields };

  return { op, dxf: "R2018", layer: "A-DIMS", args, options, dimensionStyle, textStyle };
}

function reference({ op, layer, args, options, dimensionStyle, textStyle }) {
  const d = createDrawing({ units: "in" });

  if (textStyle) d.textStyle(textStyle);
  d.dimensionStyle(dimensionStyle);
  d.layer(layer, () => d[op](...args, options));
  const { id: _id, color: _color, ...dimension } = d.build().entities[0];

  return dimension;
}

// Only the construction step is under test. The caller resolves the style
// and runs dimensionDrawnProblem on the returned entity before insertion.
export function checkAuthorDimension(call) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true });

  function make(n) {
    const text = JSON.stringify(n, (_, x) => (Object.is(x, -0) ? JSON.rawJSON("-0") : x));
    const bytes = requestBytes(call, "tsdraft_author", encoder.encode(text), 4);

    return bytes && JSON.parse(decoder.decode(bytes));
  }

  function same(n) {
    const expected = reference(n);
    const actual = make(n);
    assert.deepStrictEqual(actual, expected, JSON.stringify(n));
    assert.deepStrictEqual(Object.keys(actual), Object.keys(expected));
  }

  function invalid(n) {
    assert.throws(() => reference(n), JSON.stringify(n));
    assert.equal(make(n), undefined, JSON.stringify(n));
  }

  for (const [op, args] of Object.entries(dimensions)) {
    const base = packet(op);
    same(base);
    assert.equal(make({ ...base, dxf: "R12" }), undefined);
    assert.equal(make({ ...base, dimensionStyle: undefined }), undefined);
    assert.equal(make({ ...base, args: args.slice(1) }), undefined);
    assert.equal(make({ ...base, args: [...args, 42] }), undefined);

    for (const [i, value] of args.entries()) {
      const broken = Array.isArray(value)
        ? [null, [0], [0, 0, 0], [true, 0], ["1", 0], [0, -1e100]]
        : [false, null, "1", 1e100];

      for (const replacement of broken) invalid(packet(op, {}, args.with(i, replacement)));
    }
  }

  const plain = packet("linearDimension");
  same({
    ...plain,
    textStyle: undefined,
    dimensionStyle: { ...dimensionStyle, textStyle: undefined },
  });
  assert.deepStrictEqual(make({ ...plain, options: { style: "alias" } }), reference(plain));

  for (const along of [
    "x",
    "y",
    -90,
    -0,
    -1e-7,
    0.00000051,
    -30.1234567,
    359.9999996,
    -360.0000004,
  ])
    same(packet("linearDimension", { along }));
  same(
    packet("linearDimension", {
      id: "T",
      color: 1,
      along: "x",
      text: "<> TYP.",
      textBelow: "MIN",
      scale: 1.01,
      textPlacement: "above",
    }),
  );
  same(
    packet("alignedDimension", {
      textAt: [2.123456789, -0],
      textMove: "free",
      textPlacement: "centered",
    }),
  );
  same(packet("alignedDimension", {}, [[0, 0], [50, 10], -0]));
  same(packet("radiusDimension", { textFromCenter: -0 }));
  same(packet("diameterDimension", { text: "<> TYP.", textFromCenter: -3.123456789 }));
  same(
    packet("angularDimension", { text: "<> TYP." }, [
      [0, 0],
      [2, 0],
      [0, 2],
      [-3, -3],
    ]),
  );
  same(packet("arcLengthDimension", {}, [[0, 0], 10, -330.123456789, 480, [0, 13]]));
  same(
    packet("ordinateDimension", { axis: "y", origin: [-0, -1] }, [
      [-3, 2],
      [-13, -1],
    ]),
  );
  same(
    packet("ordinateDimension", { textAt: [3, -8], textMove: "leader", textBelow: "MIN" }, [
      [3, 2],
      [18, 3],
    ]),
  );

  for (const along of [true, "z", 361, -360.0000006]) invalid(packet("linearDimension", { along }));

  for (const radius of [0, -2, 5e-7]) {
    invalid(packet("arcLengthDimension", {}, dimensions.arcLengthDimension.with(1, radius)));
  }

  // These have sound field types but cannot be drawn. A prepared entity
  // must still go through the builder's picture check before insertion.
  for (const n of [
    packet("linearDimension", {}, [
      [0, 0],
      [0, 20],
      [0, 5],
    ]),
    packet("alignedDimension", {}, [[0, 0], [0.0000001, 0], 5]),
    packet("radiusDimension", {}, [
      [0, 0],
      [0, 0],
    ]),
    packet("angularDimension", {}, [
      [0, 0],
      [0, 0],
      [0, 2],
      [3, 3],
    ]),
  ]) {
    assert.throws(() => reference(n));
    const made = make(n);

    if (made) assert.ok(dimensionDrawnProblem(made, n.dimensionStyle, n.textStyle));
  }

  for (const axis of [null, true, "X", 0]) invalid(packet("ordinateDimension", { axis }));
  invalid(packet("ordinateDimension", { origin: [1, false] }));

  for (const op of ["linearDimension", "alignedDimension", "ordinateDimension"]) {
    invalid(packet(op, { textMove: "center" }));
    invalid(packet(op, { textAt: [1] }));
    invalid(packet(op, { textAt: [1, 1e100] }));
  }

  for (const op of ["radiusDimension", "diameterDimension"])
    invalid(packet(op, { textFromCenter: "5" }));

  for (const fields of [
    { text: null },
    { text: " " },
    { text: "<> []" },
    { textBelow: "\n" },
    { textBelow: "{x}" },
    { textPlacement: "left" },
    { scale: false },
    { scale: -1 },
    { scale: 0.0000005 },
    { scale: 1e100 },
  ])
    invalid(packet("linearDimension", fields));
}
