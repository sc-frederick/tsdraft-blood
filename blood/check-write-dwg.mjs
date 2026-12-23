// Exercise the process boundary separately from the two-slice library.
// The standalone command has no TypeScript code to catch a refusal.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { toJSON, toDWG } from "../src/index.ts";
import site from "../examples/site-plan.ts";
import permit from "../examples/plan-set/set.ts";
import kitchen from "../examples/outdoor-kitchen.ts";
import shower from "../examples/shower/shower.ts";
import { dwgCases } from "./dwg-cases.mjs";

const cli = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
const temp = mkdtempSync(join(tmpdir(), "tsdraft-write-"));
const path = join(temp, "sample.json");
let count = 0;

try {
  for (const [name, model] of Object.entries({ ...dwgCases(), site, kitchen, shower, permit })) {
    const json = toJSON(model);
    const pipe = count % 2 === 0;

    if (!pipe) writeFileSync(path, json);

    const out = spawnSync(cli, ["write-dwg", pipe ? "-" : path], {
      input: pipe ? json : undefined,
      maxBuffer: 64 * 1024 * 1024,
    });

    if (out.error) throw out.error;
    assert.equal(out.status, 0, name + " " + out.stderr);
    assert.ok(out.stdout.equals(toDWG(model)), name + " DWG bytes");
    count++;
  }

  for (const input of [
    "",
    "{",
    "null",
    "{}",
    Buffer.of(255, 255),
    JSON.stringify({ ...site, format: 1 }),
    JSON.stringify({
      ...site,
      entities: [{ kind: "circle", layer: "0", center: [1, 2], radius: -1 }],
    }),
  ]) {
    const out = spawnSync(cli, ["write-dwg", "-"], { input });
    assert.equal(out.status, 1);
    assert.equal(out.stdout.length, 0);
    assert.ok(out.stderr.length);
  }

  console.log("Matched " + count + " complete DWG files and rejected seven bad drawings.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
