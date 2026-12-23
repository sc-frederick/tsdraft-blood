import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as reference from "../src/index.ts";
import { textInk } from "../src/text-font.ts";
import { fontAPI } from "./font-api.mjs";

const file = "JetBrainsMono-Regular.ttf";
const bytes = readFileSync(new URL("../cli/assets/fonts/" + file, import.meta.url));

function table(tag) {
  for (let i = 0; i < bytes.readUInt16BE(4); i++) {
    const p = 12 + 16 * i;

    if (bytes.toString("latin1", p, p + 4) === tag) return bytes.readUInt32BE(p + 8);
  }

  assert.fail("Missing table " + tag);
}

function altered(tag, offset, value) {
  const copy = Buffer.from(bytes);
  copy.writeUInt16BE(value, table(tag) + offset);

  return copy;
}

function familyInitial(value) {
  const start = table("name");
  const strings = start + bytes.readUInt16BE(start + 4);
  const copy = Buffer.from(bytes);

  for (let i = 0; i < bytes.readUInt16BE(start + 2); i++) {
    const entry = start + 6 + 12 * i;

    if (bytes.readUInt16BE(entry) === 3 && bytes.readUInt16BE(entry + 6) === 1)
      copy.writeUInt16BE(value, strings + bytes.readUInt16BE(entry + 10));
  }

  return copy;
}

function outcome(fn, args) {
  try {
    return { value: fn(...args) };
  } catch (error) {
    return { error: error.constructor, message: error.message };
  }
}

