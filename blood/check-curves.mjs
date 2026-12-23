import assert from "node:assert/strict";
import * as reference from "../src/curves.ts";

export function checkCurves(engine) {
  for (const name of [
    "ellipsePoint",
    "ellipseBox",
    "splinePoint",
    "splineBox",
    "clamped",
    "fitSpline",
  ]) {
    assert.notEqual(engine[name], reference[name]);
  }

  function same(name, ...args) {
    const expected = reference[name](...args);
    assert.deepEqual(engine[name](...args), expected, name);
  }

  function refused(name, ...args) {
    assert.throws(
      () => reference[name](...args),
      (error) => {
        assert.ok(error instanceof RangeError);
        assert.throws(() => engine[name](...args), { name: error.name, message: error.message });

        return true;
      },
    );
  }

  function ellipse(name, center, major, ratio, ...angles) {
    const expected = reference[name](center, major, ratio, ...angles);
    const actual = engine[name](center, major, ratio, ...angles);
    // A last-bit difference in the angle or trig function scales with
    // the axes, even where the center nearly cancels a coordinate.
    const scale = Math.max(1, ...center.map(Math.abs), ...major.map(Math.abs));
    const tolerance = 32 * Number.EPSILON * scale;
    assert.equal(actual.length, expected.length);
    expected.forEach((x, i) => {
      assert.ok(
        Math.abs(actual[i] - x) <= tolerance,
        `${name} ${actual[i]} vs ${x} ± ${tolerance}`,
      );
    });
  }

  for (const [center, major, ratio] of [
    [[0, 0], [4, 0], 1],
    [[0, 0], [0, -7], 0.25],
    [[1, -3], [0, 0], 0],
    [[3.7e7, -4.1e7], [-7, 3], 1e-6],
    [[3e95, 1e95], [-8e95, -4e95], 0.82],
  ]) {
    ellipse("ellipseBox", center, major, ratio);
    ellipse("ellipseBox", center, major, ratio, -0.5);

    for (const t of [0, Math.PI / 2, -Math.PI, 6.1, -8.3, 1e75]) {
      ellipse("ellipsePoint", center, major, ratio, t);
      ellipse("ellipseBox", center, major, ratio, t, t);
      ellipse("ellipseBox", center, major, ratio, t, 0.1);
    }
  }

  let seed = 0x5a11;

  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

    return seed / 2 ** 32;
  }

  function spline(degree, knots, controlPoints, weights, tolerance) {
    const args = [degree, knots, controlPoints, weights];
    const a = knots[degree];
    const b = knots[controlPoints.length];

    for (const u of [a - 0.1, a, (a + b) / 2, knots[degree + 1], b, b + 0.1]) {
      same("splinePoint", ...args, u);
    }

    same("splineBox", ...args, tolerance);
    const curve = { degree, knots, controlPoints, weights };

    if (a < b) same("clamped", curve);
    else refused("clamped", curve);
  }

  for (let d = 1; d <= reference.SPLINE_DEGREE_MOST; d++) {
    for (let i = 0; i < 8; i++) {
      const n = d + 1 + i;
      const scale = [10, 10, 1e90, 10, 10, 10, 1e-80, 10][i];

      const points = Array.from({ length: n }, () => [
        (random() - 0.5) * scale,
        (random() - 0.5) * scale,
      ]);

      const weights = i % 2 ? undefined : points.map(() => Math.exp(15 * random() - 7));
      let t = -3;

      const knots = Array.from({ length: n + d + 1 }, (_, j) => {
        if (i < 3) return Math.min(n - d, Math.max(0, j - d));

        if (i < 5 || random() > 0.3) t += random();

        return t;
      });

      spline(d, knots, points, weights, i % 3 === 0 ? 0 : scale * 1e-6);
      ellipse("ellipseBox", points[0], points[1], random(), random() * 20 - 10, random() * 20 - 10);
    }
  }

  const triangle = [
    [0, 0],
    [3, 4],
    [6, 0],
  ];

  const knots = [0, 0, 0, 1, 1, 1];
  spline(2, knots, triangle, [1, Math.SQRT1_2, 1], 0);
  spline(2, [0, 0, 0, 0, 0, 0], triangle, undefined, 0);
  spline(1, [0, 0, 1, 1, 1], triangle, [1, 1, 1], 0);
  spline(2, [0, 0, 0, 1, 1, 1, 2, 2, 2], [...triangle, ...triangle], undefined, 0.2);
  same("splinePoint", 2, knots, triangle, [0, 0, 0], 0.5);
  same("splineBox", 2, knots, triangle, [1, 0, 1], 1e-5);
  same("splinePoint", 2, knots, triangle, undefined, Infinity);
  same("ellipsePoint", [1e101, 0], [1, 2], 0.5, 1);
  refused("splinePoint", 1.5, knots, triangle, undefined, 0);
  refused("splineBox", 2, knots, triangle, [1, 1], 0);
  refused("splineBox", 2, knots.slice(1), triangle, undefined, 0);
  refused("clamped", { degree: 12, knots, controlPoints: triangle });
  refused("clamped", { degree: 2, knots: [0, 1, 0, 1, 1, 1], controlPoints: triangle });
  refused("clamped", { degree: 2, knots: [0, NaN, 0, 1, 1, 1], controlPoints: triangle });
  refused("fitSpline", [[0, 0]], "chord");

  for (const spacing of ["chord", "square-root", "uniform"]) {
    for (const points of [
      triangle.slice(0, 2),
      triangle,
      [
        [0, 0],
        [0, 0],
        [1, 5],
      ],
      [
        [1e90, 2e90],
        [3e90, -4e90],
        [1e89, 0],
        [2e90, 2e90],
      ],
      Array.from({ length: 37 }, () => [random(), random()]),
    ]) {
      same("fitSpline", points, spacing);
      same("fitSpline", points, spacing, [0, 0], [-2, 3]);
      same("fitSpline", points, spacing, [1, 4], [-3, 0]);
      same("fitSpline", points, spacing, [1, 2], [4, 5], true);
    }
  }

  // Exercise requests beyond the shared page buffer.
  const long = Array.from({ length: 4096 }, (_, i) => [i, i % 7]);
  same("fitSpline", long, "uniform");
  same(
    "splineBox",
    1,
    Array.from({ length: long.length + 2 }, (_, i) => i),
    long,
    undefined,
    0,
  );
}
