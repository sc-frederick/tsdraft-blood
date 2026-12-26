// Run after blood/build.sh wasm. Count actual renders, including size replies.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import permit from "../examples/plan-set/set.ts";
import { createDrawing, readDWG, readDXF, readPicture, toDWG, toDXF } from "../src/index.ts";
import { createAdapters } from "./engine.mjs";
import { callerOf } from "./load.mjs";

const bytes = readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url));

async function fins() {
  const drawing = createDrawing({ units: "in" });
  drawing.block("FINS", {}, () => {
    for (let j = 0; j < 24; j++) drawing.line([j, 0], [j + 0.25, 12]);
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
const model = JSON.stringify(await readDWG(toDWG(permit), { geometry: true }));
const { calls } = await draw(model);

assert.equal(calls.length, 1);

assert.ok(calls[0].written > 4);

// Only the larger guess is refused. The ordinary size gets a four-byte
// length, then the exact response still fits in the available memory.
const { length, written } = calls[0];
const constrained = await draw(model, length + written);

assert.equal(constrained.refused, 1);

assert.equal(constrained.calls.length, 2);

assert.equal(constrained.calls[0].written, 4);

assert.deepEqual(constrained.calls[1], { length, capacity: written, written });

// If neither size fits, callers still receive the ordinary allocation error.
await assert.rejects(
  draw(model, 65536),
  (error) =>
    error.constructor === RangeError &&
    error.message === "Cannot allocate Blood buffers" &&
    JSON.stringify(error) === "{}",
);

// Keep the usual estimate on small models. Repeated blocks can still
// require an exact retry even without a memory limit.
const repeat = await fins();
const dense = await draw(repeat);

assert.equal(dense.calls[0].capacity, 65536 + 5 * Buffer.byteLength(repeat));

assert.equal(dense.calls.length, 2);

assert.equal(dense.calls[0].written, 4);

assert.equal(dense.calls[1].capacity, dense.calls[1].written);

console.log("Matched full-model pictures with one render, limited memory and an exact retry.");
