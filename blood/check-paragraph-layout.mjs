import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FONT_METRICS_RANGES } from "../src/font-metrics.ts";
import { FONTS } from "../src/fonts.ts";
import * as reference from "../src/paragraphs.ts";
import { readTextFont, registerTextFont, textInk } from "../src/text-font.ts";
import { fontTables } from "./paragraph-fonts.mjs";
import { layoutScopes } from "./paragraph-layout.mjs";

const file = "JetBrainsMono-Regular.ttf";

const fileFont = readTextFont(
  file,
  readFileSync(new URL(`../cli/assets/fonts/${file}`, import.meta.url)),
);

const kinds = [
  ["layoutParagraph", "measureParagraph"],
  ["layoutCellText"],
  ["layoutDimensionText", "measureDimensionText"],
];

const words = [
  "A",
  "GENERAL NOTES",
  "THE CONTRACTOR SHALL FIELD VERIFY ALL DIMENSIONS",
  "Åg",
  "jy_",
  "~",
  "¨",
  "∅",
  "é中",
  "ÿ¿",
  "W".repeat(40),
  "\ud83d\ude00",
  "A\ud83d\ude00B",
  "\ud83d",
  "\ude00",
  "\ud83d\ud83d\ude00\ude00",
  "\ue900",
  "\u007f",
  "\u00ad",
  "%%c",
  "%%d",
  "%%%",
  "{",
  "}",
  "\\",
];

const breaks = [
  " ",
  " ",
  " ",
  "  ",
  "     ",
  "\u00a0",
  " \u00a0 ",
  "\\~",
  "\t",
  "\t\t",
  " \t ",
  "\\P",
  "\\P",
  "\\P\\P",
  " \\P ",
  "\\N",
  "\n",
  "\u2003",
  "",
  "",
];

const separators = ["/", "#", "^", ""];
const parts = ["1", "12", "A", "gy", "", " ", "   ", "+0.10", "é", "中", "\ud83d\ude00", "\ud83d"];

const stacks = separators.flatMap((s) => [
  ...parts.map((part) => `\\S${part}${s}2;`),
  ...parts.map((part) => `\\S13${s}${part};`),
]);

const fonts = Object.keys(FONTS);

const codes = [
  ..."LlOoKk".split("").map((c) => `\\${c}`),
  ...["0.5x", "2x", "1.5", "0.1", "0.000001", "0.0000001x", "999999999999999x"].map(
    (n) => `\\H${n};`,
  ),
  ...["0.8", "1", "2.5", "0.001"].map((n) => `\\W${n};`),
  ...["0", "-0", "15", "-20", "84.9", "-85", "07.50"].map((n) => `\\Q${n};`),
  ...["0", "1", "2"].map((n) => `\\A${n};`),
  ...["1", "256", "0", "7"].map((n) => `\\C${n};`),
  "\\c16711680;",
  ...fonts.flatMap((f) =>
    f.endsWith(".shx") ? [`\\F${f};`] : [`\\f${f};`, `\\f${f}|b1;`, `\\f${f}|b1|i1;`],
  ),
  "\\fNothing;",
  "\\Fnothing.shx;",
  "\\Fnothing.shx|b1;",
  "\\fJetBrains Mono;",
];

const properties = [
  "ql",
  "qc",
  "qr",
  "qj",
  "qj",
  "qd",
  "qd",
  "q*",
  "i1",
  "i-1,l1",
  "xi-3,l3,t3",
  "l2",
  "l2,r2",
  "l100",
  "r100",
  "i-5",
  "l-1",
  "xi0,l0,t0",
  "t1,2,3.5",
  "t3,1,2",
  "t1,1,1",
  "xt4,8,12",
  "tz",
  "b1",
  "b0.01,a2",
  "b-1",
  "a1",
  "b0",
  "sm1.5",
  "sm0.25",
  "sm0.1",
  "se0.5",
  "se3",
  "se0",
  "sa0.5",
  "sa4",
  "s*",
  "x",
  "l999999999999999999",
  "b999999999999999999,a999999999999999999",
].map((p) => `\\p${p};`);

