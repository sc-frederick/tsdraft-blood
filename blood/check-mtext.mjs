// The Blood SDK's layout_mtext and measure_mtext, compared with layoutMtext and measureMtext.
// From blood/, build tsdraft.mtext_check.main to dist/mtext-check first.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  layoutMtext,
  layoutParagraph,
  measureMtext,
  measureParagraph,
  readTextFont,
  withTextFonts,
} from "../src/index.ts";
import { withFace } from "../src/text-font.ts";
import { codes, drawnParagraph, names, properties, random, stacks } from "./check-paragraphs.mjs";

const driver = process.argv[2] ?? "dist/mtext-check";

const shipped = readFileSync(
  new URL("../cli/assets/fonts/JetBrainsMono-Regular.ttf", import.meta.url),
);

const next = random(20261224);
const one = (list) => list[next(list.length)];

const settings = {
  at: [0, 0],
  height: 1,
  rotation: 0,
  width: 0,
  attachment: 1,
  lineSpacing: 1,
  lineSpacingStyle: "at-least",
};

const styles = [
  undefined,
  { family: "Arial" },
  { font: "romans.shx", widthFactor: 0.8, oblique: 15 },
  { font: "unknown.shx", family: "Times New Roman", oblique: -20 },
  { font: "unknown.shx" },
  { family: "JetBrains Mono", face: true },
  { family: "JetBrains Mono", widthFactor: 1.25, oblique: 10, face: true },
];

const characters = Array.from({ length: 0x250 }, (_, i) => String.fromCharCode(i + 32));
const each = characters.map((c) => ("\\{}".includes(c) ? "\\" + c : c));

const notes = [
  ...styles.flatMap((style) =>
    [each.join(""), each.join("\\P"), "", " ", "\\P"].map((value) => ({ value, style })),
  ),
  ...[...codes, ...properties.map((p) => `\\p${p};`), ...stacks.map((s) => `\\S${s};`)].flatMap(
    (code) => styles.map((style) => ({ value: `A ${code}B\tC${code} D\\PE`, width: 4, style })),
  ),
  // The file's own face beside the one tsdraft has of the same name.
  ...styles.flatMap((style) =>
    ["", "|b1", "|b0"].map((option) => ({
      value: `A{\\fJetBrains Mono${option};B C}D{\\fArial${option};E}\\S1/2;F`,
      style,
    })),
  ),
  ...names.flatMap((name) => [
    { value: "Ag", style: { font: name } },
    { value: "Ag", style: { family: name } },
  ]),
  // A stretched line takes the most room, since each of its characters is a run.
  ...["qj", "qd"].map((p) => ({ value: `\\p${p};${"AB C ".repeat(500)}`, width: 30 })),
  // Characters of two UTF-16 units, which count as one on a stretched line too.
  ...["😀", "A😀B", "𠮷野家"].flatMap((word) =>
    ["", "\\pqj;", "\\pqd;"].flatMap((code) =>
      [0, 1.5, 4, 12].map((width) => ({
        value: `${code}${word} ${word} AB ${word} C\\P${word.repeat(9)}`,
        width,
        style: one(styles),
      })),
    ),
  ),
  // Columns with no height, more than the text fills, or fewer.
  ...[
    {},
    { height: 0 },
    { height: 2 },
    { height: 2, count: 2 },
    { heights: [2, 0, 3], gutter: 0 },
  ].map((columns) => ({ value: "ONE TWO THREE\\PFOUR\\NFIVE\\PSIX\\PSEVEN", width: 5, columns })),
  ...[0, 5, 10].map((attachment) => ({ value: "AT", attachment })),
  ...[0, 0.24, 0.25, 4, 4.01].map((lineSpacing) => ({ value: "A\\PB", lineSpacing })),
  ...Array.from({ length: 4000 }, () => {
    const { font: family, widthFactor, obliqueAngle, ...own } = drawnParagraph(next);
    const given = family && (family.endsWith(".shx") ? { font: family } : { family });
    const style = next(4) ? { ...given, widthFactor, oblique: obliqueAngle } : one(styles);

    return { ...own, attachment: 1 + next(9), style };
  }),
].flatMap((note) =>
  (note.value + (note.style?.font ?? note.style?.family)).isWellFormed()
    ? [{ ...settings, ...note }]
    : [],
);

const flag = (value) => (value ? 1 : 0);

// JSON may keep the sign of zero on one side alone.
const plain = (numbers) => numbers.flat(Infinity).map((n) => n + 0);

