// Whole DWG export, timed at two public boundaries. Compare equal inputs,
// verify every byte and require the native whole-file call to succeed once
// per trial. A host fallback, even a byte-identical one, invalidates a run.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { fromJSON, toDWG, toJSON } from "../src/index.ts";
import site from "../examples/site-plan.ts";
import kitchen from "../examples/outdoor-kitchen.ts";
import permit from "../examples/plan-set/set.ts";
import { createEngine } from "./engine.mjs";
import { nativeEngine } from "./native.mjs";
import { wasmEngine } from "./wasm.mjs";

function writer(call) {
  let count = 0;

  const engine = createEngine((name, ...args) => {
    const bytes = call(name, ...args);

    if (name === "tsdraft_dwg" && bytes?.length > 8) count++;

    return bytes;
  });

  return { engine, files: () => count };
}

const native = nativeEngine(writer);

const wasm = await wasmEngine(
  readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url)),
  writer,
);

const quick = process.argv.includes("--quick");
const warmups = quick ? 1 : 3;
const rounds = quick ? 3 : 15;

console.log(process.version, cpus()[0].model, { warmups, rounds });

for (const [drawing, model] of Object.entries({ site, kitchen, permit })) {
  if (process.argv.includes("--permit") && drawing !== "permit") continue;
  const json = toJSON(model);
  const expected = Buffer.from(toDWG(model));

  for (const input of ["drawing", "JSON"]) {
    const live = input === "drawing";

    const jobs = [
      ["TypeScript", () => toDWG(live ? model : fromJSON(json))],
      [
        "Blood native",
        () => (live ? native.engine.toDWG(model) : native.engine.dwgJSON(json)),
        native.files,
      ],
      [
        "Blood Wasm",
        () => (live ? wasm.engine.toDWG(model) : wasm.engine.dwgJSON(json)),
        wasm.files,
      ],
    ];

    const samples = jobs.map(() => []);

    for (let trial = 0; trial < warmups + rounds; trial++) {
      for (let offset = 0; offset < jobs.length; offset++) {
        const i = (trial + offset) % jobs.length;
        const [name, run, files] = jobs[i];
        const before = files?.();
        const start = performance.now();
        const bytes = run();
        const elapsed = performance.now() - start;

        if (files) assert.equal(files(), before + 1, name + " did not write a complete file");
        assert.ok(expected.equals(bytes), name + " changed " + drawing + " DWG bytes");

        if (trial >= warmups) samples[i].push(elapsed);
      }
    }

    for (const [i, [engine]] of jobs.entries()) {
      const times = samples[i].sort((a, b) => a - b);
      console.log(
        JSON.stringify({
          drawing,
          input,
          engine,
          bytes: expected.length,
          medianMs: times[Math.floor(times.length / 2)],
          times,
        }),
      );
    }
  }
}
