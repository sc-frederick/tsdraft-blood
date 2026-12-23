// Exercise both ABI implementations with ordinary files, offset views and malformed input.
// Run with node --experimental-ffi after building the two libraries.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { rasterInfo, rasterSize, storedPng } from "../src/raster.ts";
import { chunk } from "./check-raster-samples.mjs";
import { nativeEngine } from "./native.mjs";
import { wasmEngine } from "./wasm.mjs";
import { rasterAPI } from "./raster.mjs";

const native = nativeEngine(rasterAPI);

const wasm = await wasmEngine(
  readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url)),
  rasterAPI,
);

let checked = 0;

function compare(bytes) {
  const expected = rasterSize(bytes);

  assert.deepEqual(native.rasterSize(bytes), expected);
  assert.deepEqual(wasm.rasterSize(bytes), expected);
  checked++;
}

function png(color, depth, interlace) {
  const header = Buffer.from([0, 0, 0, 17, 0, 0, 0, 11, depth, color, 0, 0, interlace]);
  const data = deflateSync(Buffer.alloc(16));

  const pieces = [
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", data.subarray(0, 3)),
    chunk("IDAT", data.subarray(3)),
    chunk("IEND", []),
  ];

  if (color === 3) pieces.splice(2, 0, chunk("PLTE", [1, 2, 3]), chunk("tRNS", [5]));

  return Buffer.concat(pieces);
}

for (const color of [0, 1, 2, 3, 4, 5, 6, 7]) {
  for (const depth of [0, 1, 2, 4, 8, 12, 16]) {
    for (const interlace of [0, 1, 2]) compare(png(color, depth, interlace));
  }
}

const jpeg = Buffer.from([
  255, 216, 255, 225, 0, 8, 69, 120, 105, 102, 0, 0, 255, 238, 0, 7, 65, 100, 111, 98, 101, 255,
  194, 0, 8, 8, 1, 2, 3, 4, 4, 255, 217,
]);

assert.equal(rasterInfo(jpeg).inverted, true);

for (const input of [jpeg, png(3, 4, 0), storedPng(4, 3, 4, new Uint8Array(48))]) {
  const view = Buffer.concat([Buffer.alloc(7), input]).subarray(7);

  for (let end = 0; end <= view.length; end++) compare(view.subarray(0, end));

  for (let i = 0; i < view.length; i++) {
    view[i] ^= 255;
    compare(view);
    view[i] ^= 255;
  }
}

for (const m of [0xc0, 0xc2, 0xc4, 0xc8, 0xcc, 0xcf, 0xda, 0xd9]) {
  for (const n of [0, 1, 2, 3, 4])
    compare(Uint8Array.from([255, 216, 255, 255, 208, 255, m, 0, 8, 8, 0, 8, 0, 6, n]));
}

console.log("Matched " + checked + " raster headers in native and WebAssembly engines.");
