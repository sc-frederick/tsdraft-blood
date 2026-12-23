import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDrawing, lint, toDXF, toSVG } from "../src/index.ts";
import permit from "../examples/plan-set/set.ts";
import { docs } from "../cli/src/docs.ts";
import { checkDrawingRead } from "./check-drawing-read.mjs";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));

function run(args, input = "", expected = 0) {
  const { status, stderr, stdout } = spawnSync(binary, args, {
    input,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });

  assert.equal(status, expected, args.join(" ") + " " + stderr);

  if (expected !== 0) {
    assert.equal(stdout, "");
    assert.match(stderr, /tsdraft-blood/);
  }

  return stdout;
}

const modern = createDrawing().line([0, 1], [4, 3], { id: "base" }).build();
const json = JSON.stringify(modern);

assert.equal(run(["check", "-"], json), "");

assert.deepEqual(JSON.parse(run(["lint", "-"], json)), lint(modern));

assert.equal(run(["write", "-"], json), toDXF(modern));

const broken = { ...modern, entities: [{ ...modern.entities[0], layer: "ABSENT" }] };
const badModel = JSON.stringify(broken);

assert.equal(run(["shape", "-"], badModel), "");

run(["check", "-"], badModel, 1);

run(["write", "-"], badModel, 1);

const diagnosed = spawnSync(binary, ["lint", "-"], { input: badModel, encoding: "utf8" });

assert.equal(diagnosed.status, 1);

assert.equal(diagnosed.stderr, "");

assert.deepEqual(JSON.parse(diagnosed.stdout), lint(broken));

const plate = createDrawing({ dxf: "R12" });

plate.layer("PLATE", { color: 3 }, () => plate.rect([0, 0], 8, 4));

for (const x of [0.5, 7.5]) {
  for (const y of [0.5, 3.5]) plate.circle([x, y], 0.125);
}

assert.equal(run(["example"]), toDXF(plate.build()));

assert.equal(run(["preview", "-"], run(["example"])), toSVG(plate.build()));

run(["preview", "-"], run(["example"]).slice(0, -9), 1);

const overview = run(["--help"]);

assert.match(overview, /R12/);

assert.equal(run([]), overview);

assert.equal(run(["-h"]), overview);

for (const [command, option] of [
  ["render", "--reader"],
  ["dev", "--port"],
  ["write", "--in-place"],
  ["shows", "--near"],
  ["docs", "text-sizes"],
  ["mcp", "--execute"],
  ["feedback", "--subject"],
  ["write-job", "--update"],
  ["write-edit", "--out"],
  ["plot", "--layout"],
  ["inspect-read-dimensions", "--options"],
]) {
  const help = run([command, "--help"]);
  assert.ok(help.startsWith("Usage: tsdraft-blood " + command + " "), command);
  assert.ok(help.includes(option), command);
  assert.equal(run(["-h", command]), help);
  assert.equal(run([command, "-h"]), help);
}

// Help cannot load programs, check the project, start servers or read a
// drawing. A literal filename after the end of options is still a filename.
assert.equal(
  run(["render", "--input", "module", "missing.ts", "--check", "--help"]),
  run(["render", "-h"]),
);

assert.equal(run(["mcp", "--module", "missing.ts", "-h"]), run(["mcp", "-h"]));

run(["render", "--", "--help"], "", 2);

run(["missing-command", "--help"], "", 2);

for (const topic of [undefined, "guide", "command", "setup", "d.line", "text-sizes"]) {
  assert.equal(run(topic ? ["docs", topic] : ["docs"]), docs(topic));
}

run(["docs", "../package.json"], "", 1);

run(["docs", "text-sizes", "-"], "{}", 1);

assert.equal(run(["shape", "-"], JSON.stringify(permit)), "");

assert.equal(run(["shape", "-"], JSON.stringify(plate.build())), "");