const lengths = [0.05, 0.5, 1, 2, 3.75, 8, 20, 50];

/** The same numbers on every run and machine. */
function random(seed) {
  let state = seed;

  return (below) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

    return Math.floor((state / 2 ** 32) * below);
  };
}

/** A paragraph of `next`'s choice. */
export function drawnParagraph(next) {
  const one = (list) => list[next(list.length)];
  const some = (odds, make) => (next(odds) ? undefined : make());
  const count = 1 + next(next(4) ? 8 : 40);
  const plain = next(5) === 0;
  let value = "";
  let open = 0;

  for (let i = 0; i < count; i++) {
    const k = plain ? 12 + next(8) : next(20);

    if (k < 5) value += one(codes);
    else if (k < 7) value += one(properties);
    else if (k < 9) value += one(stacks);
    else if (k === 9) {
      value += "{";
      open++;
    } else if (k === 10 && open > 0) {
      value += "}";
      open--;
    } else if (k < 16) value += plain ? one(words.slice(0, 11)) : one(words);
    else value += one(plain ? breaks.slice(0, 11) : breaks);
  }

  value += "}".repeat(open);
  const height = next(40) ? one([0.09375, 0.125, 0.2, 1, 2.5, 7.0000004]) : one(odd);

  const width = some(3, () =>
    next(30) ? one(lengths) * (height > 0 && height < 1e3 ? height : 1) * 4 : one(odd),
  );

  return {
    value,
    height,
    ...(next(3) && { width: width ?? one(lengths) }),
    ...(next(3) && { font: next(30) ? one(fonts) : one(["Nothing", "", "constructor"]) }),
    ...(next(12) === 0 && { fileFont }),
    ...(next(3) === 0 && { widthFactor: next(10) ? one([0.8, 1, 1.25, 0.1]) : one(odd) }),
    ...(next(3) === 0 && { obliqueAngle: next(10) ? one([15, -15, 0.5, 84]) : one(odd) }),
    ...(next(2) && { align: one(["left", "center", "right"]) }),
    ...(next(2) && { valign: one(["top", "middle", "bottom"]) }),
    ...(next(3) === 0 && { lineSpacing: next(10) ? one([0.25, 0.9, 1.5, 4]) : one(odd) }),
    ...(next(3) === 0 && { lineSpacingStyle: one(["exactly", "at-least"]) }),
    ...(next(2) && { at: [one([0, -3.5, 1234.56789]), one([0, 7.25, -0.000123])] }),
    ...(next(2) && { rotation: one([0, 90, 180, -33.12345651, 45]) }),
    ...(next(4) === 0 && { columns: drawnColumns(one, next) }),
  };
}

const odd = [0, -0, -1, 1e-7, 5e-7, 1e14, 1e15, 1e16, 1e300, NaN, Infinity, -Infinity, "1", null];

function drawnColumns(one, next) {
  const gutter = next(2) && { gutter: next(10) ? one([0, 0.5, 2.0000004]) : one(odd) };
  const height = next(15) ? one(lengths) : one(odd);

  if (next(3) === 0) return { height, ...gutter };

  if (next(2))
    return { count: next(10) ? 1 + next(5) : one([0, 2.5, 1000, 1e9]), height, ...gutter };

  return {
    heights: Array.from({ length: next(5) }, () => (next(15) ? one(lengths) : one(odd))),
    ...gutter,
  };
}

