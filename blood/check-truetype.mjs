// From blood/, build tsdraft.truetype_check.main to dist/ttf-check first.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isString } from "../src/guards.ts";
import { readTrueType } from "../src/truetype.ts";

const driver = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/ttf-check"));

const shipped = readFileSync(
  new URL("../cli/assets/fonts/JetBrainsMono-Regular.ttf", import.meta.url),
);

const codes = [
  0, 1, 32, 64, 65, 66, 67, 68, 69, 70, 71, 176, 177, 189, 200, 201, 769, 0x20ac, 0xfffd, 0xffff,
  0x10000, 0x1f600, 0x1f601, 0x10ffff, 0xffffffff,
];

let accepted = 0;
let rejected = 0;

function directory(file) {
  const tables = new Map();

  for (let i = 0; i < file.readUInt16BE(4); i++) {
    const entry = 12 + i * 16;
    const tag = file.toString("latin1", entry, entry + 4);

    if (!tables.has(tag)) tables.set(tag, { entry, at: file.readUInt32BE(entry + 8) });
  }

  return tables;
}

function compare(label, file, order, points = codes) {
  const font = readTrueType(file);
  let reason, program, probe;
  let wanted = order ?? [0];

  if (isString(font)) reason = font;
  else {
    const ids = points.map((code) => font.glyph(code));
    wanted = order ?? [...new Set([0, ...ids])];

    try {
      program = font.subset(wanted);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      reason = error.message;
    }

    const all = ids.concat(wanted);
    probe = {
      name: font.name,
      family: font.family ?? null,
      regular: font.regular,
      units: font.unitsPerEm,
      box: font.box,
      ascent: font.ascent,
      descent: font.descent,
      win_descent: font.winDescent ?? null,
      angle: font.italicAngle,
      cap: font.capHeight ?? null,
      glyphs: file.readUInt16BE(directory(file).get("maxp").at + 4),
      ids: all,
      advances: all.map((g) => font.advance(g)),
      boxes: all.map((g) => font.ink(g) ?? null),
    };
  }

  const args = [...points, "--", ...wanted].map(String);

  const result = spawnSync(driver, args, {
    input: file,
    maxBuffer: 16 * 1024 * 1024,
    timeout: 10000,
  });

  if (result.error) throw result.error;
  const message = result.stderr.toString().trimEnd();

  if (reason !== undefined) {
    assert.equal(result.status, 1, label + " expected refusal " + reason + " got " + message);
    assert.equal(message, reason, label);
    assert.equal(result.stdout.length, 0, label);
    rejected++;

    return;
  }

  assert.equal(result.status, 0, label + " " + message);
  const cut = result.stdout.indexOf(10);
  assert.ok(cut > 0, label);
  assert.deepEqual(JSON.parse(result.stdout.subarray(0, cut)), probe, label);
  const actual = result.stdout.subarray(cut + 1);

  if (!actual.equals(program)) {
    let at = 0;

    while (actual[at] === program[at]) at++;
    assert.fail(
      label +
        " subset differs at byte " +
        at +
        " (Blood " +
        actual[at] +
        ", TS " +
        program[at] +
        ")",
    );
  }

  let sum = 0;

  for (let i = 0; i < actual.length; i += 4) sum = (sum + actual.readUInt32BE(i)) >>> 0;
  assert.equal(sum, 0xb1b0afba, label);
  accepted++;
}

function words(...values) {
  const b = Buffer.alloc(2 * values.length);
  values.forEach((v, i) => b.writeUInt16BE(v & 65535, 2 * i));

  return b;
}

function longs(...values) {
  const b = Buffer.alloc(4 * values.length);
  values.forEach((v, i) => b.writeUInt32BE(v >>> 0, 4 * i));

  return b;
}

// Both delta and indexed format 4 segments. Include a zero even though
// the segment has a nonzero delta, and one out-of-range glyph.
const bmp = words(
  4,
  46,
  0,
  6,
  0,
  0,
  0,
  66,
  70,
  65535,
  0,
  65,
  68,
  65535,
  -64,
  1,
  1,
  0,
  4,
  0,
  2,
  0,
  5,
);

const wide = Buffer.concat([
  words(12, 0),
  longs(52, 0, 3, 65, 65, 2, 0x1f600, 0x1f601, 1, 0x10ffff, 0x10ffff, 12),
]);

function charMap(full) {
  return full
    ? Buffer.concat([words(0, 2, 3, 1), longs(20), words(0, 3), longs(20 + bmp.length), bmp, wide])
    : Buffer.concat([words(0, 1, 3, 1), longs(12), bmp]);
}

function names(records) {
  const parts = [words(0, records.length, 6 + 12 * records.length)];
  const text = [];
  let offset = 0;

  for (const [platform, language, id, value] of records) {
    const bytes =
      platform === 3 ? Buffer.from(value, "utf16le").swap16() : Buffer.from(value, "latin1");

    parts.push(words(platform, 1, language, id, bytes.length, offset));
    text.push(bytes);
    offset += bytes.length;
  }

  return Buffer.concat([...parts, ...text]);
}

