import assert from "node:assert/strict";
import { createDrawing, toJSON } from "../src/index.ts";
import { canonicalAPI } from "./canonical.mjs";
import { requestBytes } from "./response.mjs";

export function checkCanonical(call) {
  const symbol = "tsdraft_canonical";
  let hits = 0;

  const api = canonicalAPI((name, ...args) => {
    assert.equal(name, symbol);
    const bytes = call(name, ...args);

    if (bytes && bytes.length !== 4) hits++;

    return bytes;
  });

  function compare(drawing) {
    const before = hits;
    assert.equal(api.toJSON(drawing), toJSON(drawing));
    assert.equal(hits, before + 1, "Blood must serialize the drawing");
  }

  const d = createDrawing();
  d.line([1, 2], [-0, 3]);
  d.text([1 / 3, 0], "Scale 1:10");
  compare(d.build());

  const controls = Array.from({ length: 32 }, (_, i) => String.fromCharCode(i)).join("");
  compare({
    "\ue000": 1,
    "𝄞": true,
    "\ud7ff": null,
    "😀": [false, "\u2028\u2029"],
    12: "twelve",
    2: "two",
    missing: undefined,
    ["__proto__"]: { [controls]: controls + '"/\\' },
    a𐀀: "𐀀",
    "a\uffff": ["𐀀", "a\u0000b"],
  });
  compare(Object.assign(Object.create(null), { b: null, a: 1 }));
  compare(Object.fromEntries(Array.from({ length: 2048 }, (_, i) => [String(2048 - i), i])));

  const numbers = [
    -0,
    0,
    1e-6,
    1e-7,
    1e20,
    1e21,
    1.25e19,
    1.0000000000000001e18,
    Number.MIN_VALUE,
    Number.MAX_VALUE,
    Number.MAX_SAFE_INTEGER,
    Math.PI,
    2 ** -1022,
  ];

  const bits = new DataView(new ArrayBuffer(8));

  for (let i = 0; i < 2048; i++) {
    bits.setUint32(0, Math.imul(i, 0x9e3779b9));
    bits.setUint32(4, Math.imul(i, 0x85ebca6b));
    const value = bits.getFloat64(0);

    if (Number.isFinite(value)) numbers.push(value);
  }

  compare(numbers);

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  function raw(text) {
    return requestBytes(call, symbol, encoder.encode(text), 4);
  }

  const duplicate = '{"a":1,"b":2,"\\u0061":3,"x":[-0.0,4e-7,1.23450e3,9007199254740993]}';
  assert.equal(decoder.decode(raw(duplicate)), toJSON(JSON.parse(duplicate)));
  assert.equal(call(symbol, encoder.encode(duplicate), 3, true), undefined);

  for (const invalid of ["{", "1e9999", '"\\ud800"', "[".repeat(65) + "]".repeat(65)]) {
    assert.equal(raw(invalid), undefined);
  }

  const deferred = canonicalAPI(() => assert.fail("invalid or observable value reached Blood"));

  for (const value of [NaN, Infinity, 1n, [undefined], Array(1), Symbol("a")]) {
    assert.throws(() => deferred.toJSON({ value }), RangeError);
  }

  assert.equal(deferred.toJSON({ lone: "\ud800" }), '{"lone":"\\ud800"}');
  let reads = 0;

  const input = {
    get item() {
      reads++;

      return 1;
    },
  };

  assert.equal(deferred.toJSON(input), toJSON({ item: 1 }));
  assert.equal(reads, 2);
  assert.equal(canonicalAPI(() => undefined).toJSON({ z: 1, a: -0 }), toJSON({ a: -0, z: 1 }));
}