export function checkParagraphLayout(engine, { cases = 5000, seed = 20261224 } = {}) {
  /** Both give one result, or throw one error. */
  function same(name, paragraph) {
    let expected;

    try {
      expected = reference[name](paragraph);
    } catch (error) {
      assert.throws(() => engine[name](paragraph), { name: error.name, message: error.message });

      return;
    }

    const actual = engine[name](paragraph);

    try {
      assert.deepEqual(actual, expected);
      // Key order too, which a caller sees in JSON.
      assert.equal(JSON.stringify(actual), JSON.stringify(expected));
    } catch (error) {
      error.message = `${name} ${JSON.stringify(paragraph).slice(0, 600)}\n${error.message}`;
      throw error;
    }

    return actual;
  }

  function check(paragraph) {
    for (const kind of kinds) for (const name of kind) same(name, paragraph);
  }

  assert.equal(
    readFileSync(new URL("./paragraph-fonts.blood", import.meta.url), "utf8"),
    fontTables(),
    "Run node blood/paragraph-fonts.mjs",
  );

  const alias = registerTextFont({ ...fileFont, family: "Arial" }, textInk(fileFont));

  for (const value of ["A{\\fArial;BC}D", "{\\fArial;AB}CD", "W{\\fArial; i} X"])
    check({ value, height: 1, fileFont: alias });

  // Every character of every face, first and last on its line, leaned each way, and in a stack.
  const faces = [...fonts.map((font) => ({ font })), { fileFont }];

  const characters = FONT_METRICS_RANGES.flatMap(([first, last]) =>
    Array.from({ length: last - first + 1 }, (_, i) => String.fromCharCode(first + i)),
  );

  const each = characters.map((c) => ("\\{};%".includes(c) ? `\\${c}` : c));
  const all = each.join("");
  const lines = each.join("\\P");
  const stacked = each.filter((c) => !"/#^".includes(c)).map((c) => `\\S${c}/${c};`);

  for (const face of faces) {
    for (const code of ["", "\\Q20;", "\\Q-20;"]) {
      for (const value of [all, lines])
        same("layoutParagraph", { ...face, value: code + value, height: 1 });
    }

    same("layoutParagraph", { ...face, value: stacked.join(""), height: 1, width: 30 });

    if (!face.font?.endsWith(".shx") && face.font) {
      same("layoutParagraph", { value: `\\f${face.font}|b1;${lines}`, height: 1 });
      same("layoutParagraph", { value: `\\f${face.font}|b1;${stacked.join("")}`, height: 1 });
    }

    // Each run after another, and a stack after each and before each.
    for (const other of [
      "\\Ftxt.shx;",
      "\\fArial;",
      "\\fArial|b1;",
      "\\H0.5x;",
      "\\Q15;",
      "\\C1;",
    ]) {
      check({
        ...face,
        value: `AW fj{${other}Wj fA}j \\S1/2;{${other}j\\S1#2;}\\L \\l B`,
        height: 1,
      });
    }
  }

  const base = { height: 0.125, font: "Arial" };

  for (const value of [
    "",
    " ",
    "   ",
    "\t",
    "\t\t A",
    "\\P",
    "\\P\\P\\P",
    "A\\P",
    "\\PA",
    " A ",
    "A  \\P  B",
    "A\u00a0B",
    "\u00a0",
    "%%",
    "%",
    "\\pqd;A",
    "\\pqd;A  B\tC D\\S1/2;E",
    "\\pqj;A B\\PC D",
    "\\S/;",
    "\\S1/2;",
    "A\\S1/2;B",
    "\\S1/2;\\S1/2;",
    "\\Lunder\\l \\Oover\\o \\Kstruck\\k",
    "\\L\tA\\l",
    "{\\H3x;A}b{\\A1;c}\\A2;d",
    "\\zbad",
    "\\H0;A",
  ]) {
    for (const width of [undefined, 0.0001, 0.1, 0.3, 1, 30]) {
      for (const align of ["left", "center", "right"]) check({ ...base, value, width, align });
    }
  }

  for (const p of properties) {
    for (const width of [0.5, 2]) {
      check({
        ...base,
        width,
        value: `${p}ONE\tTWO THREE FOUR FIVE\\P\\tSIX SEVEN\\P${p}\\pq*;EIGHT`,
      });
    }
  }

  for (const code of [...codes, ...stacks])
    check({ ...base, width: 1, value: `A ${code}B C${code} D` });

  // Every angle's tangent comes from the host, and past 64 of them the reference lays out.
  for (const count of [3, 64, 65]) {
    const value = Array.from({ length: count }, (_, i) => `\\Q${i - 32}.${i}1;A${i}`).join(" ");
    check({ ...base, width: 1, value });
  }

  for (const height of odd) check({ value: "ONE TWO\\S1/2; {\\H2x;A}", height, width: 3 });

  for (const setting of ["width", "widthFactor", "obliqueAngle", "lineSpacing"]) {
    for (const n of odd) check({ ...base, value: "ONE TWO\\PTHREE", width: 0.5, [setting]: n });
  }

  // Values that are no text, points that are no points and settings that are no settings.
  for (const value of [undefined, null, 42, {}, [], ["A"], new String("A")])
    check({ ...base, value });

  for (const at of [null, [], [1], ["1", 2], "12", [NaN, 1], [1e300, 0]]) {
    check({ ...base, value: "A", at });
  }

  for (const rotation of [NaN, Infinity, "90", null, 1e300, 360, -90]) {
    check({ ...base, value: "A B", rotation });
  }

  for (const columns of [
    null,
    3,
    "2",
    [],
    {},
    { heights: [] },
    { heights: "1" },
    { heights: [null] },
  ]) {
    check({ ...base, value: "A B\\NC", width: 1, columns });
    check({ ...base, value: "A B\\NC", columns });
  }

  for (const given of [
    { align: "bogus" },
    { valign: 3 },
    { font: 3 },
    { font: null },
    { fileFont: {} },
  ]) {
    check({ ...base, value: "A B", ...given });
  }

  assert.throws(() => engine.layoutParagraph(undefined), TypeError);
  same("layoutParagraph", { value: "A BC ".repeat(200), height: 1, width: 1e300 });
  const next = random(seed);

  for (let i = 0; i < cases; i++) check(drawnParagraph(next));

  // Past the engine's own scratch, where Blood asks for more room, and past what it is given.
  const note = "FIELD VERIFY ALL DIMENSIONS PRIOR TO {\\LFABRICATION} \\S1/2; ";

  for (const value of [
    note.repeat(500),
    "\\pqd;" + note.repeat(300),
    "\\P".repeat(5000),
    "\\S1/2;".repeat(1500),
    "A".repeat(20_000),
    "\\LA\\l".repeat(3000),
  ]) {
    same("layoutParagraph", { ...base, value, width: 4 });
    same("measureParagraph", { ...base, value, width: 4 });
  }

  same("layoutCellText", { ...base, value: "A".repeat(5000), width: 0.5 });
  same("measureParagraph", { ...base, value: "{".repeat(0x400001) });

  checkScopes(engine);
}