/** The numbers of a layout and then its texts, in the driver's order. */
function layoutOf(layout) {
  const { lines, strokes, columns, ink } = layout;

  const numbers = [
    lines.length,
    lines.map((line) => [
      line.runs.length,
      line.runs.map((run) => [
        run.x,
        run.baseline,
        run.height,
        flag(run.fileFont),
        flag(run.bold),
        run.advance,
        run.start,
        run.end,
        run.widthFactor,
        run.obliqueAngle,
        run.color ?? -1,
      ]),
      line.baseline,
      line.start,
      line.end,
      line.top,
      line.column,
    ]),
    strokes.length,
    strokes.map(({ from, to }) => [from, to]),
    layout.frame,
    columns.length,
    columns,
    flag(ink),
    ink ?? [],
    layout.lean,
    layout.widthFactor,
    layout.obliqueAngle,
    flag(layout.approximate),
  ];

  const texts = [
    lines.map((line) => [line.value, line.runs.map((run) => [run.value, run.font])]),
    strokes.map(({ kind }) => kind),
    layout.problem ?? "",
  ];

  return [plain(numbers), texts.flat(Infinity)];
}

function measureOf({ box, height, bottom, corners, frame, lines, approximate }) {
  const numbers = [
    flag(box),
    box ?? [],
    height,
    bottom,
    flag(corners),
    corners ?? [],
    frame,
    lines.length,
    lines.map((line) => [line.corners, line.column]),
    flag(approximate),
  ];

  return [plain(numbers), lines.map((line) => line.value)];
}

/** Lays out and measures each note in both, with the font for the styles that ask for its face. */
function compare(notes, font, bytes, expected) {
  const input = notes.map(({ at, lineSpacing, lineSpacingStyle, style, ...note }) => ({
    ...note,
    x: at[0],
    y: at[1],
    line_spacing: lineSpacing,
    line_spacing_style: lineSpacingStyle,
    face: style?.face ?? false,
    ...(style && {
      style: {
        font: style.font,
        family: style.family,
        width_factor: style.widthFactor,
        oblique: style.oblique,
      },
    }),
  }));

  const path = join(folder, font.family + ".ttf");
  writeFileSync(path, bytes);

  const result = spawnSync(driver, [path], {
    input: JSON.stringify(input),
    encoding: "utf8",
    maxBuffer: 1 << 30,
    timeout: 100000,
  });

  assert.equal(result.status, 0, result.stderr);
  const replies = JSON.parse(result.stdout);
  assert.equal(replies.length, notes.length);

  for (const [i, { style: own, ...note }] of notes.entries()) {
    const [lines, ink] = expected(note, own);
    const { layout, layout_texts, measure, measure_texts } = replies[i];
    const what = JSON.stringify(notes[i]).slice(0, 2000);
    assert.deepEqual([plain(layout), layout_texts], layoutOf(lines), what);
    assert.deepEqual([plain(measure), measure_texts], measureOf(ink), what);
  }
}

/** The font under the name of one tsdraft knows, whose own face can then stand beside it. */
function renamed(bytes, family) {
  const copy = Buffer.from(bytes);
  const tables = Array.from({ length: copy.readUInt16BE(4) }, (_, i) => 12 + 16 * i);
  const table = tables.find((at) => copy.toString("latin1", at, at + 4) === "name");
  const start = copy.readUInt32BE(table + 8);
  const strings = start + copy.readUInt16BE(start + 4);

  for (let i = 0; i < copy.readUInt16BE(start + 2); i++) {
    const record = start + 6 + 12 * i;
    const wide = copy.readUInt16BE(record) !== 1;
    const name = Buffer.from(family, wide ? "utf16le" : "latin1");

    if (![1, 16].includes(copy.readUInt16BE(record + 6))) continue;
    assert.ok(name.length <= copy.readUInt16BE(record + 8), "The new name must fit");
    copy.writeUInt16BE(name.length, record + 8);
    (wide ? name.swap16() : name).copy(copy, strings + copy.readUInt16BE(record + 10));
  }

  return copy;
}

const folder = mkdtempSync(join(tmpdir(), "mtext-"));

const own = readTextFont("Given.ttf", shipped);
const read = { textStyles: [{ name: "S", family: own.family }] };
const given = withTextFonts(read, [own]).textStyles[0];

// TypeScript takes a face under a name it knows for its own paragraphs alone.
const alias = renamed(shipped, "Arial");
const fileFont = readTextFont("Given.ttf", alias);

const mixed = ["", "|b1", "|b0"].flatMap((option) =>
  [2, 0].map((width) => ({
    ...settings,
    width,
    value: `A{\\fArial${option};B C}D{\\fVerdana${option};E}\\S1/2;F{\\fArial${option};\\S1/2;}`,
    style: { family: "Arial", face: true },
  })),
);

try {
  compare(notes, own, shipped, (note, { face, ...style } = {}) => {
    const args = [note, face ? withFace(style, given) : style];

    return [layoutMtext(...args), measureMtext(...args)];
  });

  compare(mixed, fileFont, alias, ({ value, at, height, width }) => {
    const paragraph = { value, at, height, width, fileFont };

    return [layoutParagraph(paragraph), measureParagraph(paragraph)];
  });

  console.log(`Matched the layout and measure of ${notes.length + mixed.length} notes`);
} finally {
  rmSync(folder, { recursive: true });
}