for (const bad of [
  "{}",
  "{",
  "[]",
  Buffer.from([255]),
  '{"format":1}',
  '{"format":0,"entites":[]}',
]) {
  run(["shape", "-"], bad, 1);
}

run(["unknown"], "", 2);

const d = createDrawing({ dxf: "R12", units: "ft" });

d.layer("G-1", { color: 255 }, () => {
  d.rect([-2, -0.0000004], 7, 8);
  d.arc([0, 0], 2.54, 359.9999999, 0.25);
  d.text([3, 2], "Ø café ^2 微 \\U+0048 \\m+12345", { rotation: 90 });
  d.polyline([
    [1, 2],
    [3, 4],
  ]);
  d.circle([1e21, -9.999999999999998e99], 1.2345675);
});

function checkPicture(drawing) {
  const svg = run(["svg", "-"], JSON.stringify(drawing));
  assert.equal(svg, toSVG(drawing));
}

checkPicture(createDrawing({ dxf: "R12" }).build());

checkPicture(plate.build());

checkPicture(createDrawing({ dxf: "R12" }).line([0, 1], [2, 3], { id: "sample" }).build());

checkPicture(d.build());

const pens = createDrawing({ dxf: "R12" });

for (let color = 1; color <= 255; color++) {
  pens.layer("P" + color, { color }, () => {
    pens.line([0, 0], [1, color]);
    pens.text([2, color], 'Ø <a> & "b" %%P %%D %%C', { rotation: color });
  });
}

checkPicture(pens.build());

let seed = 97;

for (let i = 0; i < 1000; i++) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  const v = (seed / 0x100000000 - 0.5) * 10 ** (i % 100);
  d.line([v, -v], [0.0078125, (i + 0.5) / 1e6]);
}

const drawing = d.build();
const input = JSON.stringify(drawing);
const expected = toDXF(drawing);

assert.equal(run(["write", "-"], input + "\n"), expected);

assert.equal(run(["check", "-"], input), "");

const named = plate.build();

named.entities[0].id = "Plate-1";

named.entities[1].id = "plate-1";

run(["check", "-"], JSON.stringify(named), 1);

for (const bad of ["", "bad id", "x".repeat(65), "a\u0000b"]) {
  named.entities[1].id = bad;
  run(["svg", "-"], JSON.stringify(named), 1);
}

const folder = mkdtempSync(join(tmpdir(), "tsdraft-blood-"));

try {
  const path = join(folder, "plan.json");
  writeFileSync(path, input);
  assert.equal(run(["write", path]), expected);
  run(["write", join(folder, "absent.json")], "", 2);
  const model = JSON.stringify(permit);
  const drawing = join(folder, "permit.json");
  writeFileSync(drawing, model);
  run(["svg", "--assets", "-", "-"], model, 1);
  run(["plot", "--xrefs", "-", "--assets", "-", drawing], "{}", 1);
  run(["svg", "--assets", "-", "--assets", "-", drawing], "{}", 1);

  for (const invalid of ["", "[]", "{", '{"images":1}', '{"underlays":{"bad":1}}'])
    run(["svg", "--assets", "-", drawing], invalid, 1);
} finally {
  rmSync(folder, { recursive: true, force: true });
}

for (const invalid of [
  "",
  "{}",
  input + "{}",
  input.slice(0, -1),
  input.replace('"format":0', '"format":1,"format":0'),
  input.replace('"color":255', '"color":256'),
  input.replace('"layer":"G-1"', '"layer":"missing"'),
  input.replace('"dxf":"R12"', '"dxf":"R2013"'),
  input.replace('"kind":"arc"', '"kind":"ellipse"'),
  input.replace('"radius":2.54', '"radius":0'),
  input.replace('"closed":true', '"closed":true,"width":1'),
])
  run(["write", "-"], invalid, 1);

checkDrawingRead(binary);

console.log("Standalone drawing, JSON, stdin, file and error checks passed");
