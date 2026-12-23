import assert from "node:assert/strict";
import { createDrawing } from "../src/index.ts";
import { requestBytes } from "./response.mjs";

const outline = [
  [0, 0],
  [8, 0],
  [8, 4],
  [0, 4],
];

const circle = {
  points: [
    [1, 1],
    [3, 1],
  ],
  bulges: [1, 1],
};

const gradient = {
  name: "linear",
  colors: [
    [0, 0, 0],
    [255, 207, 46],
  ],
};

const registered = {
  name: "ANSI31",
  lines: [{ angle: 45, base: [0, 0], offset: [0, 0.125] }],
};

export function checkAuthorHatch(call) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true });

  function raw(json, capacity = 1024) {
    const bytes = encoder.encode(json);
    const answer = requestBytes(call, "tsdraft_author", bytes, capacity);

    return answer?.length ? JSON.parse(decoder.decode(answer)) : undefined;
  }

  function send(input, capacity = 1024) {
    return raw(JSON.stringify(input), capacity);
  }

  function packet(boundary, options, registeredPattern, dxf = "R2018") {
    return { op: "hatch", dxf, layer: "0", args: [boundary], options, registeredPattern };
  }

  function valid(boundary, options = {}, pattern) {
    const d = createDrawing({ units: "in" });

    if (pattern) d.patterns([pattern]);
    d.hatch(boundary, options);
    const expected = d.build().entities[0];
    const input = packet(boundary, options, pattern);
    const made = send(input, 4);
    assert.deepEqual(made, expected, JSON.stringify(input));
    assert.deepEqual(Object.keys(made), Object.keys(expected));

    if (expected.pattern)
      assert.deepEqual(Object.keys(made.pattern), Object.keys(expected.pattern));

    if (expected.gradient)
      assert.deepEqual(Object.keys(made.gradient), Object.keys(expected.gradient));
  }

  function invalid(boundary, options = {}, pattern, dxf = "R2018") {
    const d = createDrawing({ units: "in", dxf });

    if (pattern) d.patterns([pattern]);
    const input = packet(boundary, options, pattern, dxf);
    assert.throws(() => d.hatch(boundary, options), JSON.stringify(input));
    assert.equal(send(input), undefined, JSON.stringify(input));
  }

  valid(outline);
  valid([{ points: outline, extra: true }, circle]);
  valid([{ ...circle, bulges: [-0.000000500001, 0] }]);
  valid([
    [1e-20, 1e-40],
    [1e30, 3],
    [0, 4],
  ]);
  valid(outline, { pattern: { spacing: 0.125, crossed: true, angle: -45.5, origin: [-2, 3] } });
  valid([circle], { pattern: { spacing: 2, crossed: false } });
  valid(
    [
      [0, 0],
      [1, 0],
      [1, 999999],
    ],
    { pattern: { spacing: 1 } },
  );
  valid(
    [
      [0, 0],
      [1, 0],
      [1, 0.000006],
    ],
    { pattern: { spacing: 0.000001 } },
  );
  valid(outline, { pattern: { name: "ansi31" } }, registered);
  valid(
    outline,
    { pattern: { name: "ANSI31", scale: 1 / 36, angle: 33.3333333333333, origin: [10000, 10000] } },
    registered,
  );
  valid(
    [circle],
    { pattern: { name: "tiles", angle: 90 } },
    {
      name: "Tiles",
      lines: [
        { angle: 0, base: [0, 1], offset: [0, -1], dashes: [1, -1] },
        { angle: 90, base: [0, 0], offset: [0, 2] },
      ],
    },
  );

  for (const name of [
    "linear",
    "cylinder",
    "spherical",
    "hemispherical",
    "curved",
    "inverted-cylinder",
    "inverted-spherical",
    "inverted-hemispherical",
    "inverted-curved",
  ]) {
    valid(outline, { gradient: { colors: gradient.colors, name, centered: false, angle: 721.25 } });
    valid([circle], { gradient: { color: [10, 20, 30], name, tint: 0.25, centered: true } });
  }

  // The bridge owns common fields. A -0 token, when supplied, survives the copy.
  const signed =
    '{"op":"hatch","dxf":"R2018","layer":"Hé","args":[[{"points":[[-0,1],[1,2]],"bulges":[1,-0]}]],"options":{"id":"abc","view":"Y","color":3,"pattern":{"spacing":1,"angle":-0,"origin":[-0,1]}}}';

  assert.deepEqual(raw(signed), {
    kind: "hatch",
    layer: "Hé",
    loops: [
      {
        points: [
          [-0, 1],
          [1, 2],
        ],
        bulges: [1, -0],
      },
    ],
    pattern: { spacing: 1, angle: -0, origin: [-0, 1] },
  });

  invalid(outline, {}, undefined, "R12");

  for (const boundary of [
    null,
    {},
    [],
    [null],
    [{}],
    [{ points: null }],
    [[0, 1]],
    circle.points,
    [[0, 1], circle],
    [
      [0, 0],
      [1, 2],
      [1, 2, 3],
    ],
    [
      [0, false],
      [1, 1],
      [0, 2],
    ],
    [
      [0, 0],
      ["1", 2],
      [3, 4],
    ],
    [
      [0, 0],
      [1, 2],
      [1e100, 0],
    ],
    [{ points: outline, bulges: null }],
    ...[[0, 0], [5e-7, 0], [-4.99e-7, 0], [true, 0], [1, "2"], [1e100, 0], [1], [1, 0, 0]].map(
      (bulges) => [{ ...circle, bulges }],
    ),
  ])
    invalid(boundary);

  for (const pattern of [
    false,
    null,
    [],
    {},
    { spacing: 0 },
    { spacing: -1 },
    { spacing: 5e-7 },
    { spacing: "1" },
    { spacing: 1e100 },
    { spacing: 1, crossed: 1 },
    { spacing: 1, angle: null },
    { spacing: 1, scale: 1 },
    { spacing: 1, origin: [1, "0"] },
    { spacing: 1, origin: [1, 2, 3] },
    { spacing: 1, origin: [1, 1e100] },
    { spacing: 1, unknown: 0 },
    { spacing: 0.000001 },
    { name: "SOLID" },
    { name: "Unregistered" },
  ])
    invalid(outline, { pattern });

  for (const extra of [
    { scale: 0 },
    { scale: 5e-7 },
    { scale: 1e-6 },
    { scale: -1 },
    { scale: null },
    { spacing: 2 },
    { crossed: false },
  ])
    invalid(outline, { pattern: { name: "ANSI31", ...extra } }, registered);
  invalid(
    [
      [0, 0],
      [1, 0],
      [1, 1000000],
    ],
    { pattern: { spacing: 1 } },
  );
  invalid(
    [
      [0, 0],
      [499999, 0],
      [499999, 500000],
    ],
    { pattern: { spacing: 1, crossed: true } },
  );
  invalid([circle], { pattern: { spacing: 0.000002 } });
  invalid(
    outline,
    { pattern: { name: "H", scale: 2 } },
    { name: "H", lines: [{ angle: 0, base: [0, 0], offset: [8e99, 1] }] },
  );
  invalid(outline, { pattern: { spacing: 1 }, gradient });

  for (const shade of [
    null,
    [],
    {},
    { ...gradient, name: "LINEAR" },
    { ...gradient, colors: [[0, 0, 0]] },
    {
      ...gradient,
      colors: [
        [0, 0, 0],
        [0, 0, 256],
      ],
    },
    { ...gradient, centered: 0 },
    { ...gradient, angle: "0" },
    { ...gradient, angle: -1e100 },
    { ...gradient, other: 1 },
    { ...gradient, color: [1, 2, 3] },
    { name: "linear", color: [0, 0, 0] },
    { name: "linear", color: [0, 0, 0], tint: -1e-20 },
    { name: "linear", color: [0, 0, 0], tint: 1.1 },
    { name: "linear", color: [0, 0.5, 0], tint: 1 },
  ])
    invalid(outline, { gradient: shade });

  for (const bad of [
    { ...registered, name: "Other" },
    { name: "ANSI31", lines: [null] },
    { name: "ANSI31", lines: [] },
  ])
    assert.equal(send(packet(outline, { pattern: { name: "ANSI31" } }, bad)), undefined);
}
