import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { lint } from "../src/index.ts";
import { malformed } from "./check-lint-input.mjs";
import { lintContextCases } from "./check-lint-context.mjs";
import { lintContext } from "./lint-context.mjs";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
const temp = mkdtempSync(join(tmpdir(), "tsdraft-lint-context-"));
const contextFile = join(temp, "context.json");
const standardFile = join(temp, "standard.json");
const drawingFile = join(temp, "drawing.json");
let count = 0;

try {
  lintContextCases((label, drawing, options) => {
    const json = JSON.stringify(drawing);
    const expected = lint(JSON.parse(json), options);
    const args = ["lint", "--context", contextFile];
    const context = lintContext(options)?.context;
    assert.ok(context, label + " bridge");
    writeFileSync(contextFile, context);
    writeFileSync(drawingFile, json);

    if (options.standard) {
      writeFileSync(standardFile, JSON.stringify(options.standard));
      args.push("--standard", standardFile);
    }

    if (options.discipline) args.push("--discipline", options.discipline);

    if (options.version) args.push("--version", options.version);

    const run = spawnSync(binary, [...args, drawingFile], {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    });

    if (run.error) throw run.error;
    assert.ok(run.stdout, label + " " + run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), expected, label);
    assert.equal(run.status, expected.some((d) => d.severity === "error") ? 1 : 0, label);
    count++;
  });
  console.log("Contextual lint agrees on " + count + " cases");

  let malformedCount = 0;

  for (const sample of malformed()) {
    const input = JSON.stringify(sample);
    const run = spawnSync(binary, ["lint", "-"], { input, encoding: "utf8" });
    assert.equal(run.status, 1, input);
    assert.equal(run.stderr, "", input);
    assert.deepEqual(JSON.parse(run.stdout), lint(JSON.parse(input)), input);
    malformedCount++;
  }

  for (const [command, input] of [
    ["lint", "([{"],
    ["check", "null"],
    ["shape", "{}"],
    ["write", "{}"],
  ]) {
    const run = spawnSync(binary, [command, "-"], { input, encoding: "utf8" });
    assert.equal(run.status, 1, command);
    assert.equal(run.stdout, "", command);
    assert.match(run.stderr, /^tsdraft-blood:/);
  }

  console.log("Standalone lint diagnosed " + malformedCount + " malformed drawings.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
