import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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

const executable = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/library-check"));

function run(op, input, expected, status = 0) {
  const out = spawnSync(executable, [op, "-"], { input, encoding: "utf8" });
  assert.equal(out.status, status, out.error?.message ?? out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), expected, op);
}

const pat = "*WALL,Wall\n45,0,0,0,1\n";
const lin = "*DASH,Dash\nA,.25,-.125\n";

run("parse-pat", pat, parsePatterns(pat));

run("parse-lin", lin, parseLinetypes(lin));

const lengths = "*ROAD\na,+1.,-.125e+2,0,.0,-0,0b11,0O13,0x10,0xAf,0x20000000000003";

run("parse-lin", lengths, parseLinetypes(lengths));

// A malformed file gets the message the TypeScript parser throws.
function refuses(args, input, parse) {
  let message;

  try {
    parse(input);
  } catch (error) {
    message = error.message;
  }

  assert.ok(message, "TypeScript accepts " + JSON.stringify(input));
  const out = spawnSync(executable, args, { input, encoding: "utf8" });
  assert.ok(out.status > 0, JSON.stringify(input));
  assert.equal(out.stdout, "");
  assert.equal(out.stderr.trim(), "library-check: " + message);
}

for (const row of [
  "B,3",
  "A,",
  "A,1e500",
  "A,0b3",
  'A,"a',
  "A,]",
  "A,[[]]",
  "A,1,[x",
  "A,[T,F]",
  "A,1,[T,F],[U,G]",
  "A,1,[T,F]x",
  "A,1,[]",
  "A,1,[X]",
  "A,1,[X,F,foo]",
  "A,1,[X,F,z=4]",
  "A,1,[X,F,u=]",
  "A,1,[X,F,R=bad]",
  "A,1,[X,F,S= x]",
  "A,1,[X,F,X=Infinity]",
  "A,1,[X,F,Y=]",
])
  refuses(["parse-lin", "-"], "; comment\r\n\n*Bad\r; gap\r\n" + row, parseLinetypes);

for (const text of ["A,1", "* , title", "*No pattern\n*Next\nA,1", "\n*OPEN\r\n;comment"])
  refuses(["parse-lin", "-"], text, parseLinetypes);

for (const text of [
  "*",
  "0,1,2,3,4",
  "*A",
  "*A\r*B\n1,2,3,4,5",
  "*A\n*B\nbad",
  "*A\n1,2,3,4",
  "*A\n1,2,3,4,",
  "*A\n1,2,3,,5,6",
  "*A\n1,2,3,4,NaN",
  "*A\n1,2,3,4,1e309",
  "*A\n1,2,3,4,1e+",
])
  refuses(["parse-pat", "-"], text, parsePatterns);

const temporary = mkdtempSync(join(tmpdir(), "tsdraft-data-"));

try {
  // A compiled shapes 1.0 file with one glyph, CIRC1.
  const compiled = Buffer.concat([
    Buffer.from("Test-86 shapes 1.0\r\n\x1a"),
    Uint8Array.of(133, 0, 133, 0, 1, 0, 133, 0, 10, 0),
    Buffer.from("CIRC1\0"),
    Uint8Array.of(10, 1, 0xc0, 0),
    Buffer.from("EOF"),
  ]);

  const library = join(temporary, "shapes.json");
  writeFileSync(library, JSON.stringify({ FENCE: compiled.toString("base64") }));
  const args = ["parse-lin", "--shx", library, "-"];
  const parse = (text) => parseLinetypes(text, { shx: { FENCE: compiled } });
  const fence = "*FENCE\nA,.25,-.1,[CIRC1,fence.shx,x=-.1,s=.1,r=1.5708r],-.1,1";
  const out = spawnSync(executable, args, { input: fence, encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), parse(fence));
  refuses(args, "*A\nA,1,[MISSING,fence]", parse);
} finally {
  rmSync(temporary, { recursive: true, force: true });
}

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
