// From blood/, run node check-embed.mjs dist/library-check.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { createDrawing, svgToPDF, toSVG } from "../src/index.ts";
import { readTrueType } from "../src/truetype.ts";

const binary = resolve(process.argv[2] ?? resolve(import.meta.dirname, "dist/library-check"));

const file = readFileSync(
  new URL("../cli/assets/fonts/JetBrainsMono-Regular.ttf", import.meta.url),
);

const face = readTrueType(file);

assert.equal(face.family, "JetBrains Mono");

assert.equal(face.glyph(0x2205), 0);

assert.notEqual(face.glyph(0xd8), 0);

const tmp = mkdtempSync(join(tmpdir(), "blood-embed-"));
const json = join(tmp, "fonts.json");
let checked = 0;

function run(pages, compressed, ok = true) {
  const args = ["pdf", "--fonts", json];

  if (compressed) args.push("--compress");

  for (const [i, svg] of pages.entries()) {
    const path = join(tmp, "sheet " + i + ".svg");
    writeFileSync(path, svg);
    args.push(path);
  }

  const result = spawnSync(binary, args, { maxBuffer: 32 * 1024 * 1024, timeout: 30000 });

  if (result.error) throw result.error;
  assert.equal(result.status, ok ? 0 : 1, result.stderr.toString());

  if (!ok) assert.equal(result.stdout.length, 0);

  return result.stdout;
}

function same(actual, expected, label) {
  if (actual.equals(expected)) return;
  let at = 0;

  while (actual[at] === expected[at]) at++;
  const near = (b) => Buffer.from(b).toString("latin1", Math.max(0, at - 40), at + 80);
  assert.fail(
    label + " differs at byte " + at + "\nBlood " + near(actual) + "\nTypeScript " + near(expected),
  );
}

function check(label, pages, fonts, embedded) {
  const encoded = Object.entries(fonts).map(([name, b]) => [name, b.toString("base64")]);
  writeFileSync(json, JSON.stringify(Object.fromEntries(encoded)));
  const normal = run(pages, false);
  same(normal, svgToPDF(pages, { fonts }), label);
  const text = normal.toString("latin1");
  assert.equal(text.match(/\/Subtype \/Type0 /g)?.length ?? 0, embedded, label);

  // Deflate encoders can choose different blocks. Compare every raw stream,
  // then use the verified compressed bytes to check offsets and the PDF ID.
  const compressed = run(pages, true);

  const streams = [
    ...compressed
      .toString("latin1")
      .matchAll(/<< \/Length (\d+) \/Filter \/FlateDecode[^\r\n]* >>\nstream\n/g),
  ];

  assert.equal(streams.length, pages.length + 3 * embedded, label);
  let at = 0;

  const expected = svgToPDF(pages, {
    fonts,
    deflate(raw) {
      const m = streams[at++];
      const start = m.index + m[0].length;
      const data = compressed.subarray(start, start + Number(m[1]));
      same(inflateSync(data), raw, label + " stream " + at);

      return data;
    },
  });

  assert.equal(at, streams.length, label);
  same(compressed, expected, label + " compressed");
  checked += 2;

  return text;
}

function sheet(label, ...runs) {
  return (
    '<svg data-picture="3" data-layout="' +
    label +
    '" data-paper="ANSI A" viewBox="0 -8.5 11 8.5">' +
    runs.join("") +
    "</svg>"
  );
}

function runText(name, text, bold = false) {
  const weight = bold ? ' font-weight="bold"' : "";

  return (
    '<text fill="#123456" data-layer="Notes" data-font="' +
    name +
    '" data-height="0.375" textLength="2.1"' +
    weight +
    ">" +
    text +
    "</text>"
  );
}

function table(bytes, name) {
  for (let i = 0; i < bytes.readUInt16BE(4); i++) {
    const p = 12 + 16 * i;

    if (bytes.toString("ascii", p, p + 4) === name) return p;
  }

  assert.fail("Missing table " + name);
}

// Replace only the mapping in a private test copy. Two characters share
// the same glyph, one is supplementary and no question mark is available.
function remap(groups) {
  const cmap = Buffer.alloc(28 + 12 * groups.length);
  cmap.writeUInt16BE(1, 2);
  cmap.writeUInt16BE(3, 4);
  cmap.writeUInt16BE(10, 6);
  cmap.writeUInt32BE(12, 8);
  cmap.writeUInt16BE(12, 12);
  cmap.writeUInt32BE(cmap.length - 12, 16);
  cmap.writeUInt32BE(groups.length, 24);

  for (const [i, [first, last, glyph]] of groups.entries()) {
    cmap.writeUInt32BE(first, 28 + 12 * i);
    cmap.writeUInt32BE(last, 32 + 12 * i);
    cmap.writeUInt32BE(glyph, 36 + 12 * i);
  }

  const copy = Buffer.concat([file, cmap]);
  const p = table(copy, "cmap");
  copy.writeUInt32BE(file.length, p + 8);
  copy.writeUInt32BE(cmap.length, p + 12);

  return copy;
}

