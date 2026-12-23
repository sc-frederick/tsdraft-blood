// A regular TrueType face for one file's own text styles. These measurements travel
// with those styles, never with other drawings that happen to use the same names.
import { FONT_METRICS_RANGES, type FontMetrics } from "./font-metrics.ts";
import { nearestFont } from "./fonts.ts";
import { isString } from "./guards.ts";
import type { DrawingRead } from "./read/model.ts";
import { readTrueType } from "./truetype.ts";

/** A regular TrueType face for text in an existing drawing. */
export interface TextFont {
  /** The basename of the file that supplied the measurements. */
  readonly file: string;
  /** The family in the font's name table. */
  readonly family: string;
  /** The top of a capital A, as a fraction of the em. */
  readonly capHeight: number;
}

/** The widths that place a single line, for a capital height of one. */
export type LineMetrics = Pick<FontMetrics, "below" | "advances" | "heads" | "tails">;

export interface TextInk extends FontMetrics {
  /** The width of one design unit at a capital height of one. */
  readonly unit: number;
  /** Distinguishes different files with the same family and name in a layout cache. */
  readonly id: number;
  readonly available: readonly boolean[];
  readonly low: readonly number[];
  readonly high: readonly number[];
}

const measurements = new WeakMap<TextFont, TextInk>();
let lastId = 0;

/** Get only measurements made by the reader. A drawing's JSON cannot supply them. */
export function textInk(font: TextFont): TextInk | undefined {
  return measurements.get(font);
}

/**
 * Measure a regular TrueType file once for use with `withTextFonts`, `measureText` or `measureParagraph`.
 * Pass the file name alone. The result keeps no font bytes. Throws a RangeError if
 * the face cannot be measured or its licence bits do not allow a PDF subset.
 */
export function readTextFont(file: string, bytes: Uint8Array): TextFont {
  if (
    !isString(file) ||
    file.length > 255 ||
    !/^[^\\/:]+\.ttf$/i.test(file) ||
    Array.from(file).some((c) => c.charCodeAt(0) < 32)
  )
    throw new RangeError("Give the TrueType file name alone, including .ttf");
  const font = readTrueType(bytes);

  if (isString(font)) throw new RangeError(`Cannot measure ${file} because ${font}`);
  const { family, winDescent } = font;

  if (!family || family.length > 127 || !/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(family))
    throw new RangeError(`The font in ${file} needs a readable family name`);

  if (!font.regular) throw new RangeError(`Use the regular, static face of ${family}`);
  const height = font.ink(font.glyph(65))?.[3];

  if (!height || height < 1 || winDescent === undefined)
    throw new RangeError(`The font in ${file} needs a capital A and a Windows descent`);

  const advances: number[] = [];
  const heads: number[] = [];
  const tails: number[] = [];
  const low: number[] = [];
  const high: number[] = [];
  const lefts: number[] = [];
  const rights: number[] = [];
  const tops: number[] = [];
  const bottoms: number[] = [];
  const stackTops: number[] = [];
  const available: boolean[] = [];
  const replacement = font.glyph(63);
  let afterStack = 0;

  for (const [first, last] of FONT_METRICS_RANGES)
    for (let c = first; c <= last; c++) {
      const g = font.glyph(c);
      const advance = font.advance(g || replacement);
      const ink = font.ink(g || replacement);
      const [left, bottom, right, top] = ink ?? [0, -1, 0, 0];
      const space = c === 32 || c === 160;

      available.push(
        g !== 0 && (ink !== undefined || space) && left <= right && bottom <= top && advance > 0,
      );
      advances.push(advance / height);
      heads.push(Math.min(0, left) / height);
      tails.push(Math.max(0, right - advance) / height);
      // A space is one unit deep, even in a face that gives it an empty box.
      low.push(space ? -1 / height : bottom / height);
      // A mark above the baseline contributes its ink height. An apostrophe in a
      // word need not lift the capitals.
      high.push((top - Math.max(0, bottom)) / height);
      // A paragraph removes the side bearings at its ends. A space keeps
      // its full advance. An accent floating above the baseline contributes
      // its own height, and a stack can be shorter than a capital.
      lefts.push(space ? 0 : Math.max(0, left) / height);
      rights.push((space ? advance : right) / height);
      tops.push(Math.max(1, (top - Math.max(bottom, 0)) / height));
      bottoms.push(space ? 0 : Math.min(0, bottom) / height);
      stackTops.push(space ? 0 : (Math.max(0, top) - bottom) / height);
      // A fraction leaves the right side bearing of the digit zero.

      if (c === 48) afterStack = (advance - right) / height;
    }

  return registerTextFont(
    { file, family, capHeight: height / font.unitsPerEm },
    {
      unit: 1 / height,
      below: winDescent / height,
      advances,
      heads,
      tails,
      available,
      low,
      high,
      lefts,
      rights,
      tops,
      bottoms,
      stackTops,
      afterStack,
    },
  );
}

