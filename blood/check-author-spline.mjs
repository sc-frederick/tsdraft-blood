import assert from "node:assert/strict";
import { createDrawing } from "../src/index.ts";
import { requestBytes } from "./response.mjs";

export function checkAuthorSpline(call) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const layer = "Curves";
  const fit = "spline";
  const control = "controlSpline";

  const points = [
    [0, 0],
    [2, 5],
    [4, 1],
    [9, 6],
  ];

  const weights = [1, Math.SQRT1_2, 1.3, 2];

  function make(op, given, options, dxf = "R2018") {
    const n = { op, dxf, layer, args: [given], options };

    const text = JSON.stringify(n, (_, value) =>
      Object.is(value, -0) ? JSON.rawJSON("-0") : value,
    );

    // Even the shortest spline needs a second call with the reported size.
    const bytes = requestBytes(call, "tsdraft_author", encoder.encode(text), 4);

    return bytes && JSON.parse(decoder.decode(bytes));
  }

  function same(op, given, options = {}) {
    const d = createDrawing();
    d.layer(layer, () => d[op](given, options));
    const expected = d.build().entities[0];
    const actual = make(op, given, options);
    assert.deepStrictEqual(actual, expected);

    return expected;
  }

  same(fit, points.slice(0, 2));
  same(fit, points, { closed: true });
  same(
    fit,
    [
      [-0, 0],
      [0.00000051, 0],
      [2.123456789, 0],
    ],
    { startTangent: [-0, 0.5], endTangent: [3, -2], closed: false },
  );
  same(control, points);
  same(control, points, { degree: 2, weights });
  same(
    control,
    [
      [-0, 0],
      [1, -0],
    ],
    { degree: 1, knots: [-0, 0, 1, 1] },
  );
  same(control, points, { degree: 1, closed: true });
  const periodic = same(control, points, { closed: true, weights });
  same(control, periodic.controlPoints, {
    closed: true,
    knots: periodic.knots,
    weights: periodic.weights,
  });
  same(
    control,
    Array.from({ length: 13 }, (_, i) => [i, i % 3]),
    { degree: 11 },
  );
  assert.deepStrictEqual(
    make(fit, points, { id: "s1", color: 1, view: "front" }),
    same(fit, points),
  );

  function invalid(op, given, options = {}, dxf = "R2018") {
    assert.throws(() => createDrawing({ dxf })[op](given, options));
    assert.equal(make(op, given, options, dxf), undefined);
  }

  for (const op of [fit, control]) {
    invalid(op, points, {}, "R12");

    for (const value of [null, {}, [], [0], [1, 2, 3], [1e100, 0], ["2", 0], [false, 0]]) {
      invalid(op, [value, ...points]);
    }

    invalid(op, null);
    invalid(op, []);
    // The bridge deliberately declines coercible flags.
    assert.equal(make(op, points, { closed: 1 }), undefined);
  }

  invalid(fit, points.slice(0, 2), { closed: true });
  invalid(fit, [
    [0, 0],
    [0.0000005, 0],
  ]);
  invalid(fit, [...points, points[0]], { closed: true });
  invalid(fit, points, { closed: true, endTangent: [1, 1] });
  invalid(fit, points, { endTangent: [1e-7, -1e-7] });
  invalid(fit, points, { startTangent: [1, "2"] });
  invalid(fit, points, { startTangent: null });
  invalid(control, points.slice(0, 3));

  for (const degree of [-1, 0, 2.5, 12, 1e9, "2", false]) invalid(control, points, { degree });

  for (const knots of [
    [],
    [0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 1, 0, 2, 2, 2],
    [0, 0, 0, 1, 1 + Number.EPSILON, 2, 2, 2],
    [0, 0, 0, 0, 1, 1, 1, 1e100],
    [0, 0, 0, null, 1, 1, 1, 1],
  ])
    invalid(control, points, { knots });
  invalid(control, points, { closed: true, knots: [0, 0, 0, 0, 1, 1, 1, 1] });

  for (const list of [
    [1, 1],
    [0, 1, 1, 1],
    [1, 1, -0.2, 1],
    [1, 1, 1, 5e-7],
    [1, 1, "1", 1],
    [1, 1, 1, 1e100],
  ])
    invalid(control, points, { weights: list, closed: true });
  invalid(fit, Array(32761).fill([1, 0]), { closed: true });
  invalid(control, Array(32761).fill([1, 0]), { closed: true });
}
