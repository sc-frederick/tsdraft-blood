import assert from "node:assert/strict";
import process from "node:process";
import * as reference from "../src/index.ts";
import { scalarAPI } from "./scalar-api.mjs";
import { requestBytes } from "./response.mjs";

// One completed byte response per call. A fallback alone would pass a
// value comparison but would not exercise either compiled library.
export function checkScalarAPI(call) {
  let hits = 0;

  const api = scalarAPI((symbol, input, ...args) => {
    assert.equal(symbol, "tsdraft_scalar");
    const bytes = call(symbol, input, ...args);

    if (bytes?.length && bytes.length !== 4) hits++;

    return bytes;
  });

  function same(name, ...args) {
    const before = hits;
    const actual = api[name](...args);
    assert.equal(hits, before + 1, name + " must run in Blood");
    assert.deepStrictEqual(actual, reference[name](...args), name);

    return actual;
  }

  assert.equal(same("idHandle", "a"), "13DC4C8601E67A");

  for (const id of [
    "A",
    "Door-1",
    "door-1",
    ".",
    "S6980407.title-block",
    "t74230822",
    "_".repeat(64),
  ])
    same("idHandle", id);

  for (const id of [
    "",
    "x".repeat(65),
    "x".repeat(65) + "?",
    "door 1",
    "ß",
    "a:b",
    "a\n",
    "\ud800",
  ]) {
    const before = hits;
    assert.throws(
      () => reference.idHandle(id),
      (e) => {
        assert.throws(() => api.idHandle(id), { name: "RangeError", message: e.message });

        return true;
      },
    );
    assert.equal(hits, before + 1);
  }

  assert.throws(() => api.idHandle(null), {
    name: "RangeError",
    message: "An id must be a string",
  });

  const raw = Uint8Array.of(1, 65);
  assert.equal(call("tsdraft_scalar", raw, 3, true), undefined);
  assert.equal(call("tsdraft_scalar", Uint8Array.of(8, 1), 8, true), undefined);
  assert.equal(call("tsdraft_scalar", Uint8Array.of(7, 1, 0, 0, 0, 5, 1), 8, true), undefined);
  const answer = requestBytes(call, "tsdraft_scalar", raw, 4);
  assert.equal(new TextDecoder().decode(answer), "text:13DC4C8601E67A");

  function rgb(c) {
    const index = same("matchedIndex", c);
    assert.equal(same("storedColor", c).index, index);
    same("heldColor", c);

    return index;
  }

  assert.equal(rgb([255, 0, 0]), 1);

  for (const color of [
    [0, 0, 0],
    [255, 255, 255],
    [127, 127, 127],
    [51, 51, 51],
    [5, 21, 9],
    [255, 254, 253],
  ])
    rgb(color);

  for (const color of [
    undefined,
    "ByLayer",
    "ByBlock",
    0,
    -0,
    1,
    7,
    255,
    256,
    -1,
    1.2,
    2 ** 32 + 10,
    NaN,
    Infinity,
  ]) {
    same("storedColor", color);
    same("heldColor", color);
  }

  for (const v of [
    0,
    -0,
    0.1,
    Math.PI,
    1 / 128,
    1e-6,
    1e-7,
    5e-21,
    1e-25,
    9.999999999999995e-7,
    123456789012340.5,
    1e20,
    1e21,
    1e99,
    1e100,
    1e300,
    Number.MIN_VALUE,
    Number.MAX_VALUE,
    NaN,
    Infinity,
  ]) {
    same("fifteenDigits", v);
    same("fifteenDigits", -v);
  }

  for (const pair of [
    [0, 90],
    [270, 90],
    [90, 0],
    [0, -1e-20],
    [360, 0],
    [12, 12],
    [-0, 0],
    [Infinity, Infinity],
    [NaN, 77],
    [-Number.MAX_VALUE, Number.MAX_VALUE],
  ])
    same("sweep", ...pair);

  let seed = 0xa7f1;

  const next = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;

    return seed;
  };

  for (let i = 0; i < 128; i++) {
    rgb([next() >>> 24, next() >>> 24, next() >>> 24]);
    same("sweep", next() / 17, next() / 39);
    same("fifteenDigits", (next() / 2 ** 32 - 0.5) * 10 ** ((next() % 613) - 306));
    same("idHandle", "tag-" + next().toString(36));
  }

  for (const name of [
    ...Object.keys(reference.LEADER_ARROWHEADS),
    "",
    "OPEN",
    "_Open",
    "__proto__",
    "toString",
    "unknown",
  ]) {
    assert.equal(same("leaderArrowheadInfo", name), reference.leaderArrowheadInfo(name));
  }

  assert.equal(api.leaderArrowheadInfo(null), undefined);
  const table = Object.freeze({ kind: "table", transparency: 33 });
  const origin = [3, 4];
  const line = Object.freeze({ kind: "line", from: origin, to: [5, 6] });
  const point = { kind: "point", at: origin, transparency: "ByBlock" };
  const entities = Object.freeze([line, table, line, point]);
  const copy = same("heldByBlock", entities);
  assert.notEqual(copy, entities);
  assert.notEqual(copy[0], line);
  assert.notEqual(copy[0], copy[2]);
  assert.notEqual(copy[3], point);
  assert.equal(copy[0].from, origin);
  assert.equal(copy[1], table);
  same("heldByBlock", []);
  same("heldByBlock", Array(72).fill(line));

  for (const fitPoints of [undefined, [], null, false, "", 0, [[1, 2]]])
    same("isFitSpline", { kind: "spline", fitPoints });
  same("isFitSpline", Object.create({ fitPoints: [] }));
  let reads = 0;
  assert.equal(
    api.isFitSpline({
      get fitPoints() {
        reads++;

        return [];
      },
    }),
    true,
  );
  assert.equal(reads, 1);
  assert.throws(() => api.isFitSpline(null), TypeError);

  // A getter on the first entity can affect how map treats the next.
  const deferred = scalarAPI(() => assert.fail("unexpected byte call"));
  const second = { kind: "line" };

  const first = {
    kind: "point",
    get at() {
      second.kind = "table";

      return origin;
    },
  };

  assert.equal(deferred.heldByBlock([first, second])[1], second);
  const sparse = Array(2);
  sparse[1] = table;
  assert.deepStrictEqual(deferred.heldByBlock(sparse), sparse);
  assert.equal(deferred.matchedIndex([1.5, 2, 3]), reference.matchedIndex([1.5, 2, 3]));
  assert.equal(deferred.heldColor("bad"), reference.heldColor("bad"));
}