// A tiny independent fixture with short loca, compact hmtx, shared
// components, a forward reference, hint bytes and a repeated point flag.
function tables(full = false) {
  const head = Buffer.alloc(54);
  head.writeUInt16BE(2048, 18);
  words(-80, -145, 1325, 1590).copy(head, 36);
  head.writeUInt32BE(0x12345678, 8);
  const hhea = Buffer.alloc(36);
  words(1404, -200).copy(hhea, 4);
  hhea.writeUInt16BE(2, 34);
  const os = Buffer.alloc(90);
  os.writeUInt16BE(3);
  os.writeUInt16BE(64, 62);
  os.writeUInt16BE(260, 76);
  os.writeUInt16BE(1260, 88);
  const simple = Buffer.concat([words(1, 10, -25, 490, 820, 2, 0), Buffer.from([0x39, 2])]);

  const composite = words(
    -1,
    -12,
    -5,
    500,
    904,
    0x129,
    3,
    0,
    0,
    0x4000,
    0x40,
    1,
    0,
    0x4000,
    0x4000,
    2,
    0x0001,
  );

  const nested = words(-1, 2, 3, 123, 456, 0x80, 1, 0, 0x4000, 0, 0, 0x4000);
  const tail = words(0, 12, -19, 546, 894, 2, 0xabba);
  const offsets = [0, 0, simple.length];
  offsets.push(offsets.at(-1) + composite.length);
  const last = offsets.at(-1) + nested.length;
  offsets.push(last, last, last + tail.length);

  return new Map([
    ["head", head],
    ["hhea", hhea],
    ["maxp", Buffer.concat([longs(65536), words(6), Buffer.from([31])])],
    ["hmtx", words(640, 30, 740, 20, -21, -31, 40, -50)],
    ["loca", words(...offsets.map((x) => x / 2))],
    ["glyf", Buffer.concat([simple, composite, nested, tail])],
    ["cmap", charMap(full)],
    ["OS/2", os],
    ["post", longs(0x30000, 0)],
    [
      "name",
      names([
        [3, 0x40c, 1, "Nom"],
        [3, 0x409, 1, "Mètre \u{1f600}"],
        [3, 0x409, 1, "Later"],
        [1, 0, 6, "A#(F)/[]%<> {}Face"],
        [3, 0, 6, "Later"],
      ]),
    ],
    ["cvt ", Buffer.from([9])],
    ["fpgm", Buffer.from([5, 1, 2])],
    ["prep", Buffer.alloc(0)],
  ]);
}

function pack(list) {
  const raw = Array.from(list);
  const header = Buffer.alloc(12 + 16 * raw.length);
  header.writeUInt32BE(65536);
  header.writeUInt16BE(raw.length, 4);
  let pos = header.length;
  const data = [header];

  for (const [i, [tag, part]] of raw.entries()) {
    const at = 12 + 16 * i;
    header.write(tag, at, 4, "ascii");
    header.writeUInt32BE(pos, at + 8);
    header.writeUInt32BE(part.length, at + 12);
    pos += part.length;
    data.push(part);
  }

  return Buffer.concat(data);
}

const tiny = pack(tables());
const rich = pack(tables(true));

assert.equal(readTrueType(tiny).name, "AFFace");

assert.equal(readTrueType(rich).glyph(0x1f601), 2);

compare("indexed format 4", tiny);

compare("format 12 preferred", rich, [0, 2]);

compare("reordered subset", tiny, [0, 5, 4, 3, 2, 1]);

compare("empty glyph only", tiny, [0]);

compare("no glyph zero", tiny, []);

compare("wrong initial glyph", tiny, [1]);

compare("duplicate", tiny, [0, 5, 5]);

compare("out of range", tiny, [0, 6]);

compare("duplicate table", pack([...tables(), ["head", Buffer.of(0)]]));

const long = tables();

long.set(
  "loca",
  longs(...Array.from({ length: 7 }, (_, i) => long.get("loca").readUInt16BE(i * 2) * 2)),
);

long.get("head").writeUInt16BE(1, 50);

compare("long loca", pack(long));

// A forward chain exercises the explicit traversal stack before it can
// unwind to check depth. Include the largest representable glyph count.
function chain(depth, circular = false) {
  const count = depth + 1;
  const list = tables();
  const loca = Buffer.alloc(4 * (count + 1));
  const glyf = Buffer.alloc(16 * count);

  for (let i = 0; i < count; i++) {
    loca.writeUInt32BE(16 * i, 4 * i);

    if (i < depth || circular) {
      glyf.writeInt16BE(-1, 16 * i);
      glyf.writeUInt16BE((i + 1) % count, 16 * i + 12);
    }
  }

  loca.writeUInt32BE(glyf.length, 4 * count);
  list.get("head").writeUInt16BE(1, 50);
  list.get("maxp").writeUInt16BE(count, 4);
  list.set("hmtx", Buffer.alloc(2 * (count + 2)));
  list.set("loca", loca);
  list.set("glyf", glyf);

  return pack(list);
}

