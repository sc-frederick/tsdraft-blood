// Attributes that far more inserts repeat than the drawing's JSON is long: the files Blood writes,
// the DWG checks of their values, and the drawings it must refuse before it writes them.
//
//   node check-many-attributes.mjs [dist/tsdraft-blood] [--reference]
//
// The two large files are checked by the digest of TypeScript's. `--reference` writes them with
// TypeScript instead, which takes most of a minute, and is how to renew the digests.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { lintDWG, toDWG, toDXF } from "../src/index.ts";
import { readContainer } from "../src/read/dwg/container.ts";
import { readObjectMap } from "../src/read/dwg/objects.ts";

const args = process.argv.slice(2);
const command = resolve(args.find((a) => !a.startsWith("--")) ?? "dist/tsdraft-blood");
const reference = args.includes("--reference");
const formats = { dxf: ["write", toDXF], dwg: ["write-dwg", toDWG] };

const LARGE = {
  dxf: "f30f26b7550e8fe9f480d5fead5f8a6d7aaa2a38fb5b6f236cde58fbc8f0c945",
  dwg: "3ca30d7c369ffaea4c3f6ff1283f13879837007161465ebea45cd52a288d122f",
};

const line = { kind: "line", layer: "0", from: [0, 0], to: [1, 1] };
const list = (n, make) => Array.from({ length: n }, (_, i) => make(i));

const tag = (i, fields) => ({
  tag: `T${i}`,
  layer: "0",
  at: [i, 0],
  height: 1,
  rotation: 0,
  prompt: "",
  value: "v",
  ...fields,
});

const insert = (i, fields) => ({ kind: "insert", layer: "0", block: "P", at: [i, 0], ...fields });

const base = (attributes, entities, fields) => ({
  format: 0,
  dxf: "R2018",
  units: "ft",
  layers: [{ name: "0", color: 7 }],
  blocks: [{ name: "P", entities: [line], attributes }],
  entities,
  ...fields,
});

const leader = (i, fields) => ({
  kind: "leader",
  layer: "0",
  style: "L",
  block: "P",
  at: [i, 0],
  shafts: [[[i - 4, -4]]],
  ...fields,
});

const leaderStyles = [{ name: "L", textHeight: 1, arrowSize: 1, landing: 2, gap: 0.5 }];

function run(verb, drawing) {
  return spawnSync(command, [verb, "-"], {
    input: JSON.stringify(drawing),
    maxBuffer: 2 ** 28,
    timeout: 120_000,
  });
}

function written(verb, drawing, name) {
  const { status, stdout, stderr } = run(verb, drawing);
  assert.equal(status, 0, `${name}: ${stderr}`);

  return stdout;
}

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

// Few inserts of each kind, against TypeScript byte for byte.
const stretched = { rotation: 30, scale: [2, -0.5] };
const paragraph = { kind: "paragraph", width: 6, value: "ONE two\\PTHREE", rotation: 15 };
const nested = base(list(12, tag), list(5, insert));

nested.blocks.push({ name: "HOLDER", entities: list(4, insert) });

nested.entities.push({ ...insert(9, stretched), block: "HOLDER" });

nested.layouts = [{ name: "One", paper: "ANSI B", entities: list(3, insert), viewports: [] }];

const small = {
  "values of the block": base(list(60, tag), list(30, insert)),
  "values of the inserts": base(
    list(60, tag),
    list(30, (i) => insert(i, { attributes: { T0: `${i}`, T59: "LAST", T7: "" } })),
  ),
  "named and stretched inserts": base(
    list(12, tag),
    list(20, (i) => insert(i, { id: `p${i}`, ...stretched })),
  ),
  paragraphs: base(
    list(6, (i) => tag(i, paragraph)),
    list(12, (i) => insert(i, i % 2 ? stretched : { attributes: { T2: "FOUR" } })),
  ),
  "inserts in blocks and on sheets": nested,
  leaders: base(
    list(20, tag),
    list(10, (i) => leader(i, i % 2 ? { attributes: { T3: "OTHER" } } : {})),
    { leaderStyles },
  ),
};

