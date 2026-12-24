// Read broken DXF files with Blood and with TypeScript, and expect the same
// read or the same error, and the same list of records for an edit. Blood must
// answer every one of them itself.
//
//   node --experimental-ffi check-dxf-fuzz.mjs                  20 s of each backend
//   node --experimental-ffi check-dxf-fuzz.mjs --seed 7 --seconds 300 --backend native
//   node --experimental-ffi check-dxf-fuzz.mjs --again DIR      files an earlier run kept
//
// A file that differs is kept in --keep DIR with its options, the smallest of each kind.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { deserialize, serialize } from "node:v8";
import { isObjectOrArray } from "../src/guards.ts";
import { createDrawing, fromJSON, readDXF, ReadError, toDXF } from "../src/index.ts";
import { DxfDocumentReader } from "../src/read/document.ts";
import { sha256 } from "../src/sha256.ts";
import { mutate, random, seedFiles } from "../test/read-fuzz.ts";
import { frameData } from "../test/ole-drawing.ts";
import { cadFixtures } from "./check-cad-dxf.mjs";
import { dxfParts } from "./edit-dxf.mjs";
import { createEngine } from "./engine.mjs";
import { nativeEngine } from "./native.mjs";
import { wasmEngine } from "./wasm.mjs";

const latin1 = (bytes) => Buffer.from(bytes).toString("latin1");

// Values and codes a reader treats in some special way.
const values = (
  "|\u0020|0|1|2|3|4|5|7|8|16|64|128|-1|1.5|0x10|1e300|-1e308|nan|9999999999|00| 1F|AB|{|}|" +
  "*Paper_Space|*Model_Space|*D1|A^ B\\U+00E9|\\U+D800|ACVALUE_END|" +
  "x".repeat(2050)
).split("|");

const codes = (
  "0 1 2 3 5 6 7 8 10 11 12 13 14 20 21 30 31 40 41 42 43 44 45 46 48 49 50 51 53 60 62 66 67 69 " +
  "70 71 72 73 74 75 76 77 78 79 90 91 92 93 94 95 96 97 100 101 102 105 140 170 171 172 173 174 " +
  "210 220 230 280 281 290 300 301 302 303 304 305 310 330 340 341 342 343 350 360 370 420 430 " +
  "440 450 452 460 461 462 470 1000 1001 1002 1005 1040 1070"
).split(" ");

/** Breaks one group or record in place, so that the rest of the file still means something. */
function bend(bytes, next) {
  const lines = latin1(bytes).split("\n");
  const pairs = [];

  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([lines[i], lines[i + 1]]);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const starts = () => pairs.flatMap((p, i) => (p[0].trim() === "0" ? [i] : []));
  const heads = starts();
  const section = next() < 0.7 ? pick(["ENTITIES", "BLOCKS", "OBJECTS"]) : undefined;
  const from = section ? pairs.findIndex((p) => p[1].trim() === section) : 0;
  const at = pick(heads.filter((i) => i >= from)) ?? 0;
  const end = heads.find((i) => i > at) ?? pairs.length;
  const i = Math.min(pairs.length - 1, at + Math.floor(next() * (end - at)));
  const record = () => pairs.slice(at, end).map((p) => [...p]);

  switch (Math.floor(next() * 12)) {
    case 0:
      pairs.splice(i, 1);
      break;
    case 1:
      pairs.splice(i, 0, [...pairs[i]]);
      break;
    case 2:
      pairs[i] = [pick(codes), pairs[i][1]];
      break;
    case 3:
      pairs.splice(i, 0, [pick(codes), pick(values)]);
      break;
    case 4:
      [pairs[i], pairs[Math.min(pairs.length - 1, i + 1)]] = [
        pairs[Math.min(pairs.length - 1, i + 1)],
        pairs[i],
      ];
      break;
    case 5:
      pairs.splice(at, end - at);
      break;
    case 6:
      pairs.splice(end, 0, ...record());
      break;
    case 7: {
      const moved = pairs.splice(at, end - at);
      pairs.splice(pick(starts()) ?? 0, 0, ...moved);
      break;
    }

    case 8:
      pairs[i] = [pairs[i][0], pick(pairs.filter((p) => p[0].trim() === pairs[i][0].trim()))[1]];
      break;
    default:
      pairs[i] = [pairs[i][0], pick(values)];
  }

  return new Uint8Array(Buffer.from(pairs.map((p) => p.join("\n")).join("\n") + "\n", "latin1"));
}

