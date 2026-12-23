// Exercise the pure make step through the byte ABI. No adapter fallback can
// conceal either a declined path or an invalid path accepted by Blood.
import assert from "node:assert/strict";
import { createDrawing } from "../src/index.ts";
import { requestBytes } from "./response.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const layer = "A-PATH";

const hook = [
  [0, 0],
  [10, 0],
  [10, 10],
];

const square = [...hook, [0, 10]];

const notch = [
  [0, 0],
  [12, 0],
  [12, 10],
  [7, 10],
  [7, 2],
  [5, 2],
  [5, 10],
  [0, 10],
];

function reference(op, args, options, dxf) {
  const d = createDrawing({ dxf });
  d.layer(layer, () => {
    if (op === "polyline") d.polyline(args[0], args[1], options);
    else d[op](...args, options);
  });

  return d.build().entities[0];
}

export function checkAuthorPath(call) {
  function make(op, args, options = {}, dxf = "R2018") {
    const json = JSON.stringify({ op, dxf, layer, args, options }, (_, v) =>
      Object.is(v, -0) ? JSON.rawJSON("-0") : v,
    );

    const bytes = requestBytes(call, "tsdraft_author", encoder.encode(json), 4);

    return bytes && JSON.parse(decoder.decode(bytes));
  }

  function same(op, args, options = {}, dxf = "R2018") {
    const expected = reference(op, args, options, dxf);
    const actual = make(op, args, options, dxf);
    assert.deepStrictEqual(actual, expected, JSON.stringify({ op, args, options, dxf }));
    assert.deepStrictEqual(Object.keys(actual), Object.keys(expected));

    return actual;
  }

  function invalid(op, args, options = {}, dxf = "R2018") {
    assert.throws(
      () => reference(op, args, options, dxf),
      JSON.stringify({ op, args, options, dxf }),
    );
    assert.equal(
      make(op, args, options, dxf),
      undefined,
      JSON.stringify({ op, args, options, dxf }),
    );
  }

  const poly = same("polyline", [hook]);
  assert.deepStrictEqual(
    make("polyline", [hook, false], { id: "site", color: 3, view: "plan", closed: true }),
    poly,
  );
  same("polyline", [hook, true], {}, "R12");
  same("polyline", [hook, false], { radius: 2, width: 0.5, linetypeGeneration: true });
  same("polyline", [hook, false], { width: -0, linetypeGeneration: false });
  same("polyline", [hook], { width: -4.9e-7, bulges: [1e99, -0] });
  same("polyline", [hook, true], {
    widths: [
      [0, 0.5],
      [-0, -1e-8],
      [1e-9, 3],
    ],
    bulges: [-1, 0, 1],
  });
  same("polyline", [
    [
      [-0, Number.MIN_VALUE],
      [0, -0],
      [1, 1e-25],
      [1e99, -1e99],
    ],
  ]);
  same(
    "polyline",
    [
      [
        [0, 0],
        [2, 0],
        [5, 0],
      ],
      false,
    ],
    { radius: 1 },
  );
  same("polyline", [square, true], { radius: 5 });
  same("rect", [[0, 0], 4, 1], {}, "R12");
  same("rect", [[-0, -0], 1, 1], { radius: -0 });
  same("rect", [[0.0000004, 0], 1, 2], { radius: 0.5000002 });
  same("rect", [[897104.048729, 623613.643646], 16.362579, 2.210141], { radius: 2.210141 / 2 });
  same("rect", [[0, 0], 5.1e-7, 1]);
  same("donut", [[0, 0], 2]);
  same("donut", [[3, -0], 2], { inside: 1 });
  same("donut", [[5, 6], 3], { inside: null });
  same("donut", [[0, 0], 1], { inside: -1e-7 });
  same("cloud", [square], { arc: 2.4, width: 0.15 });
  same("cloud", [[...square].reverse()], { arc: 2.4, width: -1e-8 });
  same("cloud", [notch], { arc: 1 });
  same("cloud", [[...square, square[0]]], { arc: 4 });
  same("cloud", [square], { arc: 0.004 });

  for (const [x, y] of [
    [0, 0],
    [512345.67, 2876543.21],
  ]) {
    const lot = [
      [0, 0],
      [37.3, 11.2],
      [30.1, 40.7],
      [-5.4, 28.9],
    ];

    same("cloud", [lot.map(([px, py]) => [px + x, py + y])], { arc: 3 });
  }

  for (const v of [null, true, "0", {}, [], [0], [0, 1, 2], [0, false], [0, "2"], [-1e100, 0]]) {
    invalid("polyline", [[v, ...hook]]);
    invalid("rect", [v, 2, 2]);
    invalid("cloud", [[v, ...hook]], { arc: 1 });
    invalid("donut", [v, 2]);
  }

  for (const value of [null, true, "1", {}, [], 1e100, -1]) {
    invalid("polyline", [hook], { width: value });
    invalid("polyline", [hook], {
      widths: [
        [0, 1],
        [value, 1],
      ],
    });
    invalid("polyline", [hook], { radius: value });
    invalid("cloud", [square], { arc: value });
    invalid("cloud", [square], { arc: 2, width: value });
    invalid("rect", [[0, 0], value, 1]);
    invalid("rect", [[0, 0], 1, 1], { radius: value });
    invalid("donut", [[0, 0], value]);

    if (value !== null) invalid("donut", [[0, 0], 2], { inside: value });
  }

  for (const value of [null, "false", 0, 1, { closed: true }, []]) {
    invalid("polyline", [hook, value]);
    invalid("polyline", [hook], { linetypeGeneration: value });
  }

  for (const options of [
    { bulges: [1] },
    { bulges: [1, null] },
    { bulges: [1, 1e100] },
    { bulges: true },
    { widths: [] },
    { widths: [0, 1] },
    { widths: [[1, 2], [3]] },
    {
      widths: [
        [1, 2],
        [1, 2, 3],
      ],
    },
    {
      width: 0,
      widths: [
        [0, 1],
        [2, 3],
      ],
    },
    { width: -5.1e-7 },
    { radius: 1, bulges: [0, 0] },
    {
      radius: 1,
      widths: [
        [0, 1],
        [1, 0],
      ],
    },
    { radius: 0 },
    { radius: 4.9e-7 },
  ])
    invalid("polyline", [hook], options);

  for (const options of [
    { radius: 1 },
    { width: 0 },
    {
      widths: [
        [0, 0],
        [0, 0],
      ],
    },
    { bulges: [0, 0] },
    { linetypeGeneration: false },
  ]) {
    invalid("polyline", [hook], options, "R12");
  }

  invalid("polyline", [[]]);
  invalid("polyline", [[[0, 0]]]);
  invalid(
    "polyline",
    [
      [
        [0, 0],
        [1, 0],
        [0, 0],
      ],
    ],
    { radius: 0.1 },
  );
  invalid(
    "polyline",
    [
      [
        [0, 0],
        [0, 0],
        [1, 1],
      ],
    ],
    { radius: 0.1 },
  );
  invalid("rect", [[0, 0], 1, 2], { radius: 0.6 });
  invalid("rect", [[0, 0], 1, 1], { radius: 0 }, "R12");
  invalid("rect", [[1e15, 0], 1e-5, 3]);
  invalid("rect", [[0, 0], 4.9e-7, 3]);
  invalid("rect", [[9e99, 0], 2e99, 3]);
  invalid("donut", [[0, 0], 1], {}, "R12");
  invalid("donut", [[0, 0], 2], { inside: 2 });
  invalid("donut", [[0, 0], 1], { inside: 0.9999991 });
  invalid("donut", [[0, 0], 0.0000024]);
  invalid("donut", [[1e15, 0], 0.01]);
  invalid("cloud", [square], { arc: 1 }, "R12");
  invalid("cloud", [square], {});
  invalid("cloud", [square], { arc: 0.001 });
  invalid("cloud", [notch], { arc: 8 });
  invalid(
    "cloud",
    [
      [
        [0, 0],
        [1, 0],
        [2, 0],
      ],
    ],
    { arc: 1 },
  );
  invalid(
    "cloud",
    [
      [
        [0, 0],
        [0, 1],
      ],
    ],
    { arc: 1 },
  );

  let state = 27311;

  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;

    return state / 4294967296;
  };

  for (let i = 0; i < 40; i++) {
    const point = [random() * 1000 - 500, random() * 1000 - 500];
    const w = 3 + random() * 20;
    const h = 3 + random() * 20;
    const radius = random() + 0.01;
    same("rect", [point, w, h], { radius });
    same("donut", [point, w], { inside: (w * random()) / 2 });
    const [x, y] = point;
    const points = [point, [x + w, y + random()], [x + w + random(), y + h], [x + random(), y + h]];
    same("cloud", [points], { arc: 0.7 + random(), width: random() });
    same("polyline", [points, i % 2 === 0], { radius, width: random() });
  }
}
