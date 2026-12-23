import assert from "node:assert/strict";
import kitchen from "../examples/outdoor-kitchen.ts";
import permit from "../examples/plan-set/set.ts";
import site from "../examples/site-plan.ts";
import { createDrawing } from "../src/drawing.ts";
import { toDXF } from "../src/dxf.ts";
import { DrawingError } from "../src/lint.ts";
import { toDXFR2018 } from "./dxf-r2018.mjs";

const square = [
  [0, 0],
  [4, 0],
  [4, 3],
  [0, 3],
];

// One of each kind of entity Blood writes, with and without each optional field.
const common = [
  { kind: "line", layer: "0", from: [-0, -0.0000004], to: [0.1 + 0.2, -1.2345675] },
  {
    kind: "line",
    layer: "WALL-É",
    id: "Door-1.A_b",
    from: [1e21, -9.999999999999998e99],
    to: [4503599627.370495, 5e9 + 0.1],
    linetype: "DASHED",
    lineweight: 0.25,
    linetypeScale: 0.5,
    color: [12, 200, 255],
    transparency: 50,
  },
  { kind: "polyline", layer: "0", points: square.slice(0, 2), closed: false },
  {
    kind: "polyline",
    layer: "0",
    points: square,
    closed: true,
    bulges: [0, 0.0000004, -0.5, 1],
    linetypeGeneration: true,
    width: 0.125,
    color: "ByBlock",
    lineweight: "ByBlock",
  },
  {
    kind: "polyline",
    layer: "0",
    points: square.slice(0, 3),
    closed: false,
    bulges: [1, 0],
    widths: [
      [0, 0.5],
      [0.5, 0],
    ],
    lineweight: "Default",
    transparency: "ByBlock",
  },
  { kind: "circle", layer: "0", center: [1, 2], radius: 0.000001, color: 7, linetype: "ByLayer" },
  { kind: "arc", layer: "0", center: [0, 0], radius: 5, startAngle: 359.9999999, endAngle: 90 },
  { kind: "arc", layer: "0", center: [0, 0], radius: 5, startAngle: 12.3456785, endAngle: 359.5 },
  { kind: "point", layer: "0", at: [3, 4] },
  { kind: "point", layer: "0", at: [3, 4], rotation: 30.25 },
  { kind: "point", layer: "0", at: [3, 4], rotation: 359.9999994 },
  { kind: "point", layer: "0", at: [3, 4], rotation: 0.0000004 },
  { kind: "text", layer: "0", at: [1, 2], height: 0.25, value: "", rotation: 0 },
  {
    kind: "text",
    layer: "WALL-É",
    at: [1, 2],
    height: 0.25,
    value: "Ø 25 – 微 x^2 \\U+00E9 \\m+11234 \\M+61234 \\u+00 \\",
    rotation: 0.0000001,
    style: "lean",
    align: "right",
    valign: "top",
  },
  { kind: "text", layer: "0", at: [1, 2], height: 1, value: "M", rotation: 45, align: "middle" },
  { kind: "text", layer: "0", at: [1, 2], height: 1, value: "V", rotation: 0, valign: "bottom" },
  { kind: "insert", layer: "0", block: "PLAIN", at: [5, 6] },
  {
    kind: "insert",
    layer: "WALL-É",
    id: "Tag-9",
    block: "tag",
    at: [5, 6],
    scale: [-2, 2],
    rotation: 30,
    attributes: { NO: "7^", "Ñ/B": "é" },
    color: 3,
  },
  { kind: "insert", layer: "0", block: "TAG", at: [7, 8], scale: [1, 3] },
  { kind: "ellipse", layer: "0", center: [1, 1], majorAxis: [3, 1], ratio: 0.5 },
  {
    kind: "ellipse",
    layer: "0",
    center: [1, 1],
    majorAxis: [3, 0],
    ratio: 0.25,
    startParameter: 270,
    endParameter: 45,
  },
  { kind: "paragraph", layer: "0", at: [0, 0], height: 0.2, value: "One\\PTwo\tx^2", rotation: 0 },
  {
    kind: "paragraph",
    layer: "0",
    at: [0, 9],
    height: 0.2,
    value: "Turned é",
    rotation: 33,
    width: 4,
    style: "LEAN",
    align: "right",
    valign: "bottom",
    lineSpacing: 1.5,
    lineSpacingStyle: "exactly",
    mask: { color: 9, offsetFactor: 1.25 },
  },
  {
    kind: "paragraph",
    layer: "0",
    at: [9, 9],
    height: 0.2,
    value: "m",
    rotation: 0,
    mask: true,
  },
  { kind: "hatch", layer: "0", loops: [{ points: square }] },
  {
    kind: "hatch",
    layer: "0",
    loops: [{ points: square, bulges: [0, 0.5, 0, 0] }, { points: square.slice(0, 3) }],
    pattern: { spacing: 0.5, angle: 45, crossed: true, origin: [0.1, 0.2] },
  },
  {
    kind: "hatch",
    layer: "0",
    loops: [{ points: square }],
    pattern: { name: "brick", scale: 2, angle: 15 },
  },
];