for (const [name, drawing] of Object.entries(small)) {
  for (const [format, [verb, write]] of Object.entries(formats)) {
    const file = written(verb, drawing, name);
    assert.ok(file.equals(Buffer.from(write(drawing))), `${name} as ${format}`);
  }
}

// 600,000 attributes in half a megabyte of JSON.
const large = base(list(60, tag), list(10_000, insert));
const files = {};

for (const [format, [verb, write]] of Object.entries(formats)) {
  files[format] = written(verb, large, format);

  if (reference) {
    const expected = Buffer.from(write(large));
    assert.ok(files[format].equals(expected), `the large ${format}`);
    console.log(`${format}: "${digest(expected)}"`);
  } else assert.equal(digest(files[format]), LARGE[format], `the large ${format}`);
}

const { sections } = readContainer(new Uint8Array(files.dwg));
const map = sections.find((section) => section.name === "AcDb:Handles").data;

assert.ok(readObjectMap(map).entries.length > 610_000, "every attribute has a record");

// What a DWG cannot hold of a value, where its block gives it and where an insert does. The
// first block places one that comes after it.
const centered = { align: "center", valign: "baseline" };

const refused = base(
  [
    tag(0, { ...centered, value: "50%%" }),
    tag(1, { ...centered, value: "FINE" }),
    tag(2, { value: "x".repeat(65_535) }),
    tag(3),
  ],
  [
    insert(0),
    insert(1, { attributes: { T0: "FINE", T1: " SPACE", T2: "", T3: "50%%" } }),
    insert(2, { attributes: { T2: "SHORT" } }),
    { kind: "text", layer: "0", at: [0, 0], height: 1, rotation: 0, value: "%%d", ...centered },
  ],
);

refused.blocks.unshift({ name: "FIRST", entities: [insert(0), insert(1)] });

const late = base([tag(0, { ...centered, value: "FINE" })], []);

late.blocks.unshift({ name: "FIRST", entities: [insert(0, { attributes: { T0: "50%%" } })] });

for (const [drawing, count] of [
  [refused, 11],
  [late, 1],
]) {
  const expected = JSON.parse(JSON.stringify(lintDWG(drawing)));
  assert.equal(expected.length, count);
  assert.deepEqual(JSON.parse(run("lint-dwg", drawing).stdout), expected);
  assert.equal(run("write-dwg", drawing).status, 1);
}

// Files of hundreds of megabytes, which neither writer may start on.
// The longest value lint reads again for each insert at no cost.
const words = { value: "V".repeat(31) };

const past = {
  "millions of attributes": base(list(64, tag), list(31_000, insert)),
  "fewer with values": base(
    list(64, (i) => tag(i, words)),
    list(25_000, insert),
  ),
  "inserts in a block": base([], [], {
    blocks: [
      { name: "P", entities: [line], attributes: list(64, tag) },
      { name: "HOLDER", entities: list(31_000, insert) },
    ],
  }),
  "the values of leaders": base(
    list(200, (i) => tag(i, words)),
    list(21_000, (i) => leader(i)),
    { leaderStyles },
  ),
};

for (const [name, drawing] of Object.entries(past)) {
  for (const [format, [verb]] of Object.entries(formats)) {
    const { status, stdout, stderr } = run(verb, drawing);
    assert.equal(status, 1, `${name} as ${format}`);
    assert.equal(stdout.length, 0, `${name} as ${format}`);
    assert.match(stderr.toString(), /output limit exceeded/, `${name} as ${format}`);
  }
}

console.log(
  `Checked ${2 * Object.keys(small).length} small files, 2 of 600,000 attributes and ${Object.keys(past).length} drawings past the limits.`,
);