/** A file of records a read leaves out, some without the handle that says where they belong. */
function leftOut(next) {
  const kinds = ["3DFACE", "TOLERANCE", "SHAPE", "XLINE", "ACAD_PROXY_ENTITY"];

  const records = Array.from({ length: 3 + Math.floor(next() * 8) }, (_, i) => [
    "0",
    kinds[Math.floor(next() * kinds.length)],
    ...(next() < 0.7 ? ["5", `A${i}`] : []),
    "8",
    "0",
    ...(next() < 0.2 ? ["67", "1"] : []),
  ]);

  return dxf(...section("ENTITIES", ...records.flat()), "0", "EOF");
}

/** Options that mostly name what the file has. */
function optionsFor(bytes, next) {
  const text = latin1(bytes);
  const below = (n) => Math.floor(next() * n);
  const pick = (list) => list[below(list.length)];
  const handles = [...text.matchAll(/\n *330\r?\n([0-9A-F]+)/g)].map((m) => m[1]);

  const layouts = [...text.matchAll(/AcDbLayout\r?\n *1\r?\n([^\r\n]*)/g)].map((m) =>
    Buffer.from(m[1], "latin1").toString(),
  );

  const names = layouts.length > 0 ? layouts : ["Layout1"];
  const options = { geometry: next() < 0.8 };

  if (next() < 0.3) options.fieldText = next() < 0.5;

  if (next() < 0.2) options.olePictures = true;

  if (next() < 0.2) options.oleObjects = true;

  if (next() < 0.3 && handles.length > 0)
    options.blocks = Array.from({ length: below(4) }, () => (below(9) ? pick(handles) : "zz"));

  if (next() < 0.2) return options;
  options.only = {};

  if (next() < 0.7)
    options.only.layouts = Array.from({ length: 1 + below(2) }, () =>
      below(12) ? pick(names) : pick(["nope\u2028\u0007", "\ud800", "Model", 5, null]),
    );

  if (next() < 0.5)
    options.only.areas = Array.from({ length: 1 + below(2) }, () => {
      const [x, y] = [next() * 60 - 10, next() * 60 - 10];

      return below(12)
        ? [
            [x, y],
            [x + next() * 20, below(9) ? y + next() * 20 : -0],
          ]
        : pick([
            [[x], 3],
            [[x, y]],
            null,
            [
              [x, Number.NaN],
              [x, y],
            ],
          ]);
    });

  if (below(30) === 0)
    options.only = pick([3, null, [], { layouts: 4 }, { layouts: [], areas: [] }]);

  return options;
}

/** Where two reads first differ, or nothing. Shared points must be shared in both. */
function difference(expected, actual) {
  const pairs = new Map();
  const back = new Map();

  function visit(a, b, path) {
    if (Object.is(a, b)) return;

    if (!isObjectOrArray(a) || !isObjectOrArray(b) || Array.isArray(a) !== Array.isArray(b))
      return `${path}: want ${show(a)}, got ${show(b)}`;

    if (pairs.has(a) || back.has(b))
      return pairs.get(a) === b ? undefined : `${path}: shared with another field in one read only`;
    pairs.set(a, b);
    back.set(b, a);

    if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return `${path}: prototype`;
    const keys = Object.keys(a);

    if (keys.length !== Object.keys(b).length || !keys.every((key) => Object.hasOwn(b, key)))
      return `${path}: want keys ${keys}, got ${Object.keys(b)}`;

    // A dictionary's keys come from the file, such as the kinds a space counts. Messages list
    // them in their order.
    if (!Object.getPrototypeOf(a) && keys.join("\0") !== Object.keys(b).join("\0"))
      return `${path}: want keys in the order ${keys}, got ${Object.keys(b)}`;

    for (const key of keys) {
      const found = visit(a[key], b[key], `${path}.${Array.isArray(a) ? "#" : key}`);

      if (found) return found;
    }
  }

  return visit(expected, actual, "read");
}