/** The native and TypeScript readers share the same face and layout cache. */
export function registerTextFont(face: TextFont, ink: Omit<TextInk, "id">): TextFont {
  Object.freeze(face);
  measurements.set(face, { id: ++lastId, ...ink });

  return face;
}

type FontStyle = { readonly font?: string };

// Keep the read a plain data object, with no symbol keys or hidden fields.
const faces = new WeakMap<FontStyle, TextFont>();

/** Associate a measured face without adding fields to the saved drawing. */
export function attachTextFont(style: FontStyle, face: TextFont): void {
  if (!measurements.has(face)) throw new TypeError("Supply a face made by readTextFont");
  faces.set(style, face);
}

/** The measured face of a file style, if supplied. */
export function textFontOf(style: FontStyle | undefined): TextFont | undefined {
  return style && faces.get(style);
}

/** Carry a file's measurements to a style used for its pictures or additions. */
export function withFace<T extends FontStyle>(style: T, from: FontStyle | undefined): T {
  const face = textFontOf(from);

  if (face) faces.set(style, face);

  return style;
}

/**
 * Return a read with the measurements of the supplied fonts on the matching styles.
 * Match the file name without its path and the family, when given. Both must
 * agree when the style has both. The first regular face of a family wins.
 * A missing face leaves the ordinary warning and the refusal of a justified addition in place.
 * The built-in fonts keep their own measurements.
 */
export function withTextFonts(read: DrawingRead, fonts: readonly TextFont[]): DrawingRead {
  const families = new Map<string, TextFont>();
  const files = new Map<string, TextFont>();

  for (const f of fonts) {
    if (!measurements.has(f)) throw new TypeError("Supply a face made by readTextFont");
    const key = f.family.toLowerCase();

    if (families.has(key)) continue;
    families.set(key, f);
    const file = f.file.toLowerCase();

    if (!files.has(file)) files.set(file, f);
  }

  let changed = false;

  const textStyles = read.textStyles.map((style) => {
    const family = style.family ?? "";
    const file = style.font ?? "";
    let face: TextFont | undefined;

    // Do not take the regular face for an italic or bold file of the same family.
    if (
      !style.glyphFile &&
      !style.bigFont &&
      family.length <= 127 &&
      file.length <= 1024 &&
      (!file || /\.ttf$/i.test(file)) &&
      !nearestFont(family || file).exact
    ) {
      const leaf = file.slice(Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1);
      face = family ? families.get(family.toLowerCase()) : files.get(leaf.toLowerCase());

      if (leaf && face?.file.toLowerCase() !== leaf.toLowerCase()) face = undefined;
    }

    if (face === textFontOf(style)) return style;
    changed = true;
    const measured = { ...style };

    if (face) attachTextFont(measured, face);

    return measured;
  });

  return changed ? { ...read, textStyles } : read;
}
