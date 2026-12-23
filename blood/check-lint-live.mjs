import assert from "node:assert/strict";
import { BUILT_IN_STANDARD, createDrawing, DrawingError, fromJSON, lint } from "../src/index.ts";
import { lintAPI } from "./lint.mjs";

function decode(read, value) {
  try {
    const output = read(value);
    assert.equal(output, value);

    return output;
  } catch (error) {
    if (!(error instanceof DrawingError)) throw error;

    return { message: error.message, diagnostics: error.diagnostics };
  }
}

function checkViews(check) {
  const standard = BUILT_IN_STANDARD;
  const d = createDrawing({ units: "ft", standard, recordCalls: true });
  const view = d.view("south", { scale: "1-8in-1ft" });
  const east = d.view("east", { scale: "1in-10ft" });
  d.layer("C-BLDG", () => d.ellipse([0, 0], [3, 0], 0.5, { view, id: "oval" }));
  d.layout("A-1", (sheet) =>
    d.layer("G-ANNO-NPLT", () =>
      sheet.viewport([1, 1], 4, 2, { view: east, twist: 45, center: [0, 0] }),
    ),
  );
  const drawing = d.build();
  const options = { standard };
  const found = check(drawing, options, "tsdraft_output");
  assert.ok(
    found.some(
      (issue) => issue.rule === "viewport-shows-other-view" && issue.id === "oval" && issue.call,
    ),
  );

  const outer = [
    [-100, -100],
    [100, -100],
    [100, 100],
    [-100, 100],
  ];

  const hole = {
    points: [
      [60, 0],
      [0, 60],
      [-60, 0],
      [0, -60],
    ],
    bulges: Array(4).fill(Math.tan(Math.PI / 8)),
  };

  const clip = [
    [-40, -40],
    [40, 40],
  ];

  const image = {
    kind: "image",
    at: [-50, -50],
    width: 100,
    height: 100,
    pixels: [250, 250],
    path: "a.png",
    clip,
  };

  const page = { kind: "underlay", at: [-50, -50], pageSize: [100, 100], path: "a.pdf", clip };

  const control = {
    kind: "spline",
    controlPoints: [
      [-80, 0],
      [0, 0],
      [80, 0],
    ],
    degree: 2,
    knots: [0, 0, 0, 1, 1, 1],
    weights: [1, 2, 1],
  };

  const entities = [
    { kind: "point", at: [0, 0] },
    { kind: "point", at: [50, 50] },
    { kind: "hatch", loops: [hole] },
    { kind: "hatch", loops: [{ points: outer }, hole] },
    { kind: "wipeout", points: outer },
    image,
    { ...image, invertClip: true },
    page,
    { ...page, invertClip: true },
    control,
    {
      kind: "spline",
      fitPoints: [
        [-80, 0],
        [0, 1],
        [80, 0],
      ],
    },
    {
      kind: "spline",
      fitPoints: [
        [80, 80],
        [100, 80],
        [100, 100],
      ],
      closed: true,
    },
  ].map((entity, i) => ({ ...entity, id: "part" + i, layer: "C-BLDG", view: "south" }));

  const issues = check({ ...drawing, entities }, options, "tsdraft_output");
  assert.deepEqual(
    issues.filter((d) => d.rule === "viewport-shows-other-view").map((d) => d.id),
    ["part0", "part2", "part4", "part5", "part7", "part9", "part10"],
  );
}

function checkNestedText(check, base) {
  const blocks = [
    {
      name: "B0",
      base: [0, 0],
      entities: [{ kind: "text", value: "tiny", at: [0, 0], height: 0.1, layer: "0", rotation: 0 }],
    },
  ];

  for (let i = 1; i <= 60; i++) {
    blocks.push({
      name: "B" + i,
      base: [0, 0],
      entities: [
        { kind: "insert", block: "B" + (i - 1), layer: "0", at: [0, 0], scale: [1e-6, 1e-6] },
      ],
    });
  }

  const insert = { kind: "insert", block: "B60", layer: "0", at: [0, 0] };
  const layouts = [{ name: "S", paper: "ANSI B", viewports: [], entities: [insert] }];

  const issues = check(
    { ...base, entities: [], blocks, layouts },
    { standard: BUILT_IN_STANDARD },
    "tsdraft_output",
  );

  assert.ok(
    issues.some((d) => d.rule === "height-below-standard" && d.message.includes("plots 0 ")),
  );
}