export function checkFontAPI(call) {
  const hits = new Set();
  let completed = 0;

  const api = fontAPI((symbol, input, capacity, optional) => {
    assert.equal(symbol, "tsdraft_font");
    const answer = call(symbol, input, capacity, optional);

    if (answer?.length) {
      hits.add(input[0]);
      completed++;
    }

    return answer;
  });

  function check(name, ...args) {
    const expected = outcome(reference[name], args);
    const before = completed;
    const result = outcome(api[name], args);
    assert.deepEqual(result, expected, name);
    assert.equal(completed, before + 1, name + " must finish in Blood");

    if (name === "readTextFont" && result.value) {
      assert(Object.isFrozen(result.value));

      const actual = textInk(result.value),
        wanted = textInk(expected.value);

      assert.notEqual(actual.id, wanted.id);
      assert.deepEqual({ ...actual, id: 0 }, { ...wanted, id: 0 });
    }

    return result.value;
  }

  const face = check("readTextFont", file, bytes);
  const other = reference.readTextFont("other.ttf", bytes);
  const again = check("readTextFont", file, bytes);
  const international = check("readTextFont", "Ångström.ttf", familyInitial(0x00c5));
  assert(international.family.startsWith("Å"));

  const alias = check(
    "withTextFonts",
    { textStyles: [{ family: international.family.toLowerCase(), font: "D:/ÅNGSTRÖM.TTF" }] },
    [international],
  );

  assert.equal(api.textFontOf(alias.textStyles[0]), international);
  check("readTextFont", file, familyInitial(0x0301));
  assert.notEqual(again, face);
  assert.notEqual(textInk(again).id, textInk(face).id);
  assert.equal(api.textFontOf, reference.textFontOf);

  for (const invalid of [
    "face.otf",
    "sub/face.ttf",
    "X:\\face.ttf",
    ".TTF",
    "N\u0000.ttf",
    "N".repeat(252) + ".ttf",
  ])
    check("readTextFont", invalid, bytes);

  for (const input of [
    null,
    new Uint8Array(5),
    bytes.subarray(0, 70),
    altered("OS/2", 8, 2),
    altered("head", 44, 1),
    altered("name", 2, 0),
  ])
    check("readTextFont", file, input);

  for (const font of [...Object.keys(reference.FONTS), "Unknown", "constructor", face.family, ""]) {
    for (const bold of [false, true]) {
      check("capHeightOf", font, bold);
      check("pdfFace", font, undefined, bold);
    }

    check("boldFontKey", font);
  }

  for (const font of [face.family, "Arial", "romans.shx", "Other"]) {
    check("pdfFace", font, bytes, true);
    check("pdfFace", font, bytes.subarray(0, 16));
    check("pdfFace", font, altered("OS/2", 8, 2));
  }

  const base = { name: "Measured", family: face.family, font: file };

  const drawing = {
    layers: [],
    textStyles: [
      base,
      { font: "X:\\FONT\\" + file.toUpperCase() },
      { family: face.family.toLowerCase() },
      { ...base, font: "other.ttf" },
      { ...base, glyphFile: true },
      { ...base, bigFont: "other.shx" },
      { ...base, font: "other.otf" },
      { ...base, family: "Unknown" },
      { font: "arial.ttf" },
      { font: "other.ttf" },
    ],
  };

  const first = check("withTextFonts", drawing, [face, other]);
  assert.notEqual(first, drawing);
  assert.equal(first.layers, drawing.layers);
  assert.equal(first.textStyles[5], drawing.textStyles[5]);
  assert.equal(reference.textFontOf(first.textStyles[0]), face);
  assert.equal(api.textFontOf(first.textStyles[1]), face);
  assert.equal(api.textFontOf(first.textStyles[2]), face);
  assert.equal(first.textStyles.filter(api.textFontOf).length, 3);
  assert.equal(check("withTextFonts", first, [face, other]), first);
  assert.equal(check("withTextFonts", first, []).textStyles.filter(api.textFontOf).length, 0);
  assert.equal(check("withTextFonts", first, [other]).textStyles.filter(api.textFontOf).length, 3);
  assert.equal(api.textFontOf(check("withTextFonts", first, [again]).textStyles[0]), again);
  assert.equal(api.textFontOf(first.textStyles[0]), face);
  assert.throws(() => api.withTextFonts(first, [{ ...face }]), TypeError);

  const paragraph = {
    value: "A Dog Ø\\P123",
    height: 1.2345675,
    width: 6.1234565,
    at: [5, 4],
    columns: { count: 2, height: 5 },
    font: "Arial",
    fileFont: other,
  };

  for (const style of [
    undefined,
    null,
    35,
    { font: null },
    { font: 4, widthFactor: 0, obliqueAngle: "no" },
    ...first.textStyles,
  ]) {
    const styled = check("paragraphInStyle", paragraph, style);
    assert.equal(styled.at, paragraph.at);
    assert.equal(styled.columns, paragraph.columns);
    assert.equal(styled.fileFont, reference.paragraphInStyle(paragraph, style).fileFont);
  }

  const styled = api.paragraphInStyle(paragraph, first.textStyles[0]);
  assert.equal(styled.fileFont, face);
  const layout = reference.layoutParagraph(styled);
  assert.deepEqual(
    layout,
    reference.layoutParagraph({ ...styled, fileFont: reference.readTextFont(file, bytes) }),
  );
  check("paragraphColumnsHeld", styled, layout);

  for (const columns of [
    {},
    { count: 0 },
    { count: 1.9, height: 3.4567895 },
    { count: NaN, gutter: Infinity },
    { count: 2000, gutter: -1 },
    { heights: [], gutter: null },
    { heights: [4, -3, NaN, 5.1234565], count: 1 },
    { heights: Array(1001).fill(25) },
  ]) {
    for (const boxes of [
      [],
      [
        [0, -2, 3, 4],
        [4, 1, 7, 4],
        [8, 0, 11, 9],
      ],
    ])
      check("paragraphColumnsHeld", { ...paragraph, columns }, { columns: boxes });
    check("paragraphGutter", columns, -0);
    check("paragraphGutter", columns, 3.75);
  }

  assert.equal(api.paragraphColumnsHeld({}, {}), undefined);

  for (const rotation of [
    undefined,
    NaN,
    -0,
    1e-6,
    45,
    90,
    89.999999,
    180,
    270,
    -719.99,
    359.9999996,
    1e30,
  ]) {
    check("paragraphDirection", rotation);
    const p = { rotation, at: [4, -2] };

    const place = api.placer(p),
      expected = reference.placer(p);

    p.at[0] = 99;

    for (const [x, y] of [
      [0, 0],
      [-2.25, 0.75],
      [4, -5],
    ])
      assert.deepEqual(place(x, y), expected(x, y));
  }

  for (const align of [undefined, "left", "center", "right", "other"])
    for (const valign of [undefined, "top", "middle", "bottom", "other"])
      check("paragraphAttachment", { align, valign });

  for (const attachment of [NaN, Infinity, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 3.5])
    check("attachmentPlace", attachment);

  for (const lineSpacingStyle of ["exactly", "atLeast", undefined])
    check("lineSpacingStyleCode", { lineSpacingStyle });

  for (const text of [
    "",
    "A{\\L%%d}",
    "📐.SHX",
    "ÉCOLE.Shx",
    "\ufeffAB",
    "\u0000\n",
    "x".repeat(4097),
  ]) {
    check("underline", text);
    check("bold", text, "Times New Roman");
    check("shxFileKey", text);
  }

  for (const mode of [undefined, NaN, 0, 4, 5, 31, 32, 35, 65, 67, 68, 96, 100, 101, 1.5, 1e30])
    for (const size of [0, -10, 12, Infinity]) check("pointStyleOf", mode, size);

  for (const text of [
    "",
    "0",
    "00fe",
    "\u00a0 fF \n",
    " \u2003f",
    "\t123az",
    "FAé",
    "ffffffffffffffff",
    "00000000000000000",
  ])
    for (const limit of [undefined, -1n, 255n, 256n, 0xffffffffffffffffn, 1n << 64n])
      check("handleText", text, limit);
  assert.deepEqual(hits, new Set(Array.from({ length: 17 }, (_, i) => i + 1)));

  let reads = 0;

  const getter = {
    get font() {
      reads++;

      return file;
    },
  };

  assert.equal(
    api.textFontOf(api.withTextFonts({ textStyles: [getter] }, [face]).textStyles[0]),
    face,
  );
  assert.equal(reads, 2);
  let skipped = 0;
  const box = [0, 0, 0, 1];
  Object.defineProperty(box, 0, {
    get() {
      skipped++;

      return 0;
    },
  });
  api.paragraphColumnsHeld(paragraph, { columns: [box] });
  assert.equal(skipped, 1);
  assert.equal(api.underline("\ud800"), reference.underline("\ud800"));
  assert.equal(api.handleText("00ff", 200), reference.handleText("00ff", 200));
}