/** Layouts are shared inside one call of the library, and nowhere else. */
function checkScopes(engine) {
  const asked = [];
  const names = { cell: "layoutCellText", dimension: "layoutDimensionText" };

  // As the engine's own, but counting what it is asked.
  const { within, outside } = layoutScopes((paragraph, kind) => {
    asked.push(paragraph.value);

    if (paragraph.value === "REFUSED") return undefined;

    return engine[names[kind] ?? "layoutParagraph"](paragraph);
  });

  const lay = (value, more) => reference.layoutParagraph({ value, height: 1, ...more });
  const asks = (count) => assert.equal(asked.splice(0).length, count);
  const expected = lay("A B");

  // The regular library never sees it outside.
  asks(0);
  assert.notEqual(lay("A B"), expected);

  const kept = within(() => {
    const first = lay("A B");
    assert.deepEqual(first, expected);
    assert.equal(lay("A B"), first);
    asks(1);

    // Every setting and kind has a layout of its own.
    for (const more of [
      { height: 2 },
      { width: 0.5 },
      { font: "Arial" },
      { fileFont },
      { widthFactor: 2 },
      { obliqueAngle: 10 },
      { align: "right" },
      { valign: "bottom" },
      { lineSpacing: 2 },
      { lineSpacingStyle: "exactly" },
    ]) {
      const other = lay("A B", more);
      assert.notEqual(other, first);
      assert.equal(lay("A B", more), other);
      asks(1);
    }

    const cell = reference.layoutCellText({ value: "A B", height: 1 });
    assert.notEqual(cell, first);
    assert.notEqual(reference.layoutDimensionText({ value: "A B", height: 1 }), cell);
    asks(2);

    // What a layout does not read shares it, and columns are laid out each time.
    assert.equal(lay("A B", { at: [1, 2], rotation: 30 }), first);
    asks(0);
    const columns = { height: 1 };
    assert.notEqual(lay("A B", { width: 1, columns }), lay("A B", { width: 1, columns }));
    asks(2);

    // The caller's object is read again.
    const changing = { value: "A B", height: 1 };
    reference.layoutParagraph(changing);
    changing.height = 3;
    assert.equal(reference.layoutParagraph(changing).lines[0].runs[0].height, 3);
    asks(1);

    // A refused paragraph is the reference's.
    assert.equal(lay("REFUSED").lines[0].value, "REFUSED");
    asks(1);

    // A call inside shares, and an error inside leaves the scope as it was.
    assert.equal(
      within(() => lay("A B")),
      first,
    );
    assert.throws(() =>
      within(() => {
        throw new Error("inner");
      }),
    );
    assert.equal(lay("A B"), first);
    asks(0);

    // A caller's function has the library to itself, and what it changes stays its own.
    const callback = outside(function (a, b) {
      assert.equal(this, asked);
      const own = lay("A B");
      assert.notEqual(own, first);
      own.lines.length = 0;
      assert.notEqual(lay("A B"), own);
      asks(0);
      // A call of its own starts over.
      assert.notEqual(
        within(() => lay("A B")),
        first,
      );
      asks(1);

      return a + b;
    });

    assert.equal(callback.call(asked, 1, 2), 3);

    assert.throws(
      outside(() => {
        throw new RangeError("callback");
      }),
      RangeError,
    );
    assert.equal(lay("A B"), first);
    asks(0);

    // The measurer inside `toSVG` and lint asks too, long values and short.
    const measurer = reference.paragraphMeasurer();
    assert.equal(measurer.layout({ value: "A B", height: 1 }), first);
    asks(0);
    const long = { value: "LONG NOTE ".repeat(200), height: 1, width: 40 };
    const laid = measurer.layout(long);
    assert.equal(measurer.layout(long), laid);
    asks(1);

    return first;
  });

  assert.deepEqual(kept, expected);

  // Gone when the call returns or throws, and never in the engine's own answers.
  const after = () => {
    assert.notEqual(lay("A B"), kept);
    asks(0);
    const own = engine.layoutParagraph({ value: "A B", height: 1 });
    assert.notEqual(engine.layoutParagraph({ value: "A B", height: 1 }), own);
  };

  after();
  assert.throws(() =>
    within(() => {
      lay("A B");
      throw new Error("outer");
    }),
  );
  asks(1);
  after();
  assert.notEqual(
    within(() => lay("A B")),
    kept,
  );
  asks(1);

  // Full, it starts over and still answers.
  within(() => {
    for (let i = 0; i < 9000; i++) lay(`N${i}`);
    assert.deepEqual(lay("N8999"), reference.layoutParagraph({ value: "N8999", height: 1 }));

    for (let i = 1; i < 60; i++) lay("A B", { height: i });
    assert.equal(lay("A B", { height: 59 }).lines[0].runs[0].height, 59);
  });

  for (const value of [undefined, 3]) assert.equal(outside(value), value);
}
