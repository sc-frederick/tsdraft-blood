// Paragraph codes and layouts, compared through lint and whole pictures. Lint quotes each problem
// Blood's parser finds. A picture, a text's box and a DXF hold what its layout works out.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { FONT_METRICS_RANGES } from "../src/font-metrics.ts";
import { FONTS } from "../src/fonts.ts";
import { isString } from "../src/guards.ts";
import {
  createDrawing,
  inspectReadText,
  inspectText,
  lint,
  readDXF,
  toDXF,
  toSVG,
} from "../src/index.ts";
import { createAdapters } from "./engine.mjs";
import { fontTables } from "./paragraph-fonts.mjs";

const digits = "123456789".repeat(8).slice(0, 64);

// Each stands alone, inside braces and before other codes.
export const codes = [
  ..."PNXLlOoKkSTHWQACcfFpUuMmZ~\\{};\u00e9\ud83d".split("").map((c) => `\\${c}`),
  ..."HWQACcTfFpS".split("").map((c) => `\\${c};`),
  ...["1", "0", "0x", "x", "2x", "2.5", "2.", ".5", "0.1x", "-1", "1e3", "1 ", "00.30x"].flatMap(
    (n) => [`\\H${n};`, `\\W${n};`],
  ),
  `\\H${digits.slice(0, 15)}.${digits};`,
  `\\H${digits.slice(0, 16)};`,
  `\\H0.${digits}1;`,
  `\\W0.${"0".repeat(63)}1;`,
  `\\H0.${"0".repeat(64)};`,
  `\\H999999999999999.${"9".repeat(64)}x;`,
  ...[
    "0",
    "-0",
    "7",
    "07",
    "-15.50",
    "84.999",
    "85",
    "-85.000",
    "85.001",
    "86",
    "-",
    "1.",
    "100",
  ].map((n) => `\\Q${n};`),
  `\\Q84.${"9".repeat(64)};`,
  `\\Q85.${"0".repeat(63)}1;`,
  ...["0", "1", "2", "3", "00", "1.0"].map((n) => `\\A${n};`),
  ...["0", "9", "10", "09", "99", "199", "249", "255", "256", "257", "258", "300", "1000"].map(
    (n) => `\\C${n};`,
  ),
  ...["0", "255", "00000255", "000000255", "65280", "16711680", "16777215", "16777216", "-1"].map(
    (n) => `\\c${n};`,
  ),
  ...["+00B0", "+00b0", "+0009", "+000A", "+0000", "+007F", "+D83D", "+E800", "+E8FF", "+E900"].map(
    (n) => `\\U${n}`,
  ),
  ...["+00", "00B0", "+00G0", "+ 0B0", "+005C", "+FFFF"].map((n) => `\\u${n}`),
  ...["+18140", "+58140", "+08140", "+68140", "+1814", "18140"].map((n) => `\\M${n}`),
  "\\m+3ABCD",
];

export const properties = [
  "",
  "x",
  "xx",
  ",",
  ",,i1",
  "i1",
  "i-1.5",
  "i.5",
  "i5.",
  "i-0",
  "i*",
  "i",
  "i-",
  "i.",
  "i-.",
  "i1e5",
  "i+1",
  "xi-3,l3,t3",
  "l1r2b3a4i5",
  "i1,i2,l3,i4",
  "b*a*",
  "ql",
  "qc",
  "qr",
  "qj",
  "qd",
  "q*",
  "q",
  "qx",
  "q*s*q*",
  "s*",
  "sm1.5",
  "se2",
  "sm",
  "sa1",
  "s",
  "sm-",
  "sm1sa2",
  "t",
  "tz",
  "t*",
  "t,",
  "t,i1",
  "t1",
  "t1,2,3",
  "t1,",
  "t1,,2",
  "t1,2,i3",
  "t1,-",
  "t1,-z",
  "t1,.",
  "t1,2,r3",
  "t1,c",
  "tr1",
  "tc1",
  "td1",
  "tx",
  "t1 ,2",
  "z",
  "i1z9",
  "i0.1,l0.2,r0.30000000000000004",
  "i" + "9".repeat(96),
  "l0." + digits,
];

const plain = [
  "A",
  "GENERAL NOTES",
  " ",
  "\t",
  "\u00a0",
  "é中",
  "\ud83d\ude00",
  "\ud83d",
  "\ude00",
];