const show = (value) =>
  (Object.is(value, -0) ? "-0" : (JSON.stringify(value) ?? String(value))).slice(0, 80);

/**
 * A file in pieces, noting how many were asked for and whether the end was told. A size below 0
 * gives each piece in the same buffer, as a reader of a socket may.
 */
async function* pieces(bytes, size, seen) {
  const step = Math.abs(size);
  const buffer = size < 0 && new Uint8Array(step);

  try {
    for (let at = 0; at < bytes.length; at += step) {
      seen.push(at);
      const piece = bytes.subarray(at, at + step);

      if (buffer) buffer.set(piece);
      yield buffer ? buffer.subarray(0, piece.length) : piece;
    }
  } finally {
    seen.push("closed");
  }
}

/** The file whole where `form` is 0, as a string where it is 1, or in pieces of `form` bytes. */
function inputOf(bytes, form, seen) {
  if (form === 0) return bytes;

  return form === 1 ? new TextDecoder().decode(bytes) : pieces(bytes, form, seen);
}

async function outcome(read, bytes, options, form) {
  const seen = [];
  const input = inputOf(bytes, form, seen);

  try {
    return { read: await read(input, options), seen };
  } catch (error) {
    if (!(error instanceof ReadError)) throw error;

    return { error: error.message, seen };
  }
}

/** Where Blood and TypeScript differ on what an edit asks of the file as a whole, or nothing. */
function unlisted(parts, bytes) {
  if (parts.sha256(bytes) !== sha256(bytes)) return "another SHA-256";
  const reader = new DxfDocumentReader();
  reader.push(bytes);
  const want = reader.end();
  const got = parts.dxfDocument(bytes);

  for (const key of ["bytes", "count", "capped", "names", "starts", "kinds", "sections"])
    if (!isDeepStrictEqual(want[key], got[key])) return `document.${key}`;

  if (!isDeepStrictEqual(want.header(), got.header())) return "document.header";

  // One record at a time, as a file may hold millions.
  for (let i = 0; i < want.count; i++)
    for (const key of ["length", "handle", "owner", "references"]) {
      const [a, b] = [want[key](i), got[key](i)];

      if (!isDeepStrictEqual(a, b)) return `document.${key}: want ${show(a)}, got ${show(b)}`;
    }
}

async function compare({ readDXF: read, parts }, bytes, options, form) {
  const want = await outcome(readDXF, bytes, options, form);
  const got = await outcome(read, bytes, options, form);

  if (want.error !== got.error)
    return { want, difference: `want ${want.error ?? "a read"}, got ${got.error ?? "a read"}` };

  // A stream asks for no piece past the one that shows a file no read takes.
  if (want.seen.join() !== got.seen.join())
    return { want, difference: `want ${want.seen.length} pieces, got ${got.seen.length}` };

  return {
    want,
    difference: (want.read && difference(want.read, got.read)) ?? unlisted(parts, bytes),
  };
}

const { values: given } = parseArgs({
  options: {
    seed: { type: "string", default: "1" },
    seconds: { type: "string", default: "20" },
    backend: { type: "string", default: "both" },
    keep: { type: "string" },
    again: { type: "string" },
  },
});

function engineOf(call) {
  const { readDXF: read } = createEngine((name, ...args) => {
    const result = call(name, ...args);

    if (name.startsWith("tsdraft_import_dxf") && !result) throw new Error("Blood declined a DXF");

    return result;
  });

  return { readDXF: read, parts: dxfParts(call) };
}