// Opt in separately from verification. Use a high-resolution monotonic
// clock because the shortest helpers take less than a CPU timer tick
// even over thousands of calls. Alternate the order and report medians.
export function benchmarkScalarAPI(call, iterations = 8192) {
  const api = scalarAPI(call);
  const colors = Array.from({ length: 256 }, (_, i) => [i, (i * 37) % 256, 255 - i]);
  const ids = colors.map(([i]) => "Wall-" + i);
  const angles = colors.map(([i]) => i / 17);
  const names = Object.keys(reference.LEADER_ARROWHEADS);

  const splines = [
    {
      fitPoints: [
        [0, 0],
        [1, 1],
      ],
    },
    {
      controlPoints: [
        [0, 0],
        [1, 1],
      ],
    },
  ];

  const entities = [{ kind: "table" }, { kind: "line", from: [0, 0], to: [1, 1] }];

  function sample(task) {
    let sum = 0;
    const start = process.hrtime.bigint();

    for (let j = 0; j < iterations; j++) sum += task(j & 255);
    const elapsed = process.hrtime.bigint() - start;

    return { sum, ns: Number(elapsed) / iterations };
  }

  function compare(name, make) {
    const original = make(reference[name]);
    const port = make(api[name]);
    const a = [];
    const b = [];

    for (let i = 0; i < 7; i++) {
      const left = i % 2 ? sample(original) : sample(port);
      const right = i % 2 ? sample(port) : sample(original);
      assert.equal(right.sum, left.sum, name);

      if (i >= 2) {
        a.push(i % 2 ? left.ns : right.ns);
        b.push(i % 2 ? right.ns : left.ns);
      }
    }

    const median = (list) => Math.round(list.toSorted((a, b) => a - b)[2]);

    return { name, js: median(a), blood: median(b) };
  }

  return [
    compare("idHandle", (fn) => (i) => fn(ids[i]).charCodeAt(10)),
    compare("matchedIndex", (fn) => (i) => fn(colors[i])),
    compare("storedColor", (fn) => (i) => fn(colors[i]).index),
    compare("heldColor", (fn) => (i) => fn(colors[i])),
    compare("fifteenDigits", (fn) => (i) => fn(angles[i]).length),
    compare(
      "leaderArrowheadInfo",
      (fn) => (i) => Number(fn(names[i % names.length]).block !== undefined),
    ),
    compare("heldByBlock", (fn) => () => fn(entities)[1].transparency.length),
    compare("sweep", (fn) => (i) => fn(angles[i], angles[255 - i])),
    compare("isFitSpline", (fn) => (i) => Number(fn(splines[i % 2]))),
  ];
}
