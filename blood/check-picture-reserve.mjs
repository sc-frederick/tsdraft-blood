// Run after blood/build.sh wasm. Count actual renders, including size replies.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDrawing, readDXF, readPicture, toDXF } from "../src/index.ts";
import { createAdapters } from "./engine.mjs";
import { callerOf } from "./load.mjs";

const bytes = readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url));

async function fins(count) {
  const drawing = createDrawing({ units: "in" });
  drawing.block("FINS", {}, () => {
    for (let j = 0; j < count; j++) drawing.line([j, 0], [j + 0.25, 12]);
  });

  for (let i = 0; i < 32; i++) drawing.insert("FINS", [41 * (i % 8), 15 * Math.floor(i / 8)]);

  return JSON.stringify(await readDXF(toDXF(drawing.build()), { geometry: true }));
}

async function draw(json, limit = Infinity) {
  const { instance } = await WebAssembly.instantiate(bytes);
  const wasm = instance.exports;
  const calls = [];
  let refused = 0;

  const call = callerOf({
    ...wasm,
    blood_alloc(size, alignment) {
      if (size <= limit) return wasm.blood_alloc(size, alignment);
      refused++;

      return 0;
    },
    tsdraft_output(input, length, output, capacity) {
      const written = wasm.tsdraft_output(input, length, output, capacity);
      calls.push({ length, capacity, written });

      return written;
    },
  });

  const picture = createAdapters(call).readPictureJSON(json);
  assert.deepEqual(picture, readPicture(JSON.parse(json)));

  return { calls, refused };
}

// Both the SVG and the editable pieces fit in one request.
const model = await fins(16);
const { calls } = await draw(model);

assert.equal(calls.length, 1);

assert.ok(calls[0].written > 4);

// Only the larger guess is refused. The ordinary size gets a four-byte
// length, then the exact response still fits in the available memory.
const { length, written } = calls[0];
const small = await draw(model, length + written);

assert.equal(small.refused, 1);

assert.equal(small.calls.length, 2);

assert.equal(small.calls[0].written, 4);

assert.deepEqual(small.calls[1], { length, capacity: written, written });

// A denser drawing still needs an exact retry without a memory limit.
const dense = await draw(await fins(24));

assert.equal(dense.calls.length, 2);

assert.equal(dense.calls[0].written, 4);

assert.equal(dense.calls[1].capacity, dense.calls[1].written);

console.log("Matched full-model pictures with one render, limited memory and an exact retry.");