try {
  const drawing = createDrawing({ units: "in" });
  drawing.textStyle({ name: "NOTE", font: "Arial" });
  drawing.layout("A", { paper: "ANSI A" }, () => {
    drawing.text([1, 2], "45° ±½ Ø ∅ ℄", { height: 0.25, style: "NOTE" });
    drawing.text([1, 1.5], "ÉÀÇ àéü ĀŁ≥Δ", { height: 0.25, style: "NOTE" });
    drawing.text([1, 1], "TXT", { height: 0.25 });
  });
  const svg = toSVG(drawing.build(), { layout: "A" });

  const other = sheet(
    "B",
    runText("Arial", "∅Ø龍龍?"),
    runText("Arial", "Another"),
    runText("Arial", "Bold", true),
    runText("Consolas", "Stand-in"),
  );

  const pdf = check(
    "drawing with repeated faces",
    [svg, other, svg],
    { "Arial Bold": file, "txt.shx": file, Arial: file },
    2,
  );

  assert.match(pdf, /\/BaseFont \/[A-Z]{6}\+JetBrainsMono-Regular /);
  assert.match(pdf, /\/BaseFont \/Courier /);

  const fallback = check(
    "missing glyphs",
    [sheet("C", runText("Arial", "∅Ø龍龍?&#9;"))],
    { Arial: file },
    1,
  );

  assert.match(fallback, /<000100010002000200020002> Tj/);
  assert.match(fallback, /<0001> <00D8>/);
  assert.match(fallback, /<0002> <003F>/);

  const custom = sheet(
    "Custom",
    runText(face.family, "Natural"),
    runText(face.family, "Bold", true),
    runText("Other", "No match"),
  );

  check(
    "supplied family",
    [custom],
    { [face.family]: file, "JetBrains Mono Bold": file, Other: file },
    1,
  );
  const restricted = Buffer.from(file);
  restricted.writeUInt16BE(2, restricted.readUInt32BE(table(restricted, "OS/2") + 8) + 8);
  check(
    "refused and missing files",
    [svg, other],
    { Arial: restricted, "Arial Bold": Buffer.of(1, 2, 3), "txt.shx": file },
    0,
  );

  // If the substitute gives no cap height, use the named CAD metrics,
  // including distinct bold capitals for Courier New and Times New Roman.
  const unstated = Buffer.from(file);
  unstated.writeUInt16BE(0, unstated.readUInt32BE(table(unstated, "OS/2") + 8) + 88);
  const families = ["Times New Roman", "Courier New", "Verdana"];

  const substitutions = Object.fromEntries(
    families.flatMap((name) => [
      [name, unstated],
      [name + " Bold", unstated],
    ]),
  );

  const styled = families.flatMap((name) => [
    runText(name, "Italic?"),
    runText(name, "Bold", true),
  ]);

  check("CAD capitals", [sheet("Faces", ...styled)], substitutions, 6);

  check(
    "empty run reserves a face",
    [sheet("Empty", runText("Arial", ""), runText("Courier New", "Z"))],
    { Arial: file },
    1,
  );

  const glyph = face.glyph(65);

  const alias = remap([
    [65, 65, glyph],
    [0x1f600, 0x1f600, glyph],
  ]);

  const shared = check(
    "shared glyph and CID zero",
    [sheet("Shared", runText("Arial", "A😀A??龍"))],
    { Arial: alias },
    1,
  );

  assert.match(shared, /<000100020001000000000000> Tj/);
  assert.match(shared, /<0002> <D83DDE00>/);

  const alphabet = Array.from({ length: 512 }, (_, i) => String.fromCodePoint(i + 160)).join("");

  const long = check(
    "multi-block CMap and split text",
    [sheet("Long", runText("Calibri", alphabet + "ABC".repeat(12000)))],
    { Calibri: file },
    1,
  );

  assert.ok((long.match(/100 beginbfchar/g)?.length ?? 0) > 1);
  assert.equal(long.match(/> Tj\n/g)?.length, 2);

  // Native font units give exact half ties when the em is a power of two.
  // The descriptor uses Math.round; widths and angle use real(..., 3).
  const fractional = Buffer.from(file);
  const at = (name) => fractional.readUInt32BE(table(fractional, name) + 8);
  fractional.writeUInt16BE(2048, at("head") + 18);
  fractional.writeInt16BE(-384, at("hhea") + 6);
  fractional.writeInt32BE(-8192, at("post") + 4);
  fractional.writeUInt16BE(1152, at("OS/2") + 88);
  fractional.writeUInt16BE(1088, at("hmtx"));
  check(
    "fractional metrics and nonregular family",
    [custom, other],
    { Arial: fractional, [face.family]: fractional },
    1,
  );

  // All of the supplementary characters here use one outline. The last
  // one overflows the character budget; the code for ? is still available.
  const many = Array.from({ length: 65001 }, (_, i) => 0x10000 + i);
  const groups = many.map((code) => [code, code, glyph]);
  groups.unshift([63, 63, face.glyph(63)]);
  const text = many.map((c) => String.fromCodePoint(c)).join("") + "?";

  const full = check(
    "character limit",
    [sheet("Limit", runText("Arial", text))],
    { Arial: remap(groups) },
    1,
  );

  assert.match(full, /<FDE9> <003F>/);
  assert.match(full, /FDE8FDE9FDE9> Tj/);

  for (const bad of [[], { Arial: 1 }, { Arial: "?" }]) {
    writeFileSync(json, JSON.stringify(bad));
    run([svg], false, false);
  }

  console.log("Matched " + checked + " embedded-font PDFs and rejected 3 malformed font maps.");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
