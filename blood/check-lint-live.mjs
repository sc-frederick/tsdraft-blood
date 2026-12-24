import assert from "node:assert/strict";
import {
  BUILT_IN_STANDARD,
  createDrawing,
  defineStandard,
  DrawingError,
  fromJSON,
  lint,
  lintDWG,
} from "../src/index.ts";
import { malformed } from "./check-lint-input.mjs";
import { lintAPI, located } from "./lint.mjs";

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

function checkLeaderScale(check) {
  const standard = defineStandard({
    id: "notes",
    version: "1",
    extends: BUILT_IN_STANDARD,
    leaderStyles: { notes: { role: "note", arrowSize: 0.125, landing: 0.125, gap: 0.0625 } },
    defaultLeaderStyle: "notes",
  });

  const d = createDrawing({ standard, units: "ft" });
  const plan = d.view("plan", { scale: "1in-10ft" });
  d.layer("C-ANNO-TEXT", () => d.leader("NOTE", { view: plan, at: [10, 10], to: [5, 5] }));
  const notes = d.build();

  // Only the leaders were copied. Neither their layer nor the text
  // style of the leader style exists in this receiving drawing.
  for (const scale of ["1in-10ft", "1in-20ft"]) {
    const showing = createDrawing({ standard, units: "ft" });
    const view = showing.view("plan", { scale });
    showing.layout("A-101", (s) => s.viewport([1, 1], 10, 10, { view, center: [10, 10] }));

    const drawing = {
      ...showing.build(),
      leaderStyles: notes.leaderStyles,
      entities: notes.entities,
    };

    const found = check(drawing, { standard }, "tsdraft_output");
    assert.equal(
      found.some((d) => d.rule === "leader-off-scale"),
      scale === "1in-20ft",
    );
  }
}

function checkRings(check) {
  function attached(name) {
    return createDrawing()
      .xref(name, name + ".dwg", { attach: true })
      .insert(name, [0, 0])
      .build();
  }

  const sheet = attached("MODEL");
  const model = { drawing: attached("BASE"), xrefs: {} };
  model.xrefs.BASE = { drawing: attached("MODEL"), xrefs: { MODEL: model } };
  const issues = check(sheet, { xrefs: { MODEL: model } }, "tsdraft_output");
  assert.match(issues[0].message, /a circular reference/);
  assert.equal(model.xrefs.BASE.xrefs.MODEL, model);
  // The last edge is an overlay, so the circularity is never reached.
  model.xrefs.BASE.drawing = createDrawing()
    .xref("MODEL", "model.dwg")
    .insert("MODEL", [0, 0])
    .build();
  const overlay = check(sheet, { xrefs: { MODEL: model } }, "tsdraft_output");
  assert.match(overlay[0].message, /an overlay/);
}

function checkSharedLists(check, strict) {
  const d = createDrawing({ units: "in" });
  d.leaderStyle({ name: "NOTES", textHeight: 0.1, arrowSize: 0.12, landing: 0.2, gap: 0.05 });
  d.leader("A", { style: "NOTES", at: [1, 1], to: [0, 0] });
  const drawing = d.build();
  const leader = drawing.entities[0];
  const shared = { ...drawing, entities: [leader, { ...leader, at: [2, 2] }] };
  check(shared);
  check(shared, { version: "R2018" }, "tsdraft_output");
  strict(shared);

  // Preserve the live work budget for a costly repeated list.
  const points = Array.from({ length: 128 }, (_, i) => [i, 0]);
  const poly = { kind: "polyline", layer: "0", points, closed: false };
  const large = { ...drawing, entities: [poly, poly] };
  const original = lintAPI(() => assert.fail("shared work must stay live"));
  assert.deepEqual(original.lint(large), lint(large));
  assert.deepEqual(decode(original.fromJSON, large), decode(fromJSON, large));
}

