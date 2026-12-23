// Source is in-memory UTF-8-compatible JSON, not a live drawing. Time all
// parsing, shape and rule checks, layout work, output and JS data transfers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { deflateSync, inflateSync } from "node:zlib";
import * as tsdraft from "../src/index.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { nativeEngine } from "./native.mjs";
import { wasmEngine } from "./wasm.mjs";
import { createEngine } from "./engine.mjs";

function measured(call) {
  let completed = 0;

  const api = createEngine((name, ...args) => {
    const bytes = call(name, ...args);

    if (name === "tsdraft_output" && bytes?.length > 4) completed++;

    return bytes;
  });

  return { api, count: () => completed };
}

const native = nativeEngine(measured);

const wasm = await wasmEngine(
  readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url)),
  measured,
);

const model = JSON.stringify(permit);
const refs = JSON.stringify(xrefs);

function source(compress) {
  const drawing = tsdraft.fromJSON(model);

  const loaded = Object.fromEntries(
    Object.entries(JSON.parse(refs)).map(([k, v]) => [k, tsdraft.fromJSON(v)]),
  );

  return tsdraft.toPDF(drawing, { xrefs: loaded, deflate: compress ? deflateSync : undefined });
}

console.log(process.version, cpus()[0].model, {
  pages: permit.layouts.length,
  model: model.length,
  refs: refs.length,
});

for (const compress of [false, true]) {
  const reference = source(compress);

  const verified = compress
    ? tsdraft.toPDF(permit, {
        xrefs,
        deflate(bytes) {
          const stream = native.api.deflatePDF(bytes);
          assert.deepEqual(inflateSync(stream), Buffer.from(bytes));

          return stream;
        },
      })
    : reference;

  const options = { xrefs: refs, compress };

  const jobs = [
    ["TypeScript", () => source(compress), reference],
    ["Blood native", () => native.api.plotJSON(model, options), verified, native.count],
    ["Blood Wasm", () => wasm.api.plotJSON(model, options), verified, wasm.count],
  ];

  const samples = jobs.map(() => []);

  for (let round = 0; round < 18; round++) {
    for (let i = 0; i < jobs.length; i++) {
      const j = (round + i) % jobs.length;
      const [name, plot, expected, count] = jobs[j];
      const before = count?.();
      const start = performance.now();
      const output = plot();
      const elapsed = performance.now() - start;

      if (count) assert.equal(count(), before + 1, "unexpected fallback from " + name);
      assert.deepEqual(output, expected, name);

      if (round >= 3) samples[j].push(elapsed);
    }
  }

  for (const [i, [engine, , bytes]] of jobs.entries()) {
    const times = samples[i].sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        compress,
        engine,
        medianMs: times[Math.floor(times.length / 2)],
        bytes: bytes.length,
        times,
      }),
    );
  }
}