compare("allowed depth", chain(16), [0]);

compare("one level too deep", chain(17));

compare("longest chain", chain(65534));

compare("longest cycle", chain(65534, true));

for (const [tag] of tables()) {
  const list = tables();
  list.delete(tag);
  compare("missing " + tag, pack(list));
  const { entry } = directory(tiny).get(tag);
  const copy = Buffer.from(tiny);
  copy.writeUInt32BE(0xffffffff, entry + 8);
  compare("past end " + tag, copy);
  list.set(tag, Buffer.alloc(0));
  compare("short " + tag, pack(list));
}

function change(tag, offset, value, size = 2, full = false) {
  const list = tables(full);
  list.get(tag).writeUIntBE(value, offset, size);
  compare([tag, offset, value].join(" "), pack(list));
}

for (const permission of [2, 4, 6, 8, 10, 12, 256, 512, 768]) change("OS/2", 8, permission);

for (const em of [0, 15, 16, 16384, 16385]) change("head", 18, em);

change("head", 50, 2);

change("head", 44, 1);

change("post", 4, 0xfff38000, 4);

change("hhea", 34, 0);

change("hhea", 34, 8);

change("maxp", 4, 0);

change("loca", 4, 0xffff);

change("glyf", 28, 2);

change("glyf", 28, 6);

change("glyf", 12, 65535);

change("glyf", 14, 8, 1);

change("cmap", 2, 65535);

change("cmap", 4, 1);

change("cmap", 8, 0xffffffff, 4);

change("cmap", 18, 5);

change("cmap", 18, 0);

change("cmap", 48, 0xffff);

change("cmap", 20 + bmp.length + 12, 0xffffffff, 4, true);

change("name", 4, 0xffff);

compare("variable face", pack(tables().set("fvar", Buffer.alloc(0))));

compare("family fallback", pack(tables().set("name", names([[3, 1, 1, "ÅFont []".repeat(30)]]))));

for (const version of [0, 0x4f54544f, 0x74727565, 0x74746366]) {
  const copy = Buffer.from(tiny);
  copy.writeUInt32BE(version);
  compare("version " + version, copy);
}

for (const n of [0, 1, 4, 11, 12, 35, tiny.length - 1]) compare("short " + n, tiny.subarray(0, n));

const face = readTrueType(shipped);

assert.equal(face.name, "JetBrainsMono-Regular");

const order = [0, ...Array.from("AÉ°±½", (c) => face.glyph(c.codePointAt(0)))];

compare("licensed face", shipped, order);

const layout = directory(shipped);
const glyphs = shipped.readUInt16BE(layout.get("maxp").at + 4);

compare(
  "every glyph",
  shipped,
  Array.from({ length: glyphs }, (_, g) => g),
  Array.from({ length: 4096 }, (_, i) => i),
);

const large = shipped.readInt16BE(layout.get("head").at + 50);

const start = (g) =>
  layout.get("glyf").at +
  (large
    ? shipped.readUInt32BE(layout.get("loca").at + 4 * g)
    : 2 * shipped.readUInt16BE(layout.get("loca").at + 2 * g));

const composites = [];

for (let g = 0; g < glyphs; g++) {
  if (start(g + 1) > start(g) && shipped.readInt16BE(start(g)) < 0) composites.push(g);
}

const cycle = Buffer.from(shipped);

const a = face.glyph(201),
  b = face.glyph(200);

cycle.writeUInt16BE(b, start(a) + 12);

cycle.writeUInt16BE(a, start(b) + 12);

compare("cycle", cycle);

const deep = Buffer.from(shipped);

for (let i = 0; i < 19; i++) deep.writeUInt16BE(composites[i + 1], start(composites[i]) + 12);

compare("deep chain", deep);

const unordered = Buffer.from(shipped);

unordered.writeUInt16BE(65535, start(face.glyph(65)) + 10);

compare("unordered contours", unordered);

let seed = 17;

function random(n) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;

  return Math.floor((seed / 2 ** 32) * n);
}

for (let i = 0; i < 400; i++) {
  const file = i < 100 ? shipped.subarray(0, random(shipped.length)) : Buffer.from(shipped);

  for (let j = 0; i >= 100 && j < 4; j++)
    file.writeUInt32BE(random(2 ** 32), random(file.length - 3));
  compare("mutation " + i, file);
}

console.log(
  "Matched " + accepted + " TrueType faces and subsets, and " + rejected + " refusal messages.",
);