// Reports of Blood that TypeScript has to give, and one that a wrong match spoiled.
function checkDoubtful(api) {
  const layers = [{ name: "0", color: 7 }];
  const line = { kind: "line", layer: "0", from: [0, 0], to: [1, 1] };
  const base = { format: 0, units: "in", dxf: "R2018", layers, entities: [line] };

  function same(drawing, options) {
    assert.deepEqual(api.lint(drawing, options), lint(drawing, options));
    assert.deepEqual(api.lintDWG(drawing), lintDWG(drawing));
    const json = JSON.stringify(drawing);
    assert.deepEqual(api.lintJSON(json, options), lint(JSON.parse(json), options));
    assert.deepEqual(api.lintDWGJSON(json), lintDWG(JSON.parse(json)));
  }

  // A broken record is reported once, however many places hold it.
  const broken = { ...line, to: [1, "1"] };
  same({ ...base, entities: [broken, broken] });
  const list = [broken];
  same({ ...base, blocks: ["A", "B"].map((name) => ({ name, base: [0, 0], entities: list })) });

  // Nothing is measured past 1e100.
  const view = { layer: "0", corner: [1, 1], width: 4, height: 4, center: [0, 0], ratio: 1 };
  const layouts = [{ name: "S", paper: "ANSI B", entities: [], viewports: [{ ...view, id: "a" }] }];
  const spline = { kind: "spline", layer: "0", degree: 1, knots: [0, 0, 1, 1], view: "b" };
  spline.controlPoints = [
    [0, 0],
    [1e100, 0],
  ];
  same({ ...base, entities: [line, spline], layouts }, { standard: BUILT_IN_STANDARD });

  // A view is not empty when nobody knows where the only entity is.
  same({ ...base, entities: [{ kind: "wipeout", layer: "0" }], layouts });

  // An xref with no name is not the title block of a standard, which has a block and no xref.
  const block = { ...base, entities: [], blocks: [{ name: "B", base: [0, 0], entities: [line] }] };

  const standard = defineStandard({
    id: "titled",
    version: "1",
    paperUnits: "in",
    minTextHeight: 0.05,
    layers: { T: { color: 1 } },
    textRoles: {},
    titleBlocks: {
      sheet: {
        paper: "ANSI B",
        block,
        blockName: "B",
        layer: "T",
        drawingArea: [1, 1, 10, 10],
        fields: {},
      },
    },
    sheetFormats: { b: { paper: "ANSI B", titleBlock: "sheet" } },
  });

  same({ ...base, xrefs: [{ name: "", path: "a.dwg" }] }, { standard });
}

function checkLiveArrays(check) {
  const d = createDrawing({ recordCalls: true });
  d.line([0, 0], [1, 1]);
  const base = d.build();

  function sparse(...prefix) {
    const hole = prefix.length;
    prefix.length = 0xffffffff;
    Object.defineProperty(prefix, hole + 1, {
      get() {
        return assert.fail("lint read past a missing slot");
      },
    });

    return prefix;
  }

  const styles = sparse({ name: "Notes", textHeight: 1 });
  const found = check({ ...base, tableStyles: styles });
  assert.equal(found[0].item, "tableStyles");
  assert.equal(styles.length, 0xffffffff);
  const bad = { ...base, entities: sparse(), layers: sparse() };
  check(bad);
  check(bad, { standard: BUILT_IN_STANDARD });
  const sheet = createDrawing({ units: "in" });
  sheet.layout("A-1", { paper: "ANSI B" }, (s) =>
    s.viewport([1, 1], 4, 2, { center: [0, 0], ratio: 1 }),
  );
  check({ ...sheet.build(), entities: sparse() });
  check({ ...base, blocks: [{ name: "B", entities: sparse(), attributes: sparse() }] });

  check({
    ...base,
    layouts: [{ name: "S", paper: "ANSI B", entities: sparse(), viewports: sparse() }],
  });

  const image = {
    kind: "image",
    layer: "0",
    at: [0, 0],
    height: 1,
    width: 1,
    pixels: [4, 4],
    path: "a.png",
  };

  for (const change of [
    { clip: new Array(2) },
    {
      clip: Object.assign(
        [
          [1, 1],
          [2, 2],
        ],
        { map: null },
      ),
    },
    { pixels: Object.assign([4, 4], { [Symbol.iterator]: null }) },
  ]) {
    check({ ...base, entities: [{ ...image, ...change }] });
  }

  const points = [
    [0, 0],
    [1, 0],
    [1, 1],
  ];

  const hatch = { kind: "hatch", layer: "0", loops: [{ points }] };

  for (const entity of [
    { ...hatch, loops: sparse() },
    { ...hatch, loops: [{ points: sparse() }] },
    { kind: "polyline", layer: "0", points: sparse([0, 0]), closed: false },
    { kind: "wipeout", layer: "0", points: sparse() },
    { ...hatch, gradient: { name: "linear", angle: NaN, color: [1, 2, 3], tint: 0 } },
    { ...hatch, pattern: { spacing: 1, origin: [0, Infinity] } },
    {
      kind: "polyline",
      layer: "0",
      points: [
        [1e100, 0],
        [0, NaN],
      ],
      closed: false,
    },
  ]) {
    check({ ...base, entities: [entity] });
  }

  const line = { angle: Infinity, base: [0, 0], offset: [0, 1] };
  check({ ...base, patterns: [{ name: "dots", lines: [line] }] });
}

