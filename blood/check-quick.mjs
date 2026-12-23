import assert from "node:assert/strict";
import site from "../examples/site-plan.ts";
import permit from "../examples/plan-set/set.ts";
import { DEFAULT_PAGE_SIZE } from "../src/write/dwg/container.ts";
import { compressQuickly } from "../src/write/dwg/lz77.ts";
import { writeDwg } from "../src/write/dwg/writer.ts";

// Up to the first match starting at A >= 1025, each match saves at least
// one byte and header(L) <= (L + 25) / 22. The prefix adds at most (A + 25) / 22
// bytes. Each later match and its following literals add at most (3 + L) / 7.
// Rounding each bound down gives at most 4,143 extra bytes, attained at A = 1031.
function largestStreamPage() {
  const page = new Uint8Array(DEFAULT_PAGE_SIZE);
  let seed = 0;

  // 46 near matches, each after 19 literals, then another 19 literals.
  for (let i = 0; i < 1031; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    page[i] = 64 + (seed >>> 25);
  }

  for (let i = 19; i < 1031; i += 22) page.copyWithin(i, i - 19, i - 16);

  // Cycle through 147 triples from the prefix, keeping copies 1029 bytes
  // apart. Four distinct literal bytes separate consecutive matches.
  for (let k = 0; k < 4095; k++) {
    const at = 1031 + 7 * k;
    const slot = k % 147;
    const from = 1 + 22 * Math.floor(slot / 4) + 4 * (slot % 4);
    page.copyWithin(at, from, from + 3);
    page.set([k % 64, 64 + (k >> 6), 128 + (k % 64), 192 + (k >> 6)], at + 3);
  }

  return page;
}

export function checkQuick(engine) {
  function check(page) {
    const expected = compressQuickly(page);
    const encoded = engine.compressQuickly(page);
    assert.deepEqual(encoded, expected, "quick compression of " + page.length + " bytes");

    return encoded;
  }

  for (const size of [0, 1, 2, 3, DEFAULT_PAGE_SIZE + 1]) {
    assert.throws(() => engine.compressQuickly(new Uint8Array(size)), RangeError);
  }

  assert.throws(() => engine.compressQuickly([1, 2, 3, 4]), RangeError);
  assert.equal(check(largestStreamPage()).length, 33842);

  // The longest match is fourth in the chain. With one more
  // intervening copy, ties must go to the nearest three-byte match.
  for (const text of ["abcdefgabc1abc2abc3abcdefg", "abcdefgabc1abc2abc3abc4abcdefg"]) {
    check(new TextEncoder().encode(text));
  }

  let seed = 17;

  function noise(size, mask) {
    const page = new Uint8Array(size + 7).subarray(7);

    for (let i = 0; i < size; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      page[i] = (seed >>> 24) & mask;
    }

    return page;
  }

  for (const size of [4, 6, 7, 8, 9, 10, 18, 19, 273, 274, 4096, DEFAULT_PAGE_SIZE]) {
    for (const mask of [0, 3, 31, 255]) check(noise(size, mask));
  }

  // Exercise each change of match encoding, including a far triple that
  // must remain literal. Real drawing pages also contain overlapping copies.
  for (const distance of [1024, 1025, 16384, 16385]) {
    for (const length of [3, 4, 9, 10, 14, 15, 33, 34, 264, 265, 288, 289]) {
      const page = noise(distance + length, 255);
      page.copyWithin(distance, 0, length);
      check(page);
    }
  }

  for (const drawing of [site, permit]) {
    writeDwg(drawing, { compressPage: check });
  }
}
