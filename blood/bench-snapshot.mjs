// From blood/, save a prior version alongside the adapter so its imports
// resolve. Supply the path to compare that version with this checkout.
//   git show <prior-commit>:blood/dwg-snapshot.mjs > baseline.mjs
//   node --experimental-ffi bench-snapshot.mjs ./baseline.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { buildSet, xrefs } from "../examples/plan-set/set.ts";
import site from "../examples/site-plan.ts";
import * as current from "./dwg-snapshot.mjs";
import { createEngine } from "./engine.mjs";
import { nativeEngine } from "./native.mjs";
import { wasmEngine } from "./wasm.mjs";

if (!process.argv[2]) throw Error("Supply a baseline snapshot module");

const path = pathToFileURL(process.argv[2]).href;
const baseline = await import(path);

// Load a separate engine entry and live-output module with only their
// snapshot import changed. The library, current engine and all other
// adapters stay identical. No hook is active during measurement.
const entry = new URL("./engine.mjs?baseline", import.meta.url).href;
const output = new URL("./live-output.mjs?baseline", import.meta.url).href;
let redirected = false;

const hook = registerHooks({
  resolve(specifier, ctx, next) {
    if (ctx.parentURL === entry && specifier === "./live-output.mjs")
      return { url: output, shortCircuit: true };

    if (ctx.parentURL === output && specifier === "./dwg-snapshot.mjs") {
      redirected = true;

      return { url: path, shortCircuit: true };
    }

    return next(specifier, ctx);
  },
});

let prior;

try {
  prior = (await import(entry)).createEngine;
  assert(redirected, "the baseline live plot must load its own snapshot module");
} finally {
  hook.deregister();
}

function plotter(make, call) {
  let calls = 0;
  let spent = 0;

  const api = make((symbol, ...args) => {
    const start = performance.now();
    const result = call(symbol, ...args);
    spent += performance.now() - start;

    if (symbol === "tsdraft_output" && result?.length > 4) calls++;

    return result;
  });

  const options = { xrefs, deflate: api.deflatePDF };

  function plot(drawing) {
    spent = 0;
    const before = calls;
    const bytes = api.toPDF(drawing, options);
    assert.equal(calls, before + 1, "expected one successful native document");

    return bytes;
  }

  plot.nativeTime = () => spent;

  return plot;
}

const native = nativeEngine((call) => call);

const wasm = await wasmEngine(
  readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url)),
  (call) => call,
);

const snapshot = (api, fixture) => (drawing) =>
  api.drawingBytes(fixture ?? drawing, { omitUndefined: true });

const cases = [
  ["snapshot", snapshot(baseline), snapshot(current)],
  ["site", snapshot(baseline, site), snapshot(current, site)],
  ["native", plotter(prior, native), plotter(createEngine, native)],
  ["wasm", plotter(prior, wasm), plotter(createEngine, wasm)],
];

const warm = 5;
const rounds = Number(process.argv[3] ?? 21);

assert(Number.isInteger(rounds) && rounds > 0);

const samples = cases.map(() => [[], []]);
const sizes = [];
const bridge = cases.map(() => [[], []]);
const calls = cases.map(() => [[], []]);

for (let i = 0; i < warm + rounds; i++) {
  // Build anew outside the timer. Both implementations receive precisely
  // the same live records. Alternate order both within and between pairs.
  const d = buildSet();

  for (let j = 0; j < cases.length; j++) {
    const k = (Math.floor(i / 2) + j) % cases.length;
    const [name, ...impl] = cases[k];
    let expected;

    for (const index of i % 2 ? [1, 0] : [0, 1]) {
      const start = performance.now();
      const result = impl[index](d);
      const time = performance.now() - start;
      assert(result?.length > 0);

      if (expected) assert.deepEqual(result, expected, name);
      expected = result;
      sizes[k] = result.length;

      if (i >= warm) {
        samples[k][index].push(time);

        if (impl[index].nativeTime) {
          const engine = impl[index].nativeTime();
          calls[k][index].push(engine);
          bridge[k][index].push(time - engine);
        }
      }
    }
  }
}

console.log(process.version, { rounds, warm, sheets: buildSet().layouts.length });

const stats = (a) => {
  const sorted = [...a].sort((a, b) => a - b);

  return {
    median: sorted[Math.floor(a.length / 2)],
    p25: sorted[Math.floor(a.length / 4)],
    p75: sorted[Math.floor((3 * a.length) / 4)],
  };
};

for (const [k, [name]] of cases.entries()) {
  const [before, after] = samples[k];
  console.log(
    JSON.stringify({
      test: name,
      bytes: sizes[k],
      before: stats(before),
      after: stats(after),
      host: bridge[k][0].length ? bridge[k].map(stats) : undefined,
      engine: calls[k][0].length ? calls[k].map(stats) : undefined,
      pairedSavings: stats(before.map((t, i) => t - after[i])),
      wins: after.filter((t, i) => t < before[i]).length,
    }),
  );
}