function checkExceptional(check) {
  const d = createDrawing({ recordCalls: true });
  d.layout("S", { paper: "ANSI B" }, () => {
    d.image("a.png", [1, 1], { pixels: [4, 4], width: 2 });
    d.text([0, 0], "NOTE", { height: 1 });
  });
  const drawing = d.build();
  const entities = drawing.layouts[0].entities;
  const [image, text] = entities;
  const page = { kind: "underlay", layer: "0", path: "a.pdf", at: [1, 1], pageSize: [4, 4] };
  const position = ["at", "rotation"];
  const file = [...position, "path", "invertClip", "clip"];

  const cases = [
    [image, [...file, "width", "height", "pixels", "transparent"]],
    [page, [...file, "pageSize", "page", "monochrome", "on"]],
    [text, [...position, "height"]],
  ];

  let count = 0;

  for (const [entity, fields] of cases) {
    for (const key of fields) {
      for (const value of [
        NaN,
        Infinity,
        -Infinity,
        [NaN, 1],
        [undefined, 1],
        [
          [0, 0],
          [Infinity, 1],
        ],
        [undefined, [1, 1]],
        [new Array(2), [1, 1]],
        ...(key === "clip" ? [] : [new Array(2)]),
      ]) {
        entities[0] = { ...entity, [key]: value };
        const before = Object.getOwnPropertyDescriptors(entities[0]);
        const issues = check(drawing);
        assert.ok(issues.some((issue) => issue.call));
        assert.equal(entities[0][key], value);
        assert.deepEqual(Object.getOwnPropertyDescriptors(entities[0]), before);
        count++;
      }
    }
  }

  entities[0] = { ...image, width: NaN, pixels: [Infinity, 1] };
  entities[1] = { ...text, height: -Infinity };
  const issues = check(drawing);
  assert.notEqual(issues[0].call.line, issues.at(-1).call.line);
  assert.ok(issues.every((issue) => issue.item === undefined));
  // A live-only representation never authorizes strict input or a DWG.
  const fallback = lintAPI(() => assert.fail("not representable"));
  assert.deepEqual(decode(fallback.fromJSON, drawing), decode(fromJSON, drawing));
  assert.deepEqual(fallback.lintDWG(drawing), lintDWG(drawing));

  // The same list may be safe at one occurrence but not another.
  const sparse = new Array(2);
  const shared = [NaN, 1];

  for (const pair of [
    [
      { ...image, pixels: sparse },
      { ...image, clip: sparse },
    ],
    [
      { ...image, at: shared },
      { kind: "line", layer: "0", from: shared, to: [0, 1] },
    ],
    [{ ...image, pixels: Object.assign([NaN, 1], { extra: 1 }) }, text],
    [{ ...image, width: NaN, misspelled: undefined }, text],
  ]) {
    [entities[0], entities[1]] = pair;
    assert.deepEqual(fallback.lint(drawing), lint(drawing));
  }

  console.log("Matched " + (count + 1) + " exceptional live drawings directly in Blood.");
}

