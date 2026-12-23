// Measure the full standalone "render" rather than just plotting the set.
// With an earlier executable as the argument, alternate the process order.
// All output checks, including inflation, are outside the timed region.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { framed } from "../cli/src/framed.ts";
import { layoutFile } from "../cli/src/sheet-names.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { svgToPDF, toJSON, toSVG } from "../src/index.ts";
import { wasmEngine } from "./wasm.mjs";

const here = join(import.meta.dirname, "dist");
const programs = [join(here, "tsdraft-blood")];

if (process.argv[2]) programs.unshift(resolve(process.argv[2]));

const engine = await wasmEngine(readFileSync(join(here, "tsdraft.wasm")));
const rounds = Number(process.env.ROUNDS ?? 15);

assert.ok(Number.isSafeInteger(rounds) && rounds > 0);

function deflate(raw) {
  const bytes = engine.deflatePDF(raw);
  assert.deepEqual(inflateSync(bytes), Buffer.from(raw));

  return bytes;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);

  return (sorted[Math.floor((values.length - 1) / 2)] + sorted[Math.floor(values.length / 2)]) / 2;
}

const cwd = mkdtempSync(join(tmpdir(), "tsdraft-sheets-"));
const out = join(cwd, "out");

try {
  writeFileSync(join(cwd, "permit.json"), toJSON(permit));
  writeFileSync(join(cwd, "refs.json"), '{"TB-ARCHD":' + toJSON(xrefs["TB-ARCHD"]) + "}");

  const model = Buffer.from(framed(toSVG(permit, { xrefs, margin: 0 })).svg);
  const taken = new Set();

  const sheets = permit.layouts.map(({ name }) => ({
    stem: layoutFile("permit", name, taken),
    svg: toSVG(permit, { xrefs, layout: name }),
  }));

  assert.equal(sheets.length, 15);
  console.log(JSON.stringify({ cpu: cpus()[0].model, programs, rounds, pages: sheets.length }));

  for (const compressed of [false, true]) {
    const args = ["render", "permit.json", "--xrefs", "refs.json", "--pdf", "--brief"];

    if (compressed) args.push("--compress");
    const options = compressed ? { deflate } : {};
    const expected = new Map([["permit.svg", model]]);

    for (const { stem, svg } of sheets) {
      expected.set(stem + ".svg", Buffer.from(svg));
      expected.set(stem + ".pdf", Buffer.from(svgToPDF([svg], options)));
    }

    expected.set(
      "permit.pdf",
      Buffer.from(
        svgToPDF(
          sheets.map((s) => s.svg),
          options,
        ),
      ),
    );
    const totalBytes = [...expected.values()].reduce((n, buffer) => n + buffer.length, 0);
    const times = programs.map(() => []);

    for (let round = -2; round < rounds; round++) {
      for (let i = 0; i < programs.length; i++) {
        const index = (i + round + 2) % programs.length;
        const start = performance.now();

        const result = spawnSync(programs[index], args, {
          cwd,
          encoding: "utf8",
          maxBuffer: 1 << 24,
        });

        const ms = performance.now() - start;
        assert.equal(result.status, 0, result.stderr || String(result.error));
        const report = JSON.parse(result.stdout);
        assert.equal(report.success, true, result.stdout);
        assert.equal(readdirSync(out).length, expected.size);

        for (const [name, bytes] of expected) {
          const data = readFileSync(join(out, name));
          assert.ok(data.equals(bytes), name + " differs from the reference");
        }

        rmSync(out, { recursive: true });

        if (round >= 0) times[index].push(ms);
      }
    }

    const ratios = times[0].map((before, i) => before / times.at(-1)[i]);
    console.log(
      JSON.stringify({
        compressed,
        files: expected.size,
        totalBytes,
        medianMs: times.map(median),
        ...(programs.length === 2 && {
          pairedSpeedup: median(ratios),
          wins: ratios.filter((r) => r > 1).length,
        }),
        times,
      }),
    );
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
