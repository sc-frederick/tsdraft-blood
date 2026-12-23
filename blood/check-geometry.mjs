import assert from "node:assert/strict";
import { bulgeThrough, polylineBox } from "../src/polylines.ts";

function near(actual, expected, scale = 1) {
  // A last-bit difference in sin or cos is multiplied by the radius before
  // adding the center, which matters for a nearly straight arc.
  const tolerance = 64 * Number.EPSILON * Math.max(scale, Math.abs(expected));
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected} ± ${tolerance}`);
}

export function checkGeometry(engine) {
  assert.notEqual(engine.polylineBox, polylineBox);
  assert.notEqual(engine.bulgeThrough, bulgeThrough);

  function box(points, options = {}, scale = 1) {
    const entity = { kind: "polyline", layer: "0", points, closed: false, ...options };
    const expected = polylineBox(entity);
    const actual = engine.polylineBox(entity);

    if (!expected) return assert.equal(actual, undefined);
    assert.equal(actual.length, 4);
    expected.forEach((value, i) => near(actual[i], value, scale));
  }

  const line = [
    [0, 0],
    [2, 0],
  ];

  box([]);
  box([[-0.0000004, 0.0000006]], { closed: true, width: 5, bulges: [1] });
  box(line, { width: 1 });
  box(line, { closed: true, width: 5, bulges: [1, 1] });
  box(
    [
      [0, 0],
      [0.0000006, 0],
    ],
    { bulges: [1e6] },
  );
  box(
    [
      [0, 0],
      [10, 0],
      [10, 1],
      [20, 1],
    ],
    { width: 2 },
  );
  box(
    [
      [0, 0],
      [4, 0],
      [0, -4],
    ],
    {
      widths: [
        [0.5, 0.5],
        [1, 1],
      ],
    },
  );
  box(
    [
      [7, 8],
      [7, 8],
      [9, 9],
    ],
    { width: 2, bulges: [-1, 1] },
  );
  box([
    [1e101, 3],
    [2, 5],
  ]);
  box(
    [
      [NaN, 0],
      [5, 7],
    ],
    { width: 2 },
  );
  box(line, { width: 3, widths: [[-1, NaN]], bulges: [Infinity] });
  box([...line, [3, 4]], { width: 0.25, widths: [[2, 3]], bulges: [1] });
  const sparse = line.slice();
  sparse[100_000_000] = [100, 100];
  box(sparse, { width: 3, bulges: [1], widths: [[1, 2]] });
  const gaps = Array(2);
  gaps[0] = 1;
  box([...line, [3, 4]], { bulges: gaps, widths: gaps });

  for (const bulge of [-3, -1, -0.25, -1e-6, 1e-6, 0.25, 1, 3]) {
    box(
      [
        [1, 2],
        [-3, 5],
      ],
      { bulges: [bulge], widths: [[0, 2]] },
      1.25 * (Math.abs(bulge) + 1 / Math.abs(bulge)),
    );
  }

  // Either side of each join limit, with the arc both first and last.
  for (const turn of [75, 76, 104, 105, 151, 151.1]) {
    const arc = turn < 150;
    const angle = ((turn + (arc ? 15 : 0)) * Math.PI) / 180;

    const points = [
      [0, 0],
      [1, 0],
      [1 + Math.cos(angle), Math.sin(angle)],
    ];

    const bulge = arc ? Math.tan(Math.PI / 24) : 0;
    box(points, { width: 0.1, bulges: [0, bulge] });
    box(points.toReversed(), { width: 0.1, bulges: [-bulge, 0] });
  }

  function through(...points) {
    near(engine.bulgeThrough(...points), bulgeThrough(...points));
  }

  for (const y of [-1, 0, 1]) through(line[0], [1, y], line[1]);

  for (const middle of [...line, [-1, 0], [3, 0]]) {
    const points = [line[0], middle, line[1]];
    assert.throws(
      () => bulgeThrough(...points),
      (error) => {
        assert.ok(error instanceof RangeError);
        assert.throws(() => engine.bulgeThrough(...points), {
          name: error.name,
          message: error.message,
        });

        return true;
      },
    );
  }

  let seed = 0xcada;

  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

    return seed / 2 ** 32;
  }

  for (let i = 0; i < 512; i++) {
    const closed = i % 2 === 0;
    const n = i === 0 ? 4096 : 3 + (i % 17);
    const points = Array.from({ length: n }, () => [20 * random() - 10, 20 * random() - 10]);
    const sides = n - (closed ? 0 : 1);
    const bulges = Array.from({ length: sides }, () => (random() < 0.5 ? 0 : random() * 6 - 3));
    const widths = Array.from({ length: sides }, () => [random() * 4, random() * 4]);
    box(points, { closed, bulges, widths }, 50);
    through(points[0], points[1], points[2]);
  }
}
