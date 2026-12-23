// Run from blood/ after both release builds. No drawing construction or disk
// I/O in the timed regions. The JS-facing wrappers include buffer transfers.
import assert from "node:assert/strict";
import { cpus } from "node:os";
import site from "../examples/site-plan.ts";
import kitchen from "../examples/outdoor-kitchen.ts";
import permit from "../examples/plan-set/set.ts";
import { writeDwg } from "../src/write/dwg/writer.ts";
import { compress } from "../src/write/dwg/lz77.ts";
import { nativeCompressor, wasmCompressor } from "./compressors.mjs";

const engines = [
  { name: "TypeScript", compressPage: (page) => compress(page) },
  { name: "Blood native", compressPage: nativeCompressor() },
  { name: "Blood Wasm", compressPage: await wasmCompressor() },
];

const warmups = 3;
const rounds = 15;

function measure(run) {
  const timings = engines.map(() => []);

  for (let round = 0; round < warmups + rounds; round++) {
    for (let offset = 0; offset < engines.length; offset++) {
      const i = (round + offset) % engines.length;
      const start = performance.now();
      const size = run(engines[i].compressPage);
      const elapsed = performance.now() - start;
      assert.ok(size > 0);

      if (round >= warmups) timings[i].push(elapsed);
    }
  }

  return timings.map((times) => times.sort((a, b) => a - b));
}

console.log(process.version, cpus()[0].model, { warmups, rounds });

for (const [name, drawing] of [
  ["Site", site],
  ["Kitchen", kitchen],
  ["Permit", permit],
]) {
  const pages = [];

  const reference = writeDwg(drawing, {
    compressPage(page) {
      const bytes = compress(page);
      pages.push({ page, bytes });

      return bytes;
    },
  });

  assert.deepEqual(reference, writeDwg(drawing), name + " default writer");

  for (const engine of engines) {
    for (const { page, bytes } of pages) {
      assert.deepEqual(engine.compressPage(page), bytes, name + " page " + engine.name);
    }

    assert.deepEqual(
      writeDwg(drawing, { compressPage: engine.compressPage }),
      reference,
      name + " DWG " + engine.name,
    );
  }

  console.log(name, pages.length, "data pages,", reference.length, "DWG bytes, all identical");

  const compression = measure((compressPage) => {
    let total = 0;

    for (const { page } of pages) total += compressPage(page).length;

    return total;
  });

  const exportTimes = measure((compressPage) => writeDwg(drawing, { compressPage }).length);
  const median = Math.floor(rounds / 2);

  for (const [i, engine] of engines.entries()) {
    console.log(
      JSON.stringify({
        drawing: name,
        engine: engine.name,
        pageMs: compression[i][median],
        exportMs: exportTimes[i][median],
        pageSamples: compression[i],
        exportSamples: exportTimes[i],
      }),
    );
  }
}