function checkStandards(check, drawing) {
  const base = BUILT_IN_STANDARD;

  // A supplied object must pass the same adoption checks as parsed JSON.
  // The ordinary drawing diagnostics retain their builder sites and order.
  for (const standard of [
    5,
    null,
    {},
    { hash: null, chain: [null], extends: base },
    { hash: "x", chain: [] },
    { ...base, hash: "stale" },
    { ...base, chain: [{ id: "old", version: "1" }] },
    { ...base, extends: base },
    { ...base, minTextHeight: 0.07 },
    { ...base, layers: 3 },
    { ...base, layers: { A: { color: "red", pen: false } } },
    { ...base, layers: { A: {} } },
    { ...base, layers: { A: { color: 1 }, a: { color: 2 } } },
    { ...base, minTextHeight: -1 },
    { ...base, fontFiles: ["../bad.ttf", "bad.txt"] },
  ]) {
    const found = check(drawing, { standard }, "tsdraft_output");
    assert.equal(found.at(-1).rule, "standard");
    assert.ok(found.some((d) => d.call));
    check(drawing, { standard, sheets: [], version: "R12" }, "tsdraft_output");
  }
}

export function checkLintLive(call) {
  const completed = [];

  const api = lintAPI((name, ...args) => {
    const bytes = call(name, ...args);

    if (bytes && (name === "tsdraft_model" || bytes.length !== 4)) completed.push(name);

    return bytes;
  });

  function check(drawing, options, symbol = "tsdraft_lint_input") {
    completed.length = 0;
    const actual = api.lint(drawing, options);
    assert.deepEqual(actual, lint(drawing, options));
    assert.deepEqual(completed, [symbol]);

    return actual;
  }

  function strict(drawing, symbol = "tsdraft_lint") {
    completed.length = 0;
    const actual = decode(api.fromJSON, drawing);
    assert.deepEqual(actual, decode(fromJSON, drawing));
    assert.deepEqual(completed, [symbol]);

    return actual;
  }

  const d = createDrawing({ recordCalls: true });
  d.line([0, 0], [4, 3], { id: "line" });
  const base = { ...d.build(), linetypes: undefined };
  const line = base.entities[0];
  const withEntity = (entity) => ({ ...base, entities: [entity] });
  check(base, { discipline: "civil" });
  assert.equal(strict(base), base);
  const invalid = { ...base, layers: [] };
  assert.ok(check(invalid).some((d) => d.call));
  assert.ok(strict(invalid).diagnostics.some((d) => d.call));
  strict(withEntity({ ...line, to: "bad" }), "tsdraft_model");
  strict({ ...base, format: 42 }, "tsdraft_model");

  const missing = withEntity({
    kind: "image",
    layer: "0",
    path: undefined,
    pixels: [1, 1],
    at: [0, 0],
    width: 1,
    height: 1,
  });

  check(missing);
  strict(missing, "tsdraft_model");
  const plain = Object.assign(Object.create(null), withEntity({ ...line, color: undefined }));
  check(plain);
  assert.equal(strict(plain), plain);
  const xrefs = Object.assign(Object.create(null), { Map: d.build() });
  check({ ...base, xrefs: [{ name: "Map", path: "a.dwg" }] }, { xrefs }, "tsdraft_output");

  // Omitting unknown keys, dictionary entries or bad coordinates could
  // turn an invalid drawing into a valid one. Leave the live value intact.
  const original = lintAPI(() => assert.fail("not representable"));

  for (const drawing of [
    withEntity({ ...line, width: undefined }),
    withEntity({ ...line, from: [NaN, 0] }),
    withEntity({ ...line, to: [Infinity, 0] }),
    withEntity({ ...line, to: [undefined, 0] }),
    withEntity({
      kind: "insert",
      block: "A",
      layer: "0",
      at: [0, 0],
      attributes: { A: undefined },
    }),
    { ...base, entities: new Array(1) },
    { ...base, layersExtra: undefined },
  ]) {
    assert.deepEqual(original.lint(drawing), lint(drawing));
    assert.deepEqual(decode(original.fromJSON, drawing), decode(fromJSON, drawing));
  }

  function observe(read) {
    const log = [];

    const proxy = new Proxy(line, {
      get(target, name) {
        log.push(name);

        return target[name];
      },
      ownKeys(target) {
        log.push("keys");

        return Reflect.ownKeys(target);
      },
      getOwnPropertyDescriptor(target, name) {
        log.push("descriptor");

        return Object.getOwnPropertyDescriptor(target, name);
      },
    });

    const getter = {
      ...line,
      get color() {
        log.push("color");

        return 7;
      },
    };

    const result = read({ ...base, entities: [proxy, getter] });

    return { log, result };
  }

  assert.deepEqual(observe(original.lint), observe(lint));
  assert.deepEqual(
    observe((d) => decode(original.fromJSON, d)),
    observe((d) => decode(fromJSON, d)),
  );

  // The two lists are different, even though both diagnostics name B.
  const other = createDrawing({ recordCalls: true });
  other.line([1, 1], [2, 2]);

  const blocks = [base, other.build()].map(({ entities }) => ({
    name: "B",
    base: [0, 0],
    entities,
  }));

  const repeated = { ...invalid, entities: [], blocks };
  assert.deepEqual(api.lint(repeated), lint(repeated));
  assert.deepEqual(decode(api.fromJSON, repeated), decode(fromJSON, repeated));

  checkStandards(check, invalid);
  checkNestedText(check, base);
  checkViews(check);
}