function sampleDrawing() {
  const empty = createDrawing({ units: "ft" }).build();

  return {
    ...empty,
    layers: [...empty.layers, { name: "WALL-É", color: 3 }],
    linetypes: [{ name: "DASHED", description: "_ _", pattern: [0.5, -0.25] }],
    patterns: [
      {
        name: "BRICK",
        lines: [
          { angle: 0, base: [0, 0], offset: [0, 0.25] },
          { angle: 90, base: [0, 0], offset: [0.25, 0.25], dashes: [0.25, -0.25, 0] },
        ],
      },
    ],
    textStyles: [{ name: "LEAN", font: "Arial", widthFactor: 0.8, obliqueAngle: 10 }],
    blocks: [
      { name: "PLAIN", entities: [common[0], common[2]] },
      {
        name: "TAG",
        base: [1, 0],
        entities: [{ kind: "circle", layer: "0", center: [0, 0], radius: 1 }],
        attributes: [
          { tag: "NO", value: "1", layer: "0", at: [0, 0], height: 0.5, rotation: 0 },
          {
            tag: "Ñ/B",
            value: "x",
            layer: "WALL-É",
            at: [1, 0],
            height: 0.5,
            rotation: 10,
            style: "LEAN",
            align: "center",
            valign: "middle",
          },
        ],
      },
      {
        name: "NOTE",
        entities: [],
        attributes: [
          {
            kind: "paragraph",
            tag: "N",
            value: "a\\Pb",
            layer: "0",
            at: [0, 0],
            height: 1,
            rotation: 0,
          },
        ],
      },
    ],
    entities: common,
  };
}

// The entities TypeScript keeps, each of which ends a run and may count handles.
const kept = [
  { kind: "insert", layer: "0", block: "NOTE", at: [1, 1] },
  { kind: "wipeout", layer: "0", points: square },
  {
    kind: "spline",
    layer: "0",
    fitPoints: [
      [0, 0],
      [1, 2],
      [3, 1],
    ],
  },
  {
    kind: "paragraph",
    layer: "0",
    at: [0, 0],
    height: 0.2,
    value: "one two three four",
    rotation: 0,
    width: 1,
    columns: { count: 2, height: 1 },
  },
  {
    kind: "hatch",
    layer: "0",
    loops: [{ points: square }],
    gradient: {
      name: "linear",
      colors: [
        [255, 0, 0],
        [0, 0, 255],
      ],
    },
  },
];

/** The runs and the entities of the first run that the adapter hands to Blood. */
function packed(drawing) {
  const stop = new Error("packed");
  let seen;
  assert.throws(
    () =>
      toDXFR2018(drawing, {}, (symbol, input) => {
        assert.equal(symbol, "tsdraft_dxf_r2018");
        seen = new DataView(input.buffer, input.byteOffset, input.length);

        throw stop;
      }),
    (error) => error === stop,
  );

  return {
    runs: seen.getUint32(4, true),
    first: seen.getUint32(17 + 8 * seen.getUint32(0, true), true),
  };
}

