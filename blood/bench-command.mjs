// Timing includes starting a new native process, opening each file, parsing,
// checking, rendering and returning the output over a pipe. Compare against
// TypeScript outside the timer. The file cache can warm up between processes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { toDXF, toPDF } from "../src/index.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { wasmEngine } from "./wasm.mjs";

const binary = join(import.meta.dirname, "dist/tsdraft-blood");
const engine = await wasmEngine(readFileSync(join(import.meta.dirname, "dist/tsdraft.wasm")));
const dir = mkdtempSync(join(tmpdir(), "tsdraft-command-"));

try {
  const model = join(dir, "permit.json");
  const references = join(dir, "xrefs.json");
  writeFileSync(model, JSON.stringify(permit));
  writeFileSync(references, JSON.stringify(xrefs));
  const sheets = ["--xrefs", references, model];

  const jobs = [
    [["check", model], Buffer.alloc(0)],
    [["write", model], Buffer.from(toDXF(permit))],
    [["plot", ...sheets], Buffer.from(toPDF(permit, { xrefs }))],
    [
      ["plot", "--compress", ...sheets],
      Buffer.from(
        toPDF(permit, {
          xrefs,
          deflate(raw) {
            const stream = engine.deflatePDF(raw);
            assert.deepEqual(inflateSync(stream), Buffer.from(raw));

            return stream;
          },
        }),
      ),
    ],
  ];

  const rounds = 15;
  const samples = jobs.map(() => []);
  console.log(cpus()[0].model, { pages: permit.layouts.length, rounds });

  for (let round = -1; round < rounds; round++) {
    for (let offset = 0; offset < jobs.length; offset++) {
      const i = (round + offset + jobs.length) % jobs.length;
      const [args, expected] = jobs[i];
      const start = performance.now();
      const { status, stdout, stderr } = spawnSync(binary, args, { maxBuffer: 32 * 1024 * 1024 });
      const elapsed = performance.now() - start;
      assert.equal(status, 0, stderr.toString());
      assert.ok(stdout.equals(expected), args[0] + " output differs from reference");

      if (round >= 0) samples[i].push(elapsed);
    }
  }

  for (const [i, [args, expected]] of jobs.entries()) {
    const times = samples[i].sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        command: args[0] + (args.includes("--compress") ? " --compress" : ""),
        bytes: expected.length,
        medianMs: times[Math.floor(times.length / 2)],
        times,
      }),
    );
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
