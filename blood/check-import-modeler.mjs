// Synthetic modeler records in DXF groups and in complete AC1032 files.
// Re-encode the DWG stream with the project's own writer, including a
// wireframe suffix the modeler reader deliberately leaves alone.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { createDrawing, decipherSat, editDrawing, readDWG, readDXF, toDWG } from "../src/index.ts";
import { readDWGBytes } from "../src/read/dwg/reader.ts";
import { MODELER_START } from "../src/read/dwg/schemas.ts";
import { f } from "../src/read/dwg/schema.ts";
import { copyOf } from "../src/write/dwg/edit.ts";
import { Records } from "../src/write/dwg/edit-records.ts";
import { encodeObject } from "../src/write/dwg/object-frame.ts";
import { modelerBinary, modelerText } from "./modeler-records.mjs";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/tsdraft-blood"));
let checks = 0;
const kinds = ["3DSOLID", "BODY", "REGION"];

function dxf() {
  const groups = [
    0,
    "SECTION",
    2,
    "HEADER",
    9,
    "$ACADVER",
    1,
    "AC1032",
    0,
    "ENDSEC",
    0,
    "SECTION",
    2,
    "ENTITIES",
  ];

  const encode = (piece) => decipherSat(piece).replaceAll("^", "^ ");

  for (const [i, kind] of kinds.entries()) {
    groups.push(0, kind, 5, 70 + i, 100, "AcDbEntity", 8, "0", 100, "AcDbModelerGeometry", 70, 1);

    for (const line of modelerText.trimEnd().split("\n")) {
      groups.push(3, encode(line.slice(0, 4)), 1, encode(line.slice(4)));
    }

    groups.push(3, "incomplete", 1001, "TEST", 1, "skipped");
  }

  for (const [i, tail] of [
    [0, [290, 1]],
    [1, []],
    [2, [1, "bad"]],
    [3, [3, "x".repeat(524288), 1, "x".repeat(524288)]],
  ]) {
    groups.push(0, "REGION", 5, 80 + i, 8, "0", 100, "AcDbModelerGeometry", ...tail);
  }

  groups.push(0, "ENDSEC", 0, "EOF", "");

  return Buffer.from(groups.join("\n"));
}

function dwg() {
  const cipher = Buffer.from(decipherSat(modelerText), "latin1");

  const satBlocks = [cipher.subarray(0, 51), cipher.subarray(51)].map((bytes) => ({
    size: bytes.length,
    bytes: [...bytes],
  }));

  const cases = [
    { modelerVersion: 1, satBlocks },
    { modelerVersion: 2, sab: [...modelerBinary()] },
    { noData: 1 },
    { modelerVersion: 1, satBlocks: [] },
    { modelerVersion: 0 },
  ];

  const drawing = createDrawing();

  for (let i = 0; i <= cases.length; i++) drawing.line([0, i], [4, i]);
  const { document: doc } = readDWGBytes(toDWG(drawing.build()));
  const records = new Records(doc);
  const changes = new Map();
  const fields = [...MODELER_START, f("suffix", "BL")];

  for (let i = 0; i < doc.count && changes.size < cases.length; i++) {
    if (records.kind(i) !== "LINE") continue;
    const { rec } = records.decoded(i);
    const n = changes.size;
    changes.set(
      i,
      encodeObject(0x25 + (n % 3), fields, {
        ...rec,
        noData: 0,
        unknownBit: cases[n].noData ? undefined : 0,
        ...cases[n],
        suffix: 1200,
      }),
    );
  }

  assert.equal(changes.size, cases.length);

  return copyOf(doc, { records: changes });
}

function run(args, input) {
  return spawnSync(binary, args, { input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

async function compare(format, input, read) {
  for (const geometry of [false, true]) {
    const expected = await read(input, { geometry });
    const result = run(["read-" + format, ...(geometry ? ["--geometry"] : []), "-"], input);
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), JSON.parse(JSON.stringify(expected)), format);
    checks++;

    if (geometry) {
      for (const entity of expected.model.entities.slice(0, format === "dwg" ? 2 : 3)) {
        assert.equal(entity.edges.length, 4);
        assert.equal(entity.edgesUnread, 1);
      }

      return expected;
    }
  }
}

const text = await compare("dxf", dxf(), readDXF);

assert.equal(text.unread.malformed["REGION of more than 1048576 characters of modeler text"], 1);

const file = dwg();
const read = await compare("dwg", file, readDWG);
const dir = mkdtempSync(resolve(tmpdir(), "tsdraft-modeler-"));

try {
  // Editing even an unrelated line must never rewrite the partial
  // modeler records as if every field were known.
  const line = read.model.entities.find((e) => e.kind === "line");
  const source = { name: "sample", file: "sample.dwg", sha256: read.sha256 };
  const edit = editDrawing(source, (q) => q.erase(line.handle)).build(read);
  const path = resolve(dir, "edit.json");
  writeFileSync(path, JSON.stringify(edit));
  const result = run(["edit-dwg", path, "-"], file);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Cannot edit partial DWG modeler records/);
  assert.equal(result.stdout, "");
  checks++;
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log("Modeler reader and editor checks", checks);
