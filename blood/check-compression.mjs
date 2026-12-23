import assert from "node:assert/strict";
import { DEFAULT_PAGE_SIZE } from "../src/write/dwg/container.ts";
import { compress } from "../src/write/dwg/lz77.ts";
import { decompress } from "../src/read/dwg/lz77.ts";
import { nativeCompressor, wasmCompressor } from "./compressors.mjs";

const native = nativeCompressor();
const wasm = await wasmCompressor();
let checked = 0;

function check(page) {
  const reference = compress(page);
  const label = "case " + checked + ", length " + page.length;
  assert.deepEqual(native(page), reference, "native " + label);
  assert.deepEqual(wasm(page), reference, "Wasm " + label);
  const { data, stats } = decompress(reference, page.length);
  assert.deepEqual(data, page, "round trip " + label);
  checked++;

  return stats;
}

for (const compressPage of [native, wasm]) {
  assert.throws(() => compressPage(new Uint8Array(3)), RangeError);
  assert.throws(() => compressPage(new Uint8Array(DEFAULT_PAGE_SIZE + 1)), RangeError);
}

// Fixed seed for repeatable inputs, including views with nonzero byte offsets.
let seed = 17;

function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

  return seed;
}

function noise(size, mask) {
  const page = new Uint8Array(size + 3).subarray(3);

  for (let i = 0; i < size; i++) page[i] = (random() >>> 24) & mask;

  return page;
}

for (let size = 4; size <= 300; size++) {
  check(noise(size, 255));
  check(noise(size, 3));
  check(new Uint8Array(size));
}

for (const size of [512, 4096, 16384, DEFAULT_PAGE_SIZE]) {
  for (const mask of [0, 1, 7, 31, 255]) check(noise(size, mask));
}

// Force an isolated repeat at each change of distance/length encoding.
// A full-page match cannot be preceded by more than PAGE_SIZE - length bytes.
for (const distance of [1024, 1025, 16384, 16385, DEFAULT_PAGE_SIZE - 128]) {
  for (const length of [3, 4, 9, 10, 14, 15, 33, 34, 127, 128, 264, 265, 288, 289]) {
    if (distance + length > DEFAULT_PAGE_SIZE) continue;
    const page = noise(distance + length, 255);
    page.copyWithin(distance, 0, length);
    const stats = check(page);

    if (length >= 128) assert.equal(stats.maxOffset, distance);
  }
}

for (let i = 0; i < 100; i++) {
  const page = noise(512 + (random() % (DEFAULT_PAGE_SIZE - 511)), 255);

  for (let at = 64; at < page.length; at += 1 + (random() % 257)) {
    const from = random() % at;
    page.copyWithin(at, from, from + (random() % 300));
  }

  check(page);
}

console.log(checked, "synthetic pages matched TypeScript and round-tripped.");
