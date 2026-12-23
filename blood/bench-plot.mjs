// Time a full in-memory plot and the same plot with the SVGs already drawn.
// Neither timing includes drawing construction, library loading or disk I/O.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { deflateSync } from "node:zlib";
import * as tsdraft from "../src/index.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { nativeEngine } from "./native.mjs";
import { wasmEngine } from "./wasm.mjs";

const engines = [
  ["TypeScript", tsdraft],
  ["Blood native", nativeEngine()],
  ["Blood Wasm", await wasmEngine(readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url)))],
];

const pictures = permit.layouts.map(({ name }) => tsdraft.toSVG(permit, { layout: name, xrefs }));
const options = { deflate: deflateSync };
const plot = (engine) => engine.toPDF(permit, { ...options, xrefs });
const fromPictures = (engine) => engine.svgToPDF(pictures, options);
const reference = plot(tsdraft);
const warmups = 3;
const rounds = 15;

console.log(process.version, cpus()[0].model, {
  pages: pictures.length,
  bytes: reference.length,
  warmups,
  rounds,
});

for (const run of [plot, fromPictures]) {
  const samples = engines.map(() => []);

  for (let round = 0; round < warmups + rounds; round++) {
    for (let offset = 0; offset < engines.length; offset++) {
      const index = (round + offset) % engines.length;
      const [engine, api] = engines[index];
      const start = performance.now();
      const output = run(api);
      const elapsed = performance.now() - start;
      assert.deepEqual(output, reference, engine + " " + run.name);

      if (round >= warmups) samples[index].push(elapsed);
    }
  }

  for (const [index, [engine]] of engines.entries()) {
    const times = samples[index].sort((a, b) => a - b);
    const medianMs = times[Math.floor(times.length / 2)];
    console.log(JSON.stringify({ test: run.name, engine, medianMs, times }));
  }
}