export function checkLintLive(call) {
  const completed = [];
  const decoder = new TextDecoder();
  let report;

  const api = lintAPI((name, ...args) => {
    const bytes = call(name, ...args);

    if (bytes && (name === "tsdraft_model" || bytes.length !== 4)) {
      completed.push(name);
      report = bytes;
    }

    return bytes;
  });

  function check(drawing, options, symbol = "tsdraft_lint_input") {
    completed.length = 0;
    const actual = api.lint(drawing, options);
    const expected = lint(drawing, options);
    assert.deepEqual(completed, [symbol]);
    // A completed export can still be declined for ambiguous call sites.
    // Check its located report independently of the public fallback.
    assert.deepEqual(located(drawing, JSON.parse(decoder.decode(report)), true), expected);
    assert.deepEqual(actual, expected);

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

  const optional = {
    ...base,
    layers: base.layers.map((layer) => ({ ...layer, frozen: undefined })),
    textStyles: [{ name: "BODY", font: "Arial", obliqueAngle: undefined }],
    blocks: [{ name: "A", entities: [], attributes: undefined }],
    entities: [
      {
        kind: "hatch",
        layer: "0",
        loops: [
          {
            points: [
              [0, 0],
              [2, 0],
              [0, 2],
            ],
          },
        ],
        pattern: undefined,
      },
    ],
  };

  check(optional);
  assert.equal(strict(optional), optional);
  assert.ok(Object.hasOwn(optional.entities[0], "pattern"));
  check(base, { discipline: "civil" });
  assert.equal(strict(base), base);
  const invalid = { ...base, layers: [] };
  assert.ok(check(invalid).some((d) => d.call));
  assert.ok(strict(invalid).diagnostics.some((d) => d.call));
  strict(withEntity({ ...line, to: "bad" }), "tsdraft_model");
  strict({ ...base, format: 42 }, "tsdraft_model");

  for (const text of ["{", "[1,]", '{"invalid":}', ""]) {
    completed.length = 0;
    assert.deepEqual(decode(api.fromJSON, text), decode(fromJSON, text));
    assert.deepEqual(completed, []);
  }

  function dwg(drawing) {
    completed.length = 0;
    const actual = api.lintDWG(drawing);
    assert.deepEqual(actual, lintDWG(drawing));
    assert.deepEqual(completed, ["tsdraft_lint_dwg"]);

    return actual;
  }

  dwg(base);
  assert.ok(dwg(invalid).some((d) => d.call));
  dwg({ ...base, dxf: "R12", entities: [{ ...line, to: "bad" }] });

  const long = createDrawing({ recordCalls: true })
    .text([0, 0], "x".repeat(65535), { height: 1 })
    .build();

  const refusals = dwg(long);
  assert.ok(refusals.length && refusals.every((d) => !d.call));

  for (const value of malformed()) dwg(value);
  checkExceptional(check);
  checkLiveArrays(check);
  checkSharedLists(check, strict);
  checkDoubtful(api);
  checkRings(check);
  checkLeaderScale(check);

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
  const sparse = { ...base, entities: new Array(1) };
  assert.deepEqual(decode(original.fromJSON, sparse), decode(fromJSON, sparse));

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
    { ...base, layersExtra: undefined },
  ]) {
    assert.deepEqual(original.lint(drawing), lint(drawing));
    assert.deepEqual(decode(original.fromJSON, drawing), decode(fromJSON, drawing));
  }

  function observe(read, exceptional = false) {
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

    const first = { ...missing.entities[0], width: NaN };

    const result = read({
      ...base,
      entities: exceptional ? [first, proxy, getter] : [proxy, getter],
    });

    return { log, result };
  }

  assert.deepEqual(observe(original.lint), observe(lint));
  assert.deepEqual(observe(original.lint, true), observe(lint, true));
  assert.deepEqual(observe(original.lintDWG), observe(lintDWG));
  assert.deepEqual(
    observe((d) => decode(original.fromJSON, d)),
    observe((d) => decode(fromJSON, d)),
  );

  const tags = createDrawing({ recordCalls: true });
  tags.block("TAG", {}, () => {
    tags.attribute("A", [0, 0]);
    tags.attribute("B", [1, 0]);
    tags.attribute("C", [2, 0]);
  });
  const duplicates = tags.build();
  const definitions = duplicates.blocks[0].attributes;
  definitions[1].tag = definitions[2].tag = "A";
  const issues = check(duplicates);
  const repeatedTags = issues.filter((d) => d.rule === "duplicate-attribute");
  assert.equal(repeatedTags.length, 2);
  assert.notEqual(repeatedTags[0].call.line, repeatedTags[1].call.line);
  const withoutCalls = structuredClone(issues);

  for (const item of withoutCalls) delete item.call;
  assert.deepEqual(located(duplicates, withoutCalls, true), issues);
  strict(duplicates);
  dwg(duplicates);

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
