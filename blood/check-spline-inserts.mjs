// Regression for a long spline distributed across hundreds of inserts.
// Compare complete SVG, including dashes, viewBox, markers and clipping.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { toSVG } from "../src/index.ts";
import { createAdapters } from "./engine.mjs";
import { nativeEngine } from "./native.mjs";
import { wasmEngine } from "./wasm.mjs";

function repeated(points, count, scale) {
  const fitPoints = Array.from({ length: points }, (_, i) => [i * 100, (i % 2) * 100]);

  return {
    format: 0,
    units: "in",
    dxf: "R2018",
    layers: [{ name: "0", color: 7 }],
    linetypeScale: 1,
    linetypes: [{ name: "DOTS", description: "", pattern: [0, -10_000] }],
    blocks: [
      { name: "B", entities: [{ kind: "spline", layer: "0", linetype: "DOTS", fitPoints }] },
    ],
    entities: Array.from({ length: count }, (_, k) => ({
      kind: "insert",
      layer: "0",
      block: "B",
      at: [0, k * 300],
      scale,
      rotation: k,
    })),
  };
}

function measured(operation) {
  const start = process.threadCpuUsage();
  const result = operation();
  const elapsed = process.threadCpuUsage(start);

  return [result, (elapsed.user + elapsed.system) / 1000];
}

export function checkSplineInserts(native, wasm, stress = false) {
  const tests = [];

  function add(name, drawing, options) {
    const [expected, ms] = measured(() => toSVG(drawing, options));
    tests.push({ name, drawing, options, expected, ms });
  }

  const mixed = repeated(35, 5, [1, 1]);
  const curve = mixed.blocks[0].entities[0];
  mixed.linetypes.push({ name: "DASH", description: "", pattern: [12, -18] });
  mixed.blocks.push({
    name: "C",
    entities: [
      { ...curve, fitPoints: curve.fitPoints.map(([x, y]) => [x, y + 160]), linetype: "DASH" },
      { ...curve, closed: true },
    ],
  });
  mixed.entities.push(...mixed.entities.map((entity) => ({ ...entity, block: "C" })));
  add("two blocks with different curves and line patterns", mixed);
  add("reflect", repeated(129, 13, [-1.75, 1.75]));
  add("nonuniform", repeated(21, 3, [1, 2]));
  add("cropped", repeated(100, 8, [1.5, 1.5]), { view: [10, 0, 3000, 3000] });
  add("many", stress ? repeated(2000, 1000, [1.5, 1.5]) : repeated(200, 50, [1.5, 1.5]));

  function execute(label) {
    return (call) => {
      let calls = 0;
      let retries = 0;

      const engine = createAdapters((symbol, ...args) => {
        const data = call(symbol, ...args);

        if (symbol === "tsdraft_output" && data?.length > 4) calls++;

        if (symbol === "tsdraft_output" && data?.length === 4) retries++;

        return data;
      });

      for (const { name, drawing, options, expected, ms } of tests) {
        const before = calls;
        const resized = retries;
        const [result, used] = measured(() => engine.toSVG(drawing, options));
        assert.equal(calls, before + 1, label + " " + name + " requires a Blood render");

        if (result !== expected) {
          let at = 0;

          while (at < result.length && result[at] === expected[at]) at++;
          const from = Math.max(0, at - 32);
          assert.fail(
            `${label} ${name} at ${at}: ${result.slice(from, at + 60)} != ${expected.slice(from, at + 60)}`,
          );
        }

        if (stress && name === "many") {
          assert.equal(retries, resized, label + " should draw the repeated block only once");
          console.log(
            label,
            used.toFixed(2),
            "ms CPU, reference",
            ms.toFixed(2),
            "ms,",
            result.length,
            "SVG characters",
          );
        }
      }

      console.log(label, "matched", calls, "placed spline pictures.");
    };
  }

  native(execute("native"));

  return wasm(execute("wasm"));
}

if (import.meta.main) {
  const bytes = readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url));
  await checkSplineInserts(
    nativeEngine,
    (make) => wasmEngine(bytes, make),
    process.argv.includes("--stress"),
  );
}
