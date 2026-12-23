import assert from "node:assert/strict";
import * as reference from "../src/index.ts";
import { partAPI } from "./part-api.mjs";
import { requestBytes } from "./response.mjs";

// Run once with each engine. Check the successful byte replies so that
// accidental host fallbacks cannot pass a differential.
export function checkPartAPI(call) {
  let hits = 0;
  let last = 0;

  const api = partAPI((name, input, ...args) => {
    assert.equal(name, "tsdraft_part");
    const data = call(name, input, ...args);

    if (data && data.length !== 4) hits++;
    last = input.length;

    return data;
  });

  function viaBlood(label, fn) {
    const before = hits;
    const result = fn();
    assert.equal(hits, before + 1, label + " must run in Blood");

    return result;
  }

  function same(name, value) {
    const actual = viaBlood(name, () => api[name](value));
    assert.deepStrictEqual(actual, reference[name](value), name);

    return actual;
  }

  for (const h of ["0000", "000aBc", "F", "000A0000", "FFFFFFFFFFFFFFFF", "abcxyz", ""])
    same("canonicalHandle", h);

  for (const text of ["", "<>", "<>\\X", "\\Xbelow", "A\\XB\\XC", "a\\\\X", "a\\\\\\X", "\\😀\\X↔"])
    same("dimensionTextParts", text);

  for (const value of [
    0,
    -0,
    Math.PI / 2,
    2 * Math.PI,
    -5.0637,
    1e-230,
    Number.MIN_VALUE,
    1e200,
    0.1234567890123456,
  ])
    same("gradientDegrees", value);

  for (const raw of [0xc0000000, 0xc1000000, 0xc2fedcba, 0xc30000ff, 0xc4123456]) {
    same("readColor", raw);
    same("readColor", raw | 0);
  }

  for (const bits of [0, 42.5, -2147483649, 4294967296]) same("readColor", bits);

  for (const bits of [
    undefined,
    0,
    1,
    0x01001234,
    0x020000ff,
    0x02000020,
    0x102000077,
    -1,
    0x2000001 + 0.5,
  ])
    same("readAlpha", bits);

  for (const value of [undefined, "ByBlock", "ByLayer", 0, 1, 20, 50, 90])
    same("storedTransparency", value);

  for (const values of [
    [],
    ["1", "E", "x", "000ff", "01"],
    ["1", "E", "x", "000ff", "01", "extra"],
    ["1", "", "a", "12", "hash"],
    [1, undefined, {}, 255, null],
    ["1", "e", "id", undefined, "hash"],
    ["1", "e", "id", 2, "hash"],
    ["1", "e", "a", "00G", "hash"],
  ])
    same("markOf", values);
  same("ownBlocks", undefined);
  const set = same("ownBlocks", ["000a", "00B", "A", "000", "ff", "00F"]);
  assert.deepStrictEqual([...set], ["A", "B", "0", "FF", "F"]);

  const view = { viewCenter: [50, 50], width: 10, viewHeight: 8, ratio: 1, twist: 0 };

  for (const twist of [0, 30, 45, 90, 360, -123.456]) same("viewportWindow", { ...view, twist });
  same("viewportWindow", { ...view, ratio: 0 });
  const field = (code, evaluation = 63) => ({ code, evaluation, value: "saved" });

  const parts = [
    field("\\AcVar ctab"),
    field('\\AcVar Filename \\f "%tc1%fn2"'),
    field("\\AcDiesel  $( getvar, ctab )"),
    field("\\AcDiesel $(substr,$(getvar, ctab),1)"),
    field("\\AcDiesel $(get var, ctab)"),
    field("\\AcVar\u00a0ctab"),
    field("\\AcVar Date", 32),
    field("\\AcVar ctab", 32),
    field("x".repeat(4097)),
  ];

  const label = {
    kind: "mtext",
    layer: "0",
    height: 0.5,
    style: "Standard",
    at: [0, 50],
    rotation: 0,
    width: 0,
    lineSpacing: 1,
    lineSpacingStyle: "at-least",
    attachment: 1,
    value: "Title",
    handle: "000a",
  };

  const note = { ...label, fieldText: { template: "", parts } };
  const line = { kind: "line", layer: "0", from: [0, 0], to: [10, 4] };

  const block = (name, entities) => ({
    name,
    base: [0, 0],
    attributeDefinitions: [],
    entities,
    other: {},
  });

  const insert = (name, at) => ({
    kind: "insert",
    layer: "0",
    block: name,
    scale: [1, 1],
    rotation: 0,
    at,
    tags: {},
  });

  const read = {
    layouts: [
      { name: "Sheet A", viewports: [view], entities: [{ ...note, handle: "b" }] },
      { name: "B", viewports: [] },
    ],
    model: { entities: [note] },
    textStyles: [{ name: "Standard", widthFactor: 1 }],
    dimensionStyles: [{ name: "NOTE", annotative: true, arrowSize: 0.125 }],
    blocks: [
      block("BOX", [line]),
      block("NEST", [insert("BOX", [5, 0])]),
      block("LOOP", [insert("LOOP", [0, 0])]),
      block("*D1", [line]),
      block("LABEL", [{ ...note, handle: "00C" }]),
    ],
  };

  const reach = same("fieldReachOf", read);
  assert.deepStrictEqual(
    [...reach],
    [
      ["A", 5],
      ["B", 5],
      ["C", 5],
    ],
  );

  const repeated = { ...note, fieldText: { parts: Array(70).fill(field("\\AcVar ctab")) } };
  const budgeted = same("fieldReachOf", { ...read, model: { entities: [repeated, repeated] } });
  assert.equal(budgeted.get("A"), 64);

  const only = {
    layouts: ["sheet a", "Sheet A"],
    areas: [
      [
        [300, 300],
        [290, 290],
      ],
    ],
  };

  const signed = {
    areas: [
      [
        [-0, -0],
        [-0, 0],
      ],
      [
        [0, 0],
        [-0, -0],
      ],
    ],
  };

  assert.deepStrictEqual(
    viaBlood("partFilter", () => api.partFilter(read, signed)).part,
    reference.partFilter(read, signed).part,
  );

  const actual = viaBlood("partFilter", () => api.partFilter(read, only, reach));
  const expected = reference.partFilter(read, only, reach);
  assert.deepStrictEqual(actual.part, expected.part);

  for (const name of ["Sheet A", "SHEET A", "b", "missing"])
    assert.equal(
      viaBlood("keepsLayout", () => actual.keepsLayout(name)),
      expected.keepsLayout(name),
    );

  function check(e) {
    assert.equal(
      viaBlood(e.kind, () => actual.keeps(e)),
      expected.keeps(e),
      e.kind,
    );
  }

  check(line);
  check({ ...line, to: [50, 50] });
  check({ kind: "circle", layer: "0", center: [295, 295], radius: 2 });
  check({
    kind: "polyline",
    layer: "0",
    points: [
      [40, 41],
      [60, 41],
    ],
    closed: false,
    bulges: [-1],
  });
  check({ kind: "spline", layer: "0", degree: 3, knots: [], closed: false, controlPoints: [] });
  check({
    kind: "text",
    layer: "0",
    at: [50, 50],
    stored: [0, 0],
    startFrom: "widths",
    value: "1",
    rotation: 0,
    style: "Standard",
    height: 1,
  });
  check({
    kind: "leader",
    layer: "0",
    style: "note",
    points: [
      [0, 0],
      [1, 2],
    ],
    shaft: "straight",
    arrowhead: true,
  });

  for (const kind of ["3dsolid", "body", "region"]) {
    check({ kind, layer: "0", edges: [{ kind: "line", from: [0, 0, 0], to: [1, 2, 3] }] });
    check({
      kind,
      layer: "0",
      edges: [
        { kind: "ellipse", center: [40, 50, 0], normal: [0, 0, 1], majorAxis: [3, 4, 1], ratio: 1 },
      ],
    });
  }

  check(label);
  reach.clear();
  check(label);
  check({ ...label, at: [20, 50], value: "\\H10x;TWENTY CHARACTERS AB" });

  for (const name of ["BOX", "NEST", "*D1", "LOOP", "unknown"]) {
    check(insert(name, [38, 47]));
    check(insert(name, [200, 200]));
  }

  const twin = {
    ...read,
    blocks: [
      { ...block("Dupe", [line]), handle: "AF" },
      { ...block("DUPE", [{ ...line, to: [50, 50] }]), handle: "B" },
    ],
  };

  const lookup = viaBlood("partFilter", () => api.partFilter(twin, only));
  const referenceLookup = reference.partFilter(twin, only);

  for (const blockHandle of ["00af", "B"]) {
    const e = { ...insert("Dupe", [0, 0]), blockHandle };
    assert.equal(
      viaBlood("keeps", () => lookup.keeps(e)),
      referenceLookup.keeps(e),
    );
  }

  const ambiguous = insert("Dupe", [0, 0]);
  assert.equal(lookup.keeps(ambiguous), referenceLookup.keeps(ambiguous));

  const compact = {
    ...read,
    get model() {
      return assert.fail("partFilter read model geometry");
    },
  };

  const simple = viaBlood("partFilter", () => api.partFilter(compact, only));
  viaBlood("keeps", () => simple.keeps(line));
  assert.ok(last < 512);

  const turned = {
    ...read,
    layouts: [{ name: "Sheet A", viewports: [{ ...view, turnedView: true }] }],
  };

  assert.ok(viaBlood("partFilter", () => api.partFilter(turned, only)).keeps(line));

  for (const [op, args] of [
    ["ownBlocks", [["G"]]],
    ["ownBlocks", [Array(6001).fill("F")]],
    ["partFilter", [read, {}]],
    ["partFilter", [read, { layouts: ["model"] }]],
    ["partFilter", [read, { layouts: ["Missing"] }]],
    [
      "partFilter",
      [
        read,
        {
          areas: [
            [
              [0, 0],
              [NaN, 2],
            ],
          ],
        },
      ],
    ],
  ]) {
    assert.throws(
      () => reference[op](...args),
      (expectedError) => {
        assert.throws(
          () => api[op](...args),
          (e) => e instanceof reference.ReadError && e.message === expectedError.message,
        );

        return true;
      },
    );
  }

  const deferred = partAPI(() => assert.fail("unsupported data reached Blood"));
  assert.equal(deferred.gradientDegrees(Infinity), Infinity);
  assert.throws(() => deferred.markOf(null), TypeError);
  const marked = ["1", "e", "id", "12", "hash"];
  let markReads = 0;

  const observed = Object.defineProperty(marked.slice(), 0, {
    get() {
      markReads++;

      return "1";
    },
  });

  assert.deepEqual(deferred.markOf(observed), reference.markOf(marked));
  assert.equal(markReads, 2);
  const thrown = {};
  assert.throws(
    () =>
      deferred.markOf(
        Object.assign(marked.slice(), {
          every() {
            throw thrown;
          },
        }),
      ),
    (err) => err === thrown,
  );
  const sparse = marked.slice();
  delete sparse[2];
  assert.deepEqual(deferred.markOf(sparse), reference.markOf(sparse));
  assert.equal(api.canonicalHandle("00ß"), reference.canonicalHandle("00ß"));
  assert.equal(partAPI(() => undefined).storedTransparency(undefined), undefined);
  let reads = 0;

  const lazyView = {
    ...view,
    get ratio() {
      reads++;

      return 1;
    },
  };

  assert.deepStrictEqual(deferred.viewportWindow(lazyView), reference.viewportWindow(view));
  assert.equal(reads, 2);

  const raw = new TextEncoder().encode('{"op":"canonicalHandle","value":"00AB"}');
  assert.equal(call("tsdraft_part", raw, 3, true), undefined);
  const answer = requestBytes(call, "tsdraft_part", raw, 4);
  assert.equal(JSON.parse(new TextDecoder().decode(answer)).value, "AB");
}