const odd = ["\n", "\r\n", "\0", "\x1f", "\x7f", "\ue7ff", "\ue800", "\ue8ff", "\ue900", "\uffff"];

const percents = ["%%d", "%%D", "%%p", "%%P", "%%c", "%%C", "%%", "%", "%%%", "%%u", "%%%c"];

export const stacks = [
  "1/2",
  "1#2",
  "1^2",
  "/",
  "^ ",
  " ^2",
  "+0.1^-0.2",
  "12",
  "",
  "1/2/3",
  "1\\/2/3\\;",
  "a/2",
  "1/b",
  "1 2/3",
  "./1",
  "%%c/1",
  "%%d%%p",
  "1/%%",
  "\t/1",
  "\n1/2\x7f",
  "\\P1/2",
  "\\\\/\\#",
  "\\\n/1",
  "\ud83d\ude00/1",
  "\ue800/1",
  "A{/}B",
  "\\\ud83d/1",
];

const fonts = Object.keys(FONTS);

export const names = [
  ...Object.keys(FONTS),
  ...Object.values(FONTS).map((font) => font.file),
  ...Object.values(FONTS).map((font) => font.file.replace(/\.\w+$/, "").toUpperCase()),
  "",
  " Arial ",
  "ARIAL",
  "Arial Narrow",
  "romans2.shx",
  "ROMAN.shx",
  "txt",
  "txt.ttf",
  "arial.shx",
  "arial.TTF",
  "times.ttf.bak",
  "Timesten",
  "courier",
  "cou",
  "segoe",
  "segoeuix",
  "Segoe UI Light",
  "consol",
  "C:\\Fonts\\Verdana",
  "C:/Fonts/isocp3.shx",
  "a/b\\",
  "foo.shx",
  "foo.abcd",
  "x.y",
  ".ttf",
  "宋体",
  "\u3000Arial\ufeff",
  "Ar\u0130al",
  "\u0130socp",
  "\ud83d",
  "__proto__",
  "constructor",
  "Q".repeat(70),
];

const options = [
  "",
  "|",
  "|b0",
  "|b1",
  "|i0",
  "|i1",
  "|c0",
  "|p34",
  "|b1|i0|c0|p34",
  "|b0|b1",
  "|c1|c2",
  "|p",
  "|c1x",
  "|B1",
  "|b2",
  "|b10",
  "|x",
  "|b1|",
  "|" + "z".repeat(70),
];

/** Whether tsdraft has no bold widths of a font. */
const boldless = (font) => font.endsWith(".shx") || font === "Baskerville Old Face";