const dxf = (...lines) => new TextEncoder().encode(lines.join("\n") + "\n");

const section = (name, ...lines) => ["0", "SECTION", "2", name, ...lines, "0", "ENDSEC"];

// An insert with a color of a book, on the second of two sheets.
const bookColor = (() => {
  const d = createDrawing();
  d.block("PART", {}, () => d.line([0, 0], [1, 1]));
  d.layout("One", { paper: "ARCH D" }, () => d.line([0, 0], [3, 4]));
  d.layout("Two", { paper: "ARCH D" }, () => d.insert("PART", [1, 1]));

  return new TextEncoder().encode(
    toDXF(d.build()).replace(
      /(\n *0\r?\nINSERT\r?\n[^]*?\n *8\r?\n[^\n]*\n)/,
      "$1 62\r\n1\r\n420\r\n16711680\r\n430\r\nPANTONE$$Red\r\n",
    ),
  );
})();

// A leader, by the place of each number in its record. A blank one is 0, and not what a missing one is.
const leader = (() => {
  const d = createDrawing();
  d.leaderStyle({ name: "NOTES", textHeight: 0.1, arrowSize: 0.1, landing: 0.2, gap: 0.05 });
  d.leader("M", { style: "NOTES", at: [10, 10], to: [5, 5] });
  const text = toDXF(d.build());
  const start = text.indexOf("CONTEXT_DATA{");
  const end = start + text.slice(start).search(/\r\n0\r\n[A-Z]/);

  return { before: text.slice(0, start), record: text.slice(start, end), after: text.slice(end) };
})();

const blanked = [40, 43, 45, 90, 140, 141, 145, 170, 171, 172, 174, 175, 272, 273, 290, 296].map(
  (code) => {
    const record = leader.record.replaceAll(new RegExp(`(\n${code}\r\n)[^\r]*`, "g"), "$1 ");

    return [Buffer.from(leader.before + record + leader.after), { geometry: true }, 0];
  },
);

// Two sheets with a picture each. The file has sheet B first, which says its picture holds nearly
// all the bytes a read may, so A has no room for its own, even in a read of A alone.
const spentFrame = (() => {
  const d = createDrawing();

  for (const name of ["A", "B"]) d.layout(name, { paper: "ARCH D" }, () => d.line([0, 0], [1, 1]));
  const data = frameData();
  const groups = data.toString("hex").match(/.{1,252}/g);
  const sizes = [100_662_912, data.length];

  return Buffer.from(
    toDXF(d.build()).replace(
      /(\n *0\r\n)LINE(\r\n[^]*?\n100\r\n)AcDbLine\r\n[^]*?(?=\n *0\r\n[A-Z])/g,
      (_, a, b) => {
        const lines = ["AcDbOle2Frame", "70", "2", "90", sizes.shift()];

        return `${a}OLE2FRAME${b}${[...lines, ...groups.flatMap((g) => ["310", g]), "1", "OLE"].join("\r\n")}\r`;
      },
    ),
  );
})();

