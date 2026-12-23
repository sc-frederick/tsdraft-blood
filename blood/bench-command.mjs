// Start a new process per sample. The command reads from disk, the typed
// example builds the same model and border from scratch. Include returning
// the output over a pipe. Verify every byte after stopping the timer.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { toDWG, toDXF, toJSON, toPDF } from "../src/index.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { wasmEngine } from "./wasm.mjs";

const author = join(import.meta.dirname, "dist/author");
const binary = join(import.meta.dirname, "dist/tsdraft-blood");
const engine = await wasmEngine(readFileSync(join(import.meta.dirname, "dist/tsdraft.wasm")));
const dir = mkdtempSync(join(tmpdir(), "tsdraft-command-"));

try {
  const model = join(dir, "permit.json");
  const references = join(dir, "xrefs.json");
  // Persist the same drawing the typed example builds. JSON.stringify
  // turns -0 into 0, changing the binary doubles in its DWG.
  const drawing = toJSON(permit);
  writeFileSync(model, drawing);
  writeFileSync(references, JSON.stringify(xrefs));
  const sheets = ["--xrefs", references, model];

  const plain = Buffer.from(toPDF(permit, { xrefs }));

  const compressed = Buffer.from(
    toPDF(permit, {
      xrefs,
      deflate(raw) {
        const stream = engine.deflatePDF(raw);
        assert.deepEqual(inflateSync(stream), Buffer.from(raw));

        return stream;
      },
    }),
  );

  const border = `{${Object.entries(xrefs)
    .map(([key, ref]) => JSON.stringify(key) + ":" + toJSON(ref))
    .join(",")}}`;

  assert.equal(permit.layouts.length, 15);

  function run(executable, args) {
    const { status, stdout, stderr } = spawnSync(executable, args, { maxBuffer: 32 * 1024 * 1024 });
    assert.equal(status, 0, stderr?.toString() || executable);

    return stdout;
  }

  assert.ok(run(author, ["permit"]).equals(Buffer.from(drawing)), "authored permit set");
  assert.ok(run(author, ["permit-xrefs"]).equals(Buffer.from(border)), "authored title block");
  const size = Buffer.byteLength(drawing) + Buffer.byteLength(border);

  const dwg = Buffer.from(toDWG(permit));

  const jobs = [
    [binary, ["check", model], Buffer.alloc(0)],
    [binary, ["write", model], Buffer.from(toDXF(permit))],
    [binary, ["write-dwg", model], dwg],
    [author, ["permit-dwg"], dwg],
    [binary, ["plot", ...sheets], plain],
    [binary, ["plot", "--compress", ...sheets], compressed],
    [author, ["permit-bench"], Buffer.from(`${size}\n`)],
    [author, ["permit-pdf"], plain],
    [author, ["permit-pdf", "--compress"], compressed],
    [author, ["permit-checked"], plain],
    [author, ["permit-checked", "--compress"], compressed],
  ];

  const rounds = process.argv.includes("--quick") ? 3 : 15;
  const samples = jobs.map(() => []);
  console.log(cpus()[0].model, { pages: permit.layouts.length, rounds });

  for (let round = -1; round < rounds; round++) {
    for (let offset = 0; offset < jobs.length; offset++) {
      const i = (round + offset + jobs.length) % jobs.length;
      const [executable, args, expected] = jobs[i];
      const start = performance.now();
      const stdout = run(executable, args);
      const elapsed = performance.now() - start;
      assert.ok(stdout.equals(expected), args[0] + " output differs from reference");

      if (round >= 0) samples[i].push(elapsed);
    }
  }

  for (const [i, [, args, expected]] of jobs.entries()) {
    const times = samples[i].sort((a, b) => a - b);
    console.log(
      JSON.stringify({
        command: args[0] + (args.includes("--compress") ? " --compress" : ""),
        bytes: args[0] === "permit-bench" ? size : expected.length,
        medianMs: times[Math.floor(times.length / 2)],
        times,
      }),
    );
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