export function checkDXFR2018(engine) {
  function check(drawing, options) {
    const actual = engine.toDXF(drawing, options);
    const expected = toDXF(drawing, options);

    if (actual === expected) return;
    // A whole file is too long for a readable difference.
    const [a, b] = [actual.split("\r\n"), expected.split("\r\n")];
    const at = b.findIndex((line, i) => line !== a[i]);
    assert.deepEqual(a.slice(Math.max(0, at - 12), at + 8), b.slice(Math.max(0, at - 12), at + 8));
    assert.equal(a.length, b.length);
  }

  function reject(drawing, options) {
    let expected;
    assert.throws(
      () => toDXF(drawing, options),
      (error) => {
        expected = error;

        return true;
      },
    );
    assert.throws(
      () => engine.toDXF(drawing, options),
      (error) => {
        assert.equal(error.constructor, expected.constructor);
        assert.equal(error.message, expected.message);
        assert.deepEqual(error.diagnostics, expected.diagnostics);

        return true;
      },
    );
  }

  const sample = sampleDrawing();

  const plain = {
    ...sample,
    blocks: undefined,
    entities: common.filter((e) => e.kind !== "insert"),
  };

  delete plain.blocks;
  const { entities } = plain;
  assert.deepEqual(packed(plain), { runs: 1, first: entities.length });
  // The three blocks hold two runs, and model space one.
  assert.deepEqual(packed(sample), { runs: 3, first: 2 });
  check(plain);
  check(sample);
  check(sample, { version: "R2018" });

  // Each kind alone, then with an entity of TypeScript's on both sides.
  for (const entity of common) check({ ...sample, entities: [entity] });
  check({ ...sample, entities: common.flatMap((e, i) => [e, kept[i % kept.length]]) });
  check({ ...sample, entities: kept });

  const empty = createDrawing().build();
  check(empty);

  const sheet = createDrawing();
  sheet.line([0, 0], [10, 10]);

  for (const name of ["A-1", "A-2"]) {
    sheet.layout(name, { paper: "ARCH D" }, () => {
      sheet.line([1, 1], [2, 2]);
      sheet.text([3, 3], name, { height: 0.25 });
    });
  }

  const sheets = sheet.build();
  check(sheets);
  check({
    ...sample,
    layouts: sheets.layouts.map((layout, i) => ({
      ...layout,
      entities: [...common, ...kept].map((e) => (e.id ? { ...e, id: e.id + i } : e)),
    })),
  });

  // Where a value is cut into groups of 250, by its escaped length in UTF-16 units.
  for (const [i, unit] of ["a", "^", "\t", "é", "微 ", "x^", "\\U+00E9"].entries()) {
    for (let length = 240; length <= 254; length++) {
      const value = "b".repeat(length) + unit.repeat(260 + i);
      check({ ...sample, entities: [{ ...common.find((e) => e.kind === "paragraph"), value }] });
    }
  }

  // Ties at half a millionth, both sides of them, and every size of number.
  const numbers = [
    0,
    1e-7,
    5e-7,
    2 ** 52 / 1e6,
    2 ** 52 / 1e6 - 2 ** -20,
    2 ** 33 + 0.1,
    1e16,
    1e99,
  ];

  let state = 1;

  for (let i = 0; i < 20_000; i++) {
    state = (state * 48271) % 2147483647;
    const whole = state % 10 ** (i % 10);
    numbers.push(whole + 0.0000005 * (state % 2001), (whole + state / 2 ** 31) * 10 ** (i % 5));
  }

  const points = numbers.map((n, i) => [n, -numbers[numbers.length - 1 - i]]);
  check({ ...empty, entities: [{ kind: "polyline", layer: "0", points, closed: false }] });

  const ids = Array.from({ length: 2000 }, (_, i) => ({
    ...common[0],
    id: "Id_" + (i * 7919).toString(36) + "-" + "Z".repeat(i % 50),
  }));

  check({ ...empty, entities: ids });

  // The longest groups must fit the space the adapter asks for.
  const longest = [-1.234567890123456e98, -9.999999999999998e98];

  for (const entity of common) {
    const wide = { ...entity };

    for (const key of ["at", "from", "to", "center"]) if (key in wide) wide[key] = longest;

    if (wide.points) wide.points = wide.points.map(([x], i) => [longest[i % 2] * (1 + x), x]);
    const wideDrawing = { ...plain, entities: Array(50).fill({ ...wide, id: undefined }) };

    for (const e of wideDrawing.entities) delete e.id;

    if (entity.kind !== "insert") check(wideDrawing);
  }

  for (const [name, drawing] of Object.entries({ site, kitchen, permit })) {
    check(drawing);
    console.log("Matched R2018 DXF for " + name);
  }

  // A call must not write over a string returned before it.
  const before = engine.toDXF(sample);
  engine.toDXF(sheets);
  assert.equal(before, toDXF(sample));

  assert.throws(
    () =>
      toDXFR2018(sample, {}, () => {
        throw new RangeError("refused");
      }),
    RangeError,
  );
  reject(null);
  reject(undefined);
  reject({ ...empty, dxf: "R13" });
  reject(empty, { version: "R13" });
  reject(empty, null);
  reject({ ...empty, layers: [] });
  reject({ ...empty, entities: [null, { kind: "line", layer: "0" }] });
  reject({ ...empty, entities: [{ kind: "blob", layer: "0" }] });

  // Each required field gone or of another type, and each number out of range.
  for (const entity of common) {
    for (const key of Object.keys(entity)) {
      for (const value of [undefined, null, {}, NaN, Infinity, 1e100, "a\r\n0", "\ud800", []]) {
        const broken = { ...sample, entities: [common[0], { ...entity, [key]: value }] };
        let valid = true;

        try {
          toDXF(broken);
        } catch {
          valid = false;
        }

        if (valid) check(broken);
        else reject(broken);
      }
    }
  }

  // Repeating a long value exhausts lint's budget with only a check-capped warning.
  const long = { ...common.find((e) => e.kind === "text"), value: "x".repeat(32_000) };
  const capped = { ...empty, entities: Array(520).fill(long) };
  assert.throws(() => toDXF(capped), DrawingError);
  reject(capped);
}
