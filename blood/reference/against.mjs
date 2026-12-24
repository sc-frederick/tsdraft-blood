// See if TypeScript reads what Blood now reads in saved DXF reads that differ. The
// values must be the same. The order of keys is free, as in the scripts that saved them.
//   blood/dist/reference NAME... > differ.txt
//   node blood/reference/against.mjs differ.txt
// Prints the calls it agrees with, ready for "reference --accept", and the others.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isString } from "../../src/guards.ts";
import { readDXF } from "../../src/index.ts";

const program = join(import.meta.dirname, "../dist/reference");
const folder = mkdtempSync(join(tmpdir(), "against-"));
const same = new Map();

for (const line of readFileSync(process.argv[2], "utf8").split("\n")) {
  const found = /^ {2}(\S+) call (\d+), tsdraft_(import_dxf\w*) /.exec(line);

  if (!found) continue;
  const [, name, at, symbol] = found;
  const path = join(folder, "call");
  execFileSync(program, [name, at, path], { cwd: join(import.meta.dirname, "..") });
  let bytes = readFileSync(path + ".input");
  let options = symbol === "import_dxf_geometry" ? { geometry: true } : {};

  if (symbol === "import_dxf_with") {
    // The top bit marks text the caller had already decoded.
    const word = bytes.readUInt32LE(0);
    const size = word & 0x7fffffff;
    options = JSON.parse(bytes.subarray(4, 4 + size).toString("utf8"));
    bytes = bytes.subarray(4 + size);

    if (word >>> 31) bytes = bytes.toString("utf8");
  }

  const got = readFileSync(path + ".got");
  let want;

  try {
    want = await readDXF(isString(bytes) ? bytes : new Uint8Array(bytes), options);
  } catch (error) {
    want = "refused: " + error.message;
  }

  // A reply of four bytes is the size of an answer too long for the buffer.
  let fits = false;

  // JSON.stringify drops the sign of -0, which Blood writes.
  const text = isString(want) ? want : JSON.stringify(want, (_, v) => (Object.is(v, -0) ? "-0" : v));

  if (got.length === 4) fits = got.readUInt32LE(0) === Buffer.byteLength(text);
  else if (got.length > 0 && !isString(want)) {
    const now = JSON.parse(got.toString("utf8"), (_, v) => (Object.is(v, -0) ? "-0" : v));
    fits = isDeepStrictEqual(now, JSON.parse(text));
  }

  if (fits) same.set(name, [...(same.get(name) ?? []), at]);
  else console.log(`differs ${name} ${at} ${symbol}: ${text.slice(0, 160)}`);
}

for (const [name, calls] of same) console.log(`agrees ${name} ${calls.join(" ")}`);
rmSync(folder, { recursive: true });