// Files that once read otherwise, with their options and form.
const fixed = [
  [bookColor, { geometry: true, only: { layouts: ["One"] } }, 0],
  [bookColor, { only: { layouts: ["One"] } }, 0],
  [
    // The height of a linetype's text past the doubles.
    dxf(
      ...section(
        "TABLES",
        ..."0 TABLE 2 STYLE 0 STYLE 5 A1 100 AcDbTextStyleTableRecord".split(" "),
        ..."2 TALL 40 1e200 3 txt 0 ENDTAB".split(" "),
        ..."0 TABLE 2 LTYPE 0 LTYPE 5 A2 100 AcDbLinetypeTableRecord".split(" "),
        ..."2 GAS 70 0 73 2 40 1 49 0.5 74 2 75 0".split(" "),
        ..."340 A1 46 1e200 9 GAS 49 -0.5 74 0 0 ENDTAB".split(" "),
      ),
      "0",
      "EOF",
    ),
    { geometry: true },
    0,
  ],
  ...blanked,
  // An arc's partial flag that is no number.
  ...["x", " ", "0", "1"].map((flag) => [
    dxf(
      ...section(
        "ENTITIES",
        ..."0 ARC_DIMENSION 5 A1 100 AcDbEntity 8 0 100 AcDbDimension 2 *D1 70 5".split(" "),
        ..."100 AcDbArcDimension 13 1 23 0 15 0 25 0 40 0 41 1 70".split(" "),
        flag,
      ),
      "0",
      "EOF",
    ),
    { geometry: true },
    0,
  ]),
  // An entity no reader knows, past the room for geometry.
  [
    dxf(
      ...section(
        "ENTITIES",
        "0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n1\n".repeat(133_334) +
          "0\nACAD_PROXY_ENTITY\n5\nA1\n8\n0",
      ),
      "0",
      "EOF",
    ),
    { geometry: true },
    0,
  ],
  // Counts of what is left out, in the order the file has them.
  [
    dxf(
      ...section(
        "ENTITIES",
        ..."0 LINE 5 A0 8 0 10 0 20 0 11 1 21 1".split(" "),
        ..."0 ACAD_PROXY_ENTITY 5 A1 8 0 0 LINE 5 A2 8 0 60 1 10 0 20 0 11 1 21 1".split(" "),
        ..."0 XLINE 5 A3 8 0 10 0 20 0 30 0 11 0 21 0 31 1 0 ACAD_PROXY_ENTITY 5 A4 8 0".split(" "),
      ),
      "0",
      "EOF",
    ),
    { geometry: true },
    0,
  ],
  // The same where only some have a handle.
  [
    dxf(
      ...section(
        "ENTITIES",
        ..."0 3DFACE 5 A1 8 0 0 TOLERANCE 5 A2 8 0 0 SHAPE 5 A3 8 0 0 TOLERANCE 8 0".split(" "),
      ),
      "0",
      "EOF",
    ),
    { geometry: true },
    0,
  ],
  [
    spentFrame,
    { geometry: true, olePictures: true, oleObjects: true, only: { layouts: ["A"] } },
    0,
  ],
  // Lines too long for a read, which arrive in many pieces.
  [dxf("9".repeat(4_200_000)), {}, 65_536],
  [dxf(...section("ENTITIES", "0", "TEXT", "1", "x".repeat(1_100_000))), {}, 16_384],
];

// Names with every Latin-1 character but a line feed, a kind longer than a name is read, and more
// names and header variables than a document lists.
const wide = Array.from({ length: 256 }, (_, i) => (i === 10 ? "" : String.fromCharCode(i)));

const many = (count, line) => Array.from({ length: count }, (_, i) => line(i)).join("");

const documents = [
  "",
  "\r",
  "0",
  "\xef\xbb\xbf0\nEOF\n0\nLINE\n",
  "\xef\xbb\xbf\n0\nLINE\n-0\nCIRCLE\n",
  `0\n${"K".repeat(70)}\n0\n${"K".repeat(63)}\r\r\n0\n${" ".repeat(80)}\n`,
  wide
    .map((c) => `0\nA${c}b\n0\nSECTION\n2\n${c}hea${c}der${c}\n330\n${c}1f${c}\n0\nENDSEC\n`)
    .join(""),
  "0\nSECTION\n2\nHEADER\n" + wide.map((c) => `9\n${c}$V${c}v${c}\n5\n1\n`).join(""),
  many(66_000, (i) => `0\nK${i}\n5\n${i}\n`),
  "0\nSECTION\n2\nHEADER\n" + many(66_000, (i) => `9\n$V${i}\n70\n0\n`),
];

const engines = [];

if (given.backend !== "wasm") engines.push(["native", nativeEngine(engineOf)]);

