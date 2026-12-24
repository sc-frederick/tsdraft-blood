import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import {
  createDrawing,
  lintDWG,
  parsePatterns,
  parseLinetypes,
  satEdges,
  sabEdges,
  toJSON,
} from "../src/index.ts";
import { modelerText, modelerBinary } from "./modeler-records.mjs";

const executable = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));

function run(op, input, expected, status = 0) {
  const out = spawnSync(executable, [op, "-"], { input, encoding: "utf8" });
  assert.equal(out.status, status, out.error?.message ?? out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), expected, op);
}

const pat = "*WALL,Wall\n45,0,0,0,1\n";
const lin = "*DASH,Dash\nA,.25,-.125\n";

run("parse-pat", pat, parsePatterns(pat));

run("parse-lin", lin, parseLinetypes(lin));

run("sat-edges", modelerText, satEdges(modelerText));

run("sab-edges", modelerBinary(), sabEdges(modelerBinary()));

const model = createDrawing().line([-0, 0], [2, 3]).build();

const canonical = spawnSync(executable, ["canonical", "-"], {
  input: toJSON(model),
  encoding: "utf8",
});

assert.equal(canonical.status, 0, canonical.stderr);

assert.equal(canonical.stdout.trim(), toJSON(model));

run("lint-dwg", JSON.stringify(model), []);

for (const value of [" WIND", "%%d", "A".repeat(65535), "漢"]) {
  const sheet = createDrawing().text([0, 0], value, { height: 1, align: "center" }).build();
  run("lint-dwg", JSON.stringify(sheet), lintDWG(sheet), 1);
}

for (const args of [
  ["parse-lin", "--shx", "-", "-"],
  ["parse-pat", "-"],
  ["canonical", "-"],
  ["lint-dwg", "-"],
  ["lint-edit", "-", "-"],
  ["callouts", "-", "-", "-"],
]) {
  const out = spawnSync(executable, args, { input: "*broken", encoding: "utf8" });
  assert.ok(out.status > 0 && out.stderr);
  assert.equal(out.stdout, "");
}

console.log(
  "Checked library definitions, canonical JSON, SAT/SAB, DWG diagnostics and command refusals.",
);
