// Time a full in-memory plot and the same plot with the SVGs already drawn.
// Neither timing includes drawing construction, library loading or disk I/O.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { deflateSync, inflateSync } from "node:zlib";
import * as tsdraft from "../src/index.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { nativeEngine } from "./native.mjs";
import { wasmEngine } from "./wasm.mjs";

const native = nativeEngine();
const wasm = await wasmEngine(readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url)));
const pictures = permit.layouts.map(({ name }) => tsdraft.toSVG(permit, { layout: name, xrefs }));
const plot = (engine, deflate) => engine.toPDF(permit, { deflate, xrefs });
const fromPictures = (engine, deflate) => engine.svgToPDF(pictures, { deflate });
const reference = plot(tsdraft, deflateSync);

const engines = [
  ["TypeScript", tsdraft, deflateSync, reference],
  ["Blood native", native, deflateSync, reference],
  ["Blood Wasm", wasm, deflateSync, reference],
];

if (process.argv.includes("--blood-deflate")) {
  // The compressed bytes can differ. Rebuild the control in TypeScript with
  // individually verified streams and compare the *entire* PDF on every run.
  const compressed = plot(tsdraft, (raw) => {
    const bytes = native.deflatePDF(raw);
    assert.deepEqual(inflateSync(bytes), Buffer.from(raw));

    return bytes;
  });

  engines.push(["Blood native + Blood deflate", native, native.deflatePDF, compressed]);
  engines.push(["Blood Wasm + Blood deflate", wasm, wasm.deflatePDF, compressed]);
}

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
      const [engine, api, deflate, expected] = engines[index];
      const start = performance.now();
      const output = run(api, deflate);
      const elapsed = performance.now() - start;
      assert.deepEqual(output, expected, engine + " " + run.name);

      if (round >= warmups) samples[index].push(elapsed);
    }
  }

  for (const [index, [engine]] of engines.entries()) {
    const times = samples[index].sort((a, b) => a - b);
    const medianMs = times[Math.floor(times.length / 2)];
    console.log(
      JSON.stringify({ test: run.name, engine, medianMs, bytes: engines[index][3].length, times }),
    );
  }
}
