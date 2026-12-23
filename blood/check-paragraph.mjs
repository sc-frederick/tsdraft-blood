import assert from "node:assert/strict";
import { FONTS } from "../src/fonts.ts";
import * as reference from "../src/paragraph-codes.ts";

const digits = "123456789".repeat(8).slice(0, 64);

// Each stands alone, inside braces and before other codes.
const codes = [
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

const properties = [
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
  "\ud83d\ude00",
  "i0.1,l0.2,r0.30000000000000004",
  "i" + "9".repeat(96),
  "i" + "9".repeat(97),
  "i" + "9".repeat(400),
  "t1," + "9".repeat(400),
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

const stacks = [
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

const names = [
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
  "Tre\u212a",
  "verdana.t\u212af",
  "a\nb",
  "\narial\n",
  "a\u2028/arial",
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
  "|\ud83d\ude00",
];

/** The same numbers on every run and machine. */
function random(seed) {
  let state = seed;

  return (below) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

    return Math.floor((state / 2 ** 32) * below);
  };
}

/** Which pieces share one format, which the layout and callers may compare by identity. */
function shared(pieces) {
  const seen = new Map();

  return pieces.map(({ format }) => {
    if (format && !seen.has(format)) seen.set(format, seen.size);

    return seen.get(format);
  });
}

export function checkParagraph(engine) {
  function parse(value) {
    const expected = reference.parseParagraph(value);
    const actual = engine.parseParagraph(value);
    const name = JSON.stringify(value).slice(0, 200);
    assert.deepEqual(actual, expected, name);
    assert.deepEqual(shared(actual.pieces), shared(expected.pieces), "formats of " + name);
    // Key order too, which a caller sees in JSON.
    assert.equal(JSON.stringify(actual), JSON.stringify(expected), "JSON of " + name);
  }

  function same(name, ...args) {
    let expected;

    try {
      expected = reference[name](...args);
    } catch (error) {
      assert.throws(() => engine[name](...args), { name: error.name, message: error.message });

      return;
    }

    assert.equal(engine[name](...args), expected, name);
  }

  const parts = [
    ...codes,
    ...properties.map((p) => `\\p${p};`),
    ...stacks.map((s) => `\\S${s};`),
    ...plain,
    ...odd,
    ...percents,
  ];

  for (const code of parts) {
    for (const value of [code, `A${code}B`, `{A${code}B}C`, `\\L\\H2;A${code}B%%c`]) parse(value);
  }

  for (const s of stacks) parse(`A\\S${s}`);

  for (const name of names) {
    for (const letter of "fF") {
      for (const option of options) parse(`\\${letter}${name}${option};A%%c`);

      // What stands in for a \F font depends on the font around it.
      for (const around of ["", "\\fArial|b1;", "\\Fromans.shx;", "\\Fnone;", "\\fnone|b1;"]) {
        parse(`${around}A{\\${letter}${name}|b1;B%%c}C\\S1/2;`);
      }
    }
  }

  for (const value of [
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
  ]) {
    parse(value);
  }

  // Cuts leave every code unfinished somewhere.
  const whole =
    "A{\\fArial|b1|p34;B}\\H1.5x;\\S1\\/2#3;%%c\\pxi-3,l3,t3,6;\\U+00B0\\M+18140\\c255;Z";

  for (let i = 0; i <= whole.length; i++) {
    parse(whole.slice(0, i));
    parse(whole.slice(i));
  }

  const next = random(20261223);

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

  const alphabet = "\\{};%dpcPSHWQfFLlx0123.,-*|/#^ia A\n\ud83d\ude00\ue800";

  for (let i = 0; i < 20000; i++) {
    let value = "";

    for (let k = next(12); k >= 0; k--) {
      value += next(3) ? pieces[next(pieces.length)] : alphabet[next(alphabet.length)];
    }

    parse(value);
  }

  // Correctly rounded numbers, as Number reads them.
  for (let i = 0; i < 5000; i++) {
    const draw = (n) => Array.from({ length: n }, () => next(10)).join("");
    const number = `${draw(1 + next(15))}.${draw(1 + next(next(2) ? 64 : 6))}`;
    parse(`\\H${number};A\\pi-${number},t${number},.${draw(1 + next(60))};`);
  }

  // Too long for one buffer in the engine's scratch, and past what Blood is given.
  for (const value of ["\\S1\\/2/3;".repeat(20000), "NOTE\\~%%d ".repeat(20000)]) parse(value);

  for (const value of [
    ...["{", "}", "\\", "\\S", "\\f", "\\H", "%%", "\n"].map((u) => u.repeat(500_000 / u.length)),
    "{".repeat(4_200_000),
  ]) {
    assert.deepEqual(engine.parseParagraph(value), reference.parseParagraph(value));
  }

  for (const value of [42, [], {}]) {
    assert.deepEqual(engine.parseParagraph(value), reference.parseParagraph(value));
  }

  for (const value of [null, undefined]) {
    assert.throws(() => reference.parseParagraph(value), TypeError);
    assert.throws(() => engine.parseParagraph(value), TypeError);
  }

  const texts = [
    ...parts,
    ...stacks,
    "",
    "%%%%d%%%c%%",
    "%%\\d",
    "a;b/c#d^e\\f{g}",
    "50% \\ {x} %%d %%%P",
    "\ud83d\ude00\ud83d",
    "{%%c}".repeat(4000),
  ];

  for (const text of texts) {
    same("plain", text);
    same("superscript", text);
    same("subscript", text);
    same("stack", text, "1/2;");

    for (const separator of ["/", "#", "^"]) same("stack", "2", text, separator);

    // Text through the helper draws as given.
    if (!odd.some((c) => text.includes(c))) {
      const drawn = engine.parseParagraph(engine.plain(text)).pieces;
      assert.equal(drawn.map((p) => p.value).join(""), text);
    }
  }

  for (const text of [null, undefined, 3]) {
    for (const name of ["plain", "superscript", "subscript"]) same(name, text);
    same("stack", text, "1");
    same("stack", "1", text);
  }

  const numbers = [
    0,
    -0,
    1,
    -1.5,
    0.1,
    1 / 3,
    1e-6,
    4.9e-7,
    5e-7,
    -5e-7,
    -5.1e-7,
    0.0000015,
    1.0000005,
    4294967295.999999,
    4294967296.000001,
    123456789012.34567,
    999999999999999,
    999999999999999.9,
    -999999999999999.9,
    1e15,
    NaN,
    Infinity,
    -Infinity,
  ];

  for (let i = 0; i < 5000; i++) {
    numbers.push((next(2) ? 1 : -1) * (next(2 ** 32) / 2 ** 32) * 10 ** (next(21) - 6));
  }

  for (const n of numbers) {
    same("paragraphFormat", { indent: n });
    same("list", ["A", { text: "B", items: ["C"] }], { indent: n });
  }

  for (const given of [
    {},
    { indent: -3, left: 3, right: 1, tabs: [3, 6.5], justification: "left", before: 1, after: 2 },
    { tabs: [] },
    { tabs: [1, NaN] },
    { tabs: Array.from({ length: 3000 }, (_, i) => i / 7) },
    { spacing: { style: "m", value: 1.5 }, justification: "center" },
    { spacing: { style: "e", value: 1 / 3 }, justification: "right" },
    { spacing: { style: "e" }, justification: "justified" },
    { spacing: { style: "a", value: 1 }, justification: "distributed" },
    { justification: "bogus" },
    { justification: "constructor" },
    { indent: "3" },
    { indent: null },
    { tabs: ["1", 2] },
    { heights: true, reset: ["spacing"] },
  ]) {
    same("paragraphFormat", given);
  }

  const items = Array.from({ length: 800 }, (_, i) => `NOTE ${i} \\{\ud83d%%c`);

  for (const marks of ["1.", "1)", "A.", "a.", "?", undefined]) {
    for (const subMarks of ["1.", "1)", "A.", "a.", undefined]) {
      const settings = { ...(marks && { marks }), ...(subMarks && { subMarks }) };
      same("list", ["ONE", { text: "", items: ["x", "", "y"] }, { text: "TWO" }], settings);
      same("list", items, settings);
      same("list", [{ text: "T", items }], settings);
    }
  }

  for (const list of [
    [],
    [""],
    [{ text: "A", items: [] }],
    [3],
    [{ text: 4 }],
    [{ text: "A", items: [5] }],
    [null],
    [undefined],
    new Array(3),
  ]) {
    same("list", list);
  }

  same("list", [], { indent: NaN });
}