const laidWords = [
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
  "\ue900",
  "\u00ad",
  "%%c",
  "%%d",
  "%%%",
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
const parts = ["1", "12", "A", "", " ", "   ", "+0.10"];

const laidStacks = separators.flatMap((s) => [
  ...parts.map((part) => `\\S${part}${s}2;`),
  ...parts.map((part) => `\\S13${s}${part};`),
]);

const laidCodes = [
  ..."LlOoKk".split("").map((c) => `\\${c}`),
  ...["0.5x", "2x", "1.5", "0.1", "0.000001", "0.0000001x", "999999999999999x"].map(
    (n) => `\\H${n};`,
  ),
  ...["0.8", "1", "2.5", "0.001"].map((n) => `\\W${n};`),
  ...["0", "-0", "15", "-20", "84.9", "-85"].map((n) => `\\Q${n};`),
  ...["0", "1", "2"].map((n) => `\\A${n};`),
  ...["1", "256", "0", "7"].map((n) => `\\C${n};`),
  "\\c16711680;",
  ...fonts.map((f) => (f.endsWith(".shx") ? `\\F${f};` : `\\f${f};`)),
  ...fonts.filter((f) => !boldless(f)).map((f) => `\\f${f}|b1;`),
];

const laidProperties = [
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

/** The same numbers on every run and machine. */
export function random(seed) {
  let state = seed;

  return (below) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

    return Math.floor((state / 2 ** 32) * below);
  };
}

const base = createDrawing({ units: "in" }).build();
const lengths = [0.05, 0.5, 1, 2, 3.75, 8, 20, 50];

const dimensionStyle = {
  name: "D",
  textHeight: 0.2,
  arrowSize: 0.1,
  extensionOffset: 0.05,
  extensionBeyond: 0.1,
  textGap: 0.05,
  precision: 2,
};

/** A drawing of paragraphs. Each has the settings of its text style beside its own. */
function drawingOf(paragraphs) {
  const styles = new Map();

  const entities = paragraphs.map(({ font = "Arial", widthFactor, obliqueAngle, ...own }) => {
    const look = {
      font,
      ...(widthFactor !== undefined && { widthFactor }),
      ...(obliqueAngle !== undefined && { obliqueAngle }),
    };

    const key = JSON.stringify(look);

    if (!styles.has(key)) styles.set(key, { name: `S${styles.size}`, ...look });
    const style = styles.get(key).name;

    return { kind: "paragraph", layer: "0", at: [0, 0], rotation: 0, height: 1, ...own, style };
  });

  return { ...base, textStyles: [...styles.values()], dimensionStyles: [dimensionStyle], entities };
}

const file = await readDXF(new TextEncoder().encode(toDXF(base)), { geometry: true });
const aligns = ["left", "center", "right"];
const valigns = ["top", "middle", "bottom"];

/** The paragraphs as a file holds them, where a picture lays out any code. */
function fileOf(paragraphs) {
  const { textStyles, entities } = drawingOf(paragraphs);

  return {
    ...file,
    textStyles: textStyles.map(({ name, font, widthFactor = 1, obliqueAngle = 0 }) => ({
      name,
      ...(font.endsWith(".shx") ? { font } : { family: font }),
      widthFactor,
      oblique: obliqueAngle,
      annotative: false,
      glyphFile: false,
    })),
    model: {
      ...file.model,
      drawOrder: [],
      entities: entities.map(({ align = "left", valign = "top", ...entity }, i) => ({
        width: 0,
        lineSpacing: 1,
        lineSpacingStyle: "at-least",
        ...entity,
        kind: "mtext",
        handle: (i + 256).toString(16).toUpperCase(),
        attachment: 1 + aligns.indexOf(align) + 3 * valigns.indexOf(valign),
      })),
    },
  };
}

/** Texts of dimensions, which are laid out by rules of their own. Lint takes no codes in them. */
function dimensions(texts, font) {
  return {
    ...base,
    textStyles: [{ name: "S", font }],
    dimensionStyles: [{ ...dimensionStyle, textStyle: "S" }],
    entities: texts.map((text, i) => ({
      kind: "linear-dimension",
      layer: "0",
      style: "D",
      from: [0, 10 * i],
      to: [100, 10 * i],
      line: [0, 10 * i + 1],
      text,
    })),
  };
}

/** A paragraph of `next`'s choice, which may still hold what lint refuses. */
export function drawnParagraph(next) {
  const one = (list) => list[next(list.length)];
  const count = 1 + next(next(4) ? 8 : 40);
  const plain = next(5) === 0;
  let value = "";
  let open = 0;

  for (let i = 0; i < count; i++) {
    const k = plain ? 12 + next(8) : next(20);

    if (k < 5) value += one(laidCodes);
    else if (k < 7) value += one(laidProperties);
    else if (k < 9) value += one(laidStacks);
    else if (k === 9) {
      value += "{";
      open++;
    } else if (k === 10 && open > 0) {
      value += "}";
      open--;
    } else if (k < 16) value += plain ? one(laidWords.slice(0, 11)) : one(laidWords);
    else value += one(plain ? breaks.slice(0, 11) : breaks);
  }

  value += "}".repeat(open);
  const height = one([0.09375, 0.125, 0.2, 1, 2.5, 7.0000004]);

  return {
    value,
    height,
    ...(next(3) && { width: one(lengths) * height * 4 }),
    ...(next(3) && { font: one(fonts) }),
    ...(next(3) === 0 && { widthFactor: one([0.8, 1, 1.25, 0.1]) }),
    ...(next(3) === 0 && { obliqueAngle: one([15, -15, 0.5, 84]) }),
    ...(next(2) && { align: one(["left", "center", "right"]) }),
    ...(next(2) && { valign: one(["top", "middle", "bottom"]) }),
    ...(next(3) === 0 && { lineSpacing: one([0.25, 0.9, 1.5, 4]) }),
    ...(next(3) === 0 && { lineSpacingStyle: one(["exactly", "at-least"]) }),
    ...(next(2) && { at: [one([0, -3.5, 1234.56789]), one([0, 7.25, -0.000123])] }),
    ...(next(2) && { rotation: one([0, 90, 180, -33.12345651, 45]) }),
    ...(next(4) === 0 && { columns: drawnColumns(one, next) }),
  };
}

function drawnColumns(one, next) {
  const gutter = next(2) && { gutter: one([0, 0.5, 2.0000004]) };

  if (next(3) === 0) return { height: one(lengths), ...gutter };

  if (next(2)) return { count: 1 + next(5), height: one(lengths), ...gutter };

  return { heights: Array.from({ length: 1 + next(4) }, () => one(lengths)), ...gutter };
}

export function checkParagraphs(call, { cases = 5000, seed = 20261224 } = {}) {
  let answered = 0;

  function tracked(...args) {
    const reply = call(...args);

    // Four bytes say how much room an answer needs.
    if (reply && reply.length !== 4) answered++;

    return reply;
  }

  const engine = createAdapters(tracked);

  /** Blood must answer the call itself, and as TypeScript does. */
  function same(what, actual, expected) {
    const before = answered;
    const result = actual();
    assert.equal(answered, before + 1, "Blood must answer: " + what);

    if (!isString(expected)) return assert.deepEqual(result, expected, what);

    // Whole pictures are too long for a readable difference.
    if (result !== expected) {
      const [a, b] = [result, expected].map((text) => text.split(/\r?\n|(?<=[>}])(?=[<{])/));
      const at = b.findIndex((line, i) => line !== a[i]);
      assert.deepEqual(a.slice(at, at + 3), b.slice(at, at + 3), what);
      assert.equal(a.length, b.length, what);
    }
  }

  function draw(what, drawing) {
    const json = JSON.stringify(drawing);
    same(what + " SVG", () => engine.svgJSON(json), toSVG(drawing));
    same(what + " DXF", () => engine.dxfJSON(json), toDXF(drawing));
    same(what + " boxes", () => engine.inspectTextJSON(json), inspectText(drawing));
  }

  function drawFile(what, paragraphs) {
    const read = fileOf(paragraphs);
    const json = JSON.stringify(read);
    same(what + " in a file", () => engine.svgReadJSON(json), toSVG(read));

    // TypeScript inspects a paragraph with a tab.
    if (paragraphs.some(({ value }) => value.includes("\t"))) return;
    same(what + " boxes in a file", () => engine.inspectReadTextJSON(json), inspectReadText(read));
  }

  function groups(list, size) {
    return Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
      list.slice(i * size, (i + 1) * size),
    );
  }

  /** The drawing without the entities lint finds an error in. */
  function checked(drawing) {
    const broken = new Set();

    for (const { severity, entity } of lint(drawing)) if (severity === "error") broken.add(entity);

    return { ...drawing, broken, entities: drawing.entities.filter((_, i) => !broken.has(i)) };
  }

  /** Draws the paragraphs lint takes, in a file too, and as cells, which have rules of their own. */
  function laidOut(what, paragraphs) {
    let count = 0;

    for (const some of groups(paragraphs, 100)) {
      const { broken, ...drawing } = checked(drawingOf(some));
      const { entities } = drawing;
      count += entities.length;

      if (!entities.length) continue;
      drawFile(
        what,
        some.filter((_, i) => !broken.has(i)),
      );
      draw(what, drawing);
      const cells = createDrawing({ units: "in" });

      for (const style of drawing.textStyles) {
        cells.textStyle(style);
        cells.tableStyle({ name: style.name, textHeight: 0.1, textStyle: style.name });
      }

      for (const [i, { value, width = 4, height, style }] of entities.entries()) {
        cells.table({
          style,
          at: [0, 100 * i],
          columns: [Math.max(width, 0.5)],
          rows: [[{ text: value, textHeight: Math.min(height, 1) }]],
        });
      }

      draw(what + " cells", cells.build());
    }

    return count;
  }

  function valid(what, paragraphs) {
    assert.equal(laidOut(what, paragraphs), paragraphs.length, what + " must be valid");
  }

  /** Lint names the first problem of each value, with the code or font at fault. */
  function parse(values) {
    // JSON carries no lone surrogates, and TypeScript reads a code or font named with an emoji or a
    // line break.
    const left = /\\([fF][^;]*)?[\n\u2028\u{10000}-\u{10ffff}]/u;
    const list = values.filter((v) => v.isWellFormed() && !left.test(v));

    for (const some of groups(list, 200)) {
      const paragraphs = some.map((value) => ({ value, font: "romans.shx" }));
      const drawing = drawingOf(paragraphs);

      same(
        "lint of codes",
        () => JSON.stringify(engine.lintJSON(JSON.stringify(drawing))),
        JSON.stringify(lint(drawing)),
      );
    }
  }

  assert.equal(
    readFileSync(new URL("./paragraph-fonts.blood", import.meta.url), "utf8"),
    fontTables(),
    "Run node blood/paragraph-fonts.mjs",
  );

  const parts = [
    ...codes,
    ...properties.map((p) => `\\p${p};`),
    ...stacks.map((s) => `\\S${s};`),
    ...plain,
    ...odd,
    ...percents,
  ];

  parse(parts.flatMap((code) => [code, `A${code}B`, `{A${code}B}C`, `\\L\\H2;A${code}B%%c`]));
  parse(stacks.map((s) => `A\\S${s}`));

  // What stands in for a \F font depends on the font around it.
  const around = ["", "\\fArial|b1;", "\\Fromans.shx;", "\\Fnone;", "\\fnone|b1;"];

  parse(
    names.flatMap((name) =>
      ["f", "F"].flatMap((letter) => [
        ...options.map((option) => `\\${letter}${name}${option};A%%c`),
        ...around.map((a) => `${a}A{\\${letter}${name}|b1;B%%c}C\\S1/2;`),
      ]),
    ),
  );

  parse([
    "",
    "\\",
    "{",
    "}",
    "{}",
    "}{",
    "\\P\\P",
    "{\\LU}\\OO\\o\\KK\\k{\\fArial|b1|i0|c0|p34;B}R",
    "\\H2;A\\H1.5x;B\\H0.5x;C\\H3;D",
    "\\H1.1x;A\\H1.1x;B{\\H3x;C}D",
    "\\Q0;A\\Q-0;B",
    "A{\\H2;}B{\\C1;C}D",
    "\\H2;{{A}\\LB}C",
    "%%c\\pzz;",
    "\\Ftxt.shx;%%c\\pzz;",
    "\\Ftxt.shx;%%c\\S1/a;",
    "\\La\\l".repeat(3000),
    "\\H999999999999999x;A".repeat(30),
    `\\W0.${"0".repeat(63)}1;\\H0.${"0".repeat(63)}1x;A`.repeat(8),
    "\\pt" + "1,".repeat(5000) + ";",
    "\\p" + "q*s*".repeat(5000) + ";",
    ...[15, 16, 17, 40].flatMap((n) => [
      `${"{\\H2x;A".repeat(n)}${"}B".repeat(n)}`,
      `${"{".repeat(n)}\\LA${"}B".repeat(n + 1)}`,
      `${"{".repeat(n)}A${"}".repeat(n - 1)}`,
    ]),
  ]);

  // What lint refuses and a picture of a file still draws.
  drawFile("codes of a file", [
    ...properties.map((p) => ({ value: `\\p${p};A\tB C`, width: 2 })),
    ...names.flatMap((name) =>
      name.isWellFormed() ? [{ value: `A{\\f${name};B}C`, font: "romans.shx" }] : [],
    ),
    { value: "\\zA \\y\\tB" },
    { value: "ONE\nTWO\r\nTHREE" },
  ]);

  // Cuts leave every code unfinished somewhere.
  const whole =
    "A{\\fArial|b1|p34;B}\\H1.5x;\\S1\\/2#3;%%c\\pxi-3,l3,t3,6;\\U+00B0\\M+18140\\c255;Z";

  parse(Array.from(whole, (_, i) => [whole.slice(0, i), whole.slice(i)]).flat());

  const next = random(seed);

  const pieces = [
    ...parts,
    "{",
    "}",
    "{",
    "}",
    "\\",
    ";",
    "|",
    "/",
    "^",
    "\\fArial;",
    "\\Ftxt.shx;",
  ];

  const alphabet = "\\{};%dpcPSHWQfFLlx0123.,-*|/#^ia A\n\ue800";

  parse(
    Array.from({ length: 4 * cases }, () => {
      let value = "";

      for (let k = next(12); k >= 0; k--)
        value += next(3) ? pieces[next(pieces.length)] : alphabet[next(alphabet.length)];

      return value;
    }),
  );

  // Every character of every face, first and last on its line, leaned each way, and in a stack.
  const characters = FONT_METRICS_RANGES.flatMap(([first, last]) =>
    Array.from({ length: last - first + 1 }, (_, i) => String.fromCharCode(first + i)),
  ).filter((c) => c >= " " && c !== "\x7f");

  const each = characters.map((c) => ("\\{}".includes(c) ? `\\${c}` : c));
  const lines = each.join("\\P");

  // A mark stands beside a digit in a stack.
  const stacked = each
    .filter((c) => /^[\dA-Z.,+ -]$/.test(c))
    .map((c) => (/[.,+-]/.test(c) ? `\\S1${c}/2${c};` : `\\S${c}/${c};`));

  const labels = [
    "A",
    "<> TYP",
    "+0.10",
    "jy_",
    characters.filter((c) => !"\\{}".includes(c)).join(""),
  ];

  for (const font of fonts) {
    const codes = ["", "\\Q20;", "\\Q-20;"];
    const bold = !boldless(font) && `\\f${font}|b1;`;
    const others = ["\\Ftxt.shx;", "\\fArial;", "\\fArial|b1;", "\\H0.5x;", "\\Q15;", "\\C1;"];

    valid("every character of " + font, [
      ...codes.flatMap((code) => [each.join(""), lines].map((v) => ({ font, value: code + v }))),
      { font, value: stacked.join(""), width: 30 },
      // Each run after another, and a stack after each and before each.
      ...others.map((o) => ({
        font,
        value: `AW fj{${o}Wj fA}j \\S1/2;{${o}j\\S1#2;}\\L \\l B`,
      })),
    ]);

    draw("dimensions in " + font, dimensions(labels, font));

    if (bold)
      laidOut(
        "bold " + font,
        [lines, stacked.join("")].map((v) => ({ value: bold + v })),
      );
  }

  const small = { height: 0.125 };

  valid(
    "spaces and breaks",
    [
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
      "\\Lunder\\l \\Kstruck\\k",
      "\\L\tA\\l",
      "{\\H3x;A}b{\\A1;c}\\A2;d",
    ].flatMap((value) =>
      [undefined, 0.0001, 0.1, 0.3, 1, 30].flatMap((width) =>
        ["left", "center", "right"].map((align) => ({
          ...small,
          value,
          align,
          ...(width && { width }),
        })),
      ),
    ),
  );

  laidOut(
    "properties",
    laidProperties.flatMap((p) =>
      [0.5, 2].map((width) => ({
        ...small,
        width,
        value: `${p}ONE\tTWO THREE FOUR FIVE\\P\tSIX SEVEN\\P${p}\\pq*;EIGHT`,
      })),
    ),
  );

  laidOut(
    "codes and stacks",
    [...laidCodes, ...laidStacks].map((code) => ({
      ...small,
      width: 1,
      value: `A ${code}B C${code} D`,
    })),
  );

  valid(
    "slants",
    [3, 64].map((count) => ({
      ...small,
      width: 1,
      value: Array.from({ length: count }, (_, i) => `\\Q${i - 32}.${i}1;A${i}`).join(" "),
    })),
  );

  // Past the first room Blood sets aside for an answer.
  const note = "FIELD VERIFY ALL DIMENSIONS PRIOR TO {\\LFABRICATION} \\S1/2; ";

  valid(
    "long notes",
    [
      note.repeat(100),
      "\\pqd;" + note.repeat(100),
      "\\P".repeat(1000),
      "\\S1/2;".repeat(1500),
      "A".repeat(5000),
      "\\LA\\l".repeat(1000),
    ].map((value) => ({ ...small, value, width: 4 })),
  );

  const drawn = Array.from({ length: cases }, () => drawnParagraph(next));
  const count = laidOut("random paragraphs", drawn);
  assert.ok(count > cases / 2, `Only ${count} of ${cases} random paragraphs were valid`);
  console.log(`Matched ${count} random paragraphs, and lint of ${4 * cases} random values`);
}

if (import.meta.main) {
  const { nativeEngine } = await import("./native.mjs");
  nativeEngine(checkParagraphs);
}