if (given.backend !== "native") {
  const wasm = readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url));
  engines.push(["Wasm", await wasmEngine(wasm, engineOf)]);
}

const kept = new Map();

function keep(found, bytes, options, form) {
  const kind = found.replace(/[0-9a-f]{64}/g, "digest").replace(/\d+/g, "#");
  const held = kept.get(kind);
  kept.set(kind, {
    count: (held?.count ?? 0) + 1,
    ...(held && held.bytes.length <= bytes.length ? held : { found, bytes, options, form }),
    ...(held && { count: held.count + 1 }),
  });
}

if (given.again) {
  for (const name of readdirSync(given.again).filter((n) => n.endsWith(".dxf"))) {
    const bytes = new Uint8Array(readFileSync(join(given.again, name)));
    const notes = join(given.again, name.replace(/dxf$/, "options"));

    const { options, form = 0 } = existsSync(notes)
      ? deserialize(readFileSync(notes))
      : { options: { geometry: true } };

    for (const [backend, engine] of engines) {
      const { difference: found } = await compare(engine, bytes, options, form);
      console.log(`${backend} ${name}: ${found ?? "same"}`);

      if (found) keep(found, bytes, options, form);
    }
  }
} else {
  // The writer's fixtures have what the seeds lack, such as gradients.
  const written = cadFixtures.map(([, json]) => Buffer.from(toDXF(fromJSON(json))));
  const files = [...seedFiles(), ...written, bookColor];
  // A string and a stream of one-byte pieces of a large file take most of the time.
  const small = files.filter((f) => f.length < 100_000);

  for (const [backend, engine] of engines) {
    const next = random(Number(given.seed));
    const end = performance.now() + 1000 * Number(given.seconds);
    const count = { reads: 0, errors: 0 };

    for (const [bytes, options, form] of fixed) {
      const { difference: found } = await compare(engine, bytes, options, form);

      if (found) keep(found, bytes, options, form);
    }

    for (const text of documents) {
      const bytes = new Uint8Array(Buffer.from(text, "latin1"));
      const found = unlisted(engine.parts, bytes);

      if (found) keep(found, bytes);
    }

    while (performance.now() < end) {
      const list = next() < 0.8 ? small : files;
      let bytes = next() < 0.05 ? leftOut(next) : list[Math.floor(next() * list.length)];

      if (next() < 0.2) {
        for (let i = Math.floor(next() * 4); i > 0; i--) bytes = mutate(bytes, next);
      } else for (let i = 1 + Math.floor(next() * 6); i > 0; i--) bytes = bend(bytes, next);
      const options = next() < 0.6 ? { geometry: next() < 0.6 } : optionsFor(bytes, next);
      const coin = next();
      const size = (coin < 0.8 ? -1 : 1) * (2 + Math.floor(next() ** 3 * 40_000));
      const form = coin < 0.6 ? 0 : coin < 0.7 ? 1 : size;
      const { want, difference: found } = await compare(engine, bytes, options, form);
      count[want.error === undefined ? "reads" : "errors"]++;

      if (found) keep(found, bytes, options, form);
    }

    const total = count.reads + count.errors;
    console.log(`${backend}: ${total} broken files, ${count.errors} of them no read takes`);
    assert.ok(count.reads > 0 && count.errors > 0);
  }
}

const list = [...kept].toSorted((a, b) => b[1].count - a[1].count);

for (const [i, [, { count, found, bytes, options, form }]] of list.entries()) {
  console.log(`${count} × ${found}`);

  if (!given.keep) continue;
  mkdirSync(given.keep, { recursive: true });
  const name = join(given.keep, `${given.seed}-${i}-${found.replace(/[^\w]+/g, "-").slice(0, 60)}`);
  writeFileSync(name + ".dxf", bytes);
  // JSON would lose a -0, a NaN and an undefined.
  writeFileSync(name + ".options", serialize({ options, form }));
}

assert.equal(list.length, 0, `seed ${given.seed}: Blood and TypeScript differ`);
