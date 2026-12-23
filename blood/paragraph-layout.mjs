import { FONT_METRICS_RANGES } from "../src/font-metrics.ts";
import { FONTS } from "../src/fonts.ts";
import { isFunction, isNumber, isString } from "../src/guards.ts";
import { parseParagraph } from "../src/paragraph-codes.ts";
import {
  layoutWithCodes,
  measured,
  paragraphDirection,
  settingsOf,
  withLayoutBackend,
} from "../src/paragraphs.ts";
import { textInk } from "../src/text-font.ts";
import { COLUMNS, facesOf } from "./paragraph-faces.mjs";
import { problems } from "./paragraph.mjs";

// The input's first numbers, as paragraph-layout.blood names their places.
const inputNumbers = 21;
const layoutNumbers = 18;
const measureNumbers = 24;
const runNumbers = 12;
const suppliedFace = 33;

// Past these the reference lays out: a longer value, a number whose sums could overflow and a
// value with more angles than Blood looks through.
const longest = 0x400000;
const largest = 1e15;
const mostAngles = 64;
const mostOutput = 0x3fffffff;

const names = Object.keys(FONTS);
const places = new Map(names.map((name, i) => [name, i]));
const faces = facesOf().map(({ font, bold }) => ({ font, bold: bold === true }));
const aligns = [undefined, "center", "right"];
const valigns = [undefined, "middle", "bottom"];
const strokeKinds = ["underline", "overline", "strike-through", "bar"];
const littleEndian = new Uint8Array(Uint16Array.of(1).buffer)[0] === 1;

const suppliedTables = new WeakMap();
const rows = FONT_METRICS_RANGES.reduce((n, [first, last]) => n + last - first + 1, 0);

/** A supplied face's numbers as Blood reads them, and a byte for each character it has. */
export function suppliedTable(ink) {
  let table = suppliedTables.get(ink);

  if (table) return table;
  const numbers = [ink.below, ink.afterStack, ink.unit];

  for (let row = 0; row < rows; row++) for (const column of COLUMNS) numbers.push(ink[column][row]);
  table = new Uint8Array(8 * numbers.length + rows);
  table.set(new Uint8Array(Float64Array.from(numbers).buffer));
  table.set(ink.available.map(Number), 8 * numbers.length);
  suppliedTables.set(ink, table);

  return table;
}

/** The angles the value's `\Q` codes may set and their tangents, by this host's own `Math.tan`. */
function anglesOf(value) {
  const found = new Map();

  if (!value.includes("\\Q")) return found;

  for (const [, angle] of value.matchAll(/\\Q(-?[\d.]+);/g)) {
    if (found.has(angle)) continue;

    if (found.size === mostAngles) return undefined;
    found.set(angle, tangentOf(Number(angle)));
  }

  return found;
}

function tangentOf(angle) {
  const tangent = Math.tan((angle * Math.PI) / 180);

  return Number.isFinite(tangent) ? tangent : 0;
}

function textOf(units) {
  let text = "";

  for (let i = 0; i < units.length; i += 4096) {
    text += String.fromCharCode.apply(null, units.subarray(i, i + 4096));
  }

  return text;
}

/** The characters the layout draws, whose places its numbers give. */
function drawnText(bytes, count, value) {
  return count < 0
    ? value
    : textOf(new Uint16Array(bytes.buffer, bytes.byteOffset + bytes.length - 2 * count, count));
}

export function layoutOf({ bytes, numbers: n }, value, settings, lean) {
  const text = drawnText(bytes, n[8], value);
  const lines = [];
  const strokes = [];
  const frame = [n[9], n[10], n[11], n[12]];
  const columns = [];
  let at = layoutNumbers;

  for (let i = 0; i < n[7]; i++, at += 4) columns.push([n[at], n[at + 1], n[at + 2], n[at + 3]]);

  // Without columns the frame is the one column, and the same array.
  if (!settings.columns) columns[0] = frame;

  for (let i = 0; i < n[5]; i++) {
    const line = at;
    const runs = [];
    at += 8;

    for (let end = at + runNumbers * n[line + 7]; at < end; at += runNumbers) {
      const face = n[at + 5];
      const supplied = face === suppliedFace;
      const color = n[at + 11];

      runs.push({
        value: text.slice(n[at], n[at + 1]),
        x: n[at + 2],
        baseline: n[at + 3],
        height: n[at + 4],
        font: supplied ? settings.fileFont.family : faces[face].font,
        ...(supplied && { fileFont: settings.fileFont }),
        bold: !supplied && faces[face].bold,
        advance: n[at + 6],
        start: n[at + 7],
        end: n[at + 8],
        widthFactor: n[at + 9],
        obliqueAngle: n[at + 10],
        color: color < 0 ? undefined : color,
      });
    }

    lines.push({
      value: text.slice(n[line], n[line + 1]),
      runs,
      baseline: n[line + 2],
      start: n[line + 3],
      end: n[line + 4],
      top: n[line + 5],
      column: n[line + 6],
    });
  }

  for (let i = 0; i < n[6]; i++, at += 5) {
    strokes.push({
      kind: strokeKinds[n[at]],
      from: [n[at + 1], n[at + 2]],
      to: [n[at + 3], n[at + 4]],
    });
  }

  return {
    lines,
    strokes,
    frame,
    columns,
    ink: n[13] ? [n[14], n[15], n[16], n[17]] : undefined,
    lean,
    widthFactor: settings.widthFactor,
    obliqueAngle: settings.obliqueAngle,
    approximate: n[4] !== 0,
    problem: problems[n[0]]?.(String.fromCharCode(n[1]), value.slice(n[2], n[3])),
  };
}

function cornersOf(n, at) {
  return [
    [n[at], n[at + 1]],
    [n[at + 2], n[at + 3]],
    [n[at + 4], n[at + 5]],
    [n[at + 6], n[at + 7]],
  ];
}

export function measureOf({ bytes, numbers: n }, paragraph) {
  const text = drawnText(bytes, n[2], paragraph.value);
  const lines = [];

  for (let i = 0, at = measureNumbers; i < n[1]; i++, at += 11) {
    lines.push({
      value: text.slice(n[at], n[at + 1]),
      corners: cornersOf(n, at + 3),
      column: n[at + 2],
    });
  }

  const inked = n[3] !== 0;

  return {
    box: inked ? [n[20], n[21], n[22], n[23]] : undefined,
    height: inked ? n[23] - n[21] : 0,
    bottom: inked ? n[21] : (paragraph.at?.[1] ?? 0),
    corners: inked ? cornersOf(n, 12) : undefined,
    frame: cornersOf(n, 4),
    lines,
    approximate: n[0] !== 0,
  };
}

// What a session keeps: layouts of short values, by the value and then by every field a layout
// reads. It starts over when full, and leaves columns, whose lists a caller may share, alone.
const cachedLength = 1024;
const cachedLayouts = 8192;
const cachedCharacters = 0x100000;
const cachedSettings = 32;

function sameSettings(a, b) {
  return (
    a.height === b.height &&
    a.width === b.width &&
    a.font === b.font &&
    a.fileFont === b.fileFont &&
    a.widthFactor === b.widthFactor &&
    a.obliqueAngle === b.obliqueAngle &&
    a.align === b.align &&
    a.valign === b.valign &&
    a.lineSpacing === b.lineSpacing &&
    a.lineSpacingStyle === b.lineSpacingStyle
  );
}

function layoutSession(layout) {
  const values = new Map();
  let count = 0;
  let characters = 0;

  return {
    layout(paragraph, kind) {
      const { value } = paragraph;

      if (!isString(value) || value.length > cachedLength || paragraph.columns !== undefined) {
        return layout(paragraph, kind);
      }

      let held = values.get(value);

      for (const entry of held ?? []) {
        if (entry.kind === kind && sameSettings(entry.settings, paragraph)) return entry.layout;
      }

      const found = layout(paragraph, kind);

      if (!found || held?.length === cachedSettings) return found;

      if (count === cachedLayouts || characters > cachedCharacters) {
        values.clear();
        count = 0;
        characters = 0;
        held = undefined;
      }

      if (!held) {
        values.set(value, (held = []));
        characters += value.length;
      }

      // The fields alone, since a caller may use its object again for another paragraph.
      const { height, width, font, fileFont, widthFactor, obliqueAngle } = paragraph;
      const { align, valign, lineSpacing, lineSpacingStyle } = paragraph;

      const settings = {
        height,
        width,
        font,
        fileFont,
        widthFactor,
        obliqueAngle,
        align,
        valign,
        lineSpacing,
        lineSpacingStyle,
      };

      held.push({ kind, settings, layout: found });
      count++;

      return found;
    },
  };
}

/**
 * Scopes in which `layout` lays out the library's own paragraphs, where it gives a layout and does
 * not leave one to the reference.
 */
export function layoutScopes(layout) {
  /** The layouts the call being run shares, or undefined between calls. */
  let session;

  function inSession(next, run) {
    const before = session;
    session = next;

    try {
      return withLayoutBackend(next, run);
    } finally {
      session = before;
    }
  }

  return {
    /**
     * Runs a synchronous call of the library, and lays each paragraph out once for as long as it
     * runs. A call inside another shares its layouts. Nothing here reaches a call outside it, and
     * work after an `await` in `run` is the reference's.
     */
    within: (run) => inSession(session ?? layoutSession(layout), run),
    /**
     * A caller's own function as `within` must call it, so that what it asks of the library is
     * laid out anew by the library it asks. Anything else stays as it is.
     */
    outside(callback) {
      if (!isFunction(callback)) return callback;

      return function (...args) {
        return inSession(undefined, () => callback.apply(this, args));
      };
    },
  };
}

export function paragraphLayoutAPI(call) {
  let input = new Uint8Array(8192);
  let numbers = new Float64Array(input.buffer);

  /** Blood's answer for a paragraph, or undefined for one the reference must lay out. */
  function ask(operation, value, settings, lean, kind, place) {
    const { height, widthFactor, obliqueAngle, width, factor, columns, fileFont } = settings;
    const heights = columns?.heights ?? [];
    const angles = anglesOf(value);

    if (
      !angles ||
      height > largest ||
      // A plain left-aligned paragraph only compares against its width.
      // Columns, alignment and placed frames can multiply it or add offsets.
      (width > largest &&
        (operation !== 0 || kind || columns || settings.align || value.includes("\\"))) ||
      Math.abs(widthFactor) > largest ||
      columns?.gutter > largest ||
      heights.some((tall) => tall > largest)
    ) {
      return undefined;
    }

    const table = fileFont && suppliedTable(textInk(fileFont));
    const start = 8 * (inputNumbers + heights.length + 2 * angles.size) + (table?.length ?? 0);
    const size = start + 2 * value.length;

    if (size > input.length) {
      input = new Uint8Array(8 * Math.ceil(size / 4));
      numbers = new Float64Array(input.buffer);
    }

    numbers[0] = operation;
    numbers[1] =
      (kind === "dimension" ? 1 : 0) |
      (kind === "cell" ? 2 : 0) |
      (settings.exactly ? 4 : 0) |
      (settings.font === undefined && !fileFont ? 8 : 0) |
      (fileFont ? 16 : 0) |
      (columns?.fixed ? 32 : 0) |
      (columns?.repeat ? 64 : 0);
    numbers[2] = places.get(settings.font) ?? 0;
    numbers[3] = aligns.indexOf(settings.align);
    numbers[4] = valigns.indexOf(settings.valign);
    numbers[5] = height;
    numbers[6] = widthFactor;
    numbers[7] = obliqueAngle;
    numbers[8] = lean;
    numbers[9] = width;
    numbers[10] = factor;
    numbers[11] = columns?.count ?? 0;
    numbers[12] = columns?.gutter ?? 0;
    numbers[13] = heights.length;
    numbers[14] = angles.size;
    // A supplied face of the same name as one of FONTS draws on in one run with it.
    numbers[15] = (fileFont && places.get(fileFont.family)) ?? names.length;

    for (let i = 0; i < 4; i++) numbers[16 + i] = place?.[i] ?? 0;
    numbers[20] = value.length;
    let at = inputNumbers;

    for (let i = 0; i < heights.length; i++) numbers[at++] = heights[i];

    for (const [angle, tangent] of angles) {
      numbers[at++] = Number(angle);
      numbers[at++] = tangent;
    }

    if (table) input.set(table, 8 * at);
    const units = new Uint16Array(input.buffer, start, value.length);

    for (let i = 0; i < value.length; i++) units[i] = value.charCodeAt(i);
    const packed = input.subarray(0, size);
    // The adapters keep 64 KB for a call of this size, and Blood says when it needs more.
    let capacity = Math.max(65536 - size, 8192 + 16 * value.length);
    let bytes = call("tsdraft_paragraph_layout", packed, capacity, true);

    if (bytes?.length === 8) {
      [capacity] = new Float64Array(bytes.buffer, bytes.byteOffset, 1);
      bytes =
        capacity <= mostOutput
          ? call("tsdraft_paragraph_layout", packed, capacity, true)
          : undefined;
    }

    // A value past this one takes its buffer with it.
    if (input.length > 0x100000) {
      input = new Uint8Array(8192);
      numbers = new Float64Array(input.buffer);
    }

    return (
      bytes && {
        bytes,
        numbers: new Float64Array(bytes.buffer, bytes.byteOffset, bytes.length >> 3),
      }
    );
  }

  function readable({ value }) {
    return littleEndian && isString(value) && value.length <= longest;
  }

  function layout(paragraph, kind) {
    if (!readable(paragraph)) return undefined;
    const settings = settingsOf(paragraph);
    const lean = tangentOf(settings.obliqueAngle);
    const answer = ask(0, paragraph.value, settings, lean, kind);

    return answer && layoutOf(answer, paragraph.value, settings, lean);
  }

  const layoutAs = (kind) => (paragraph) =>
    layout(paragraph, kind) ?? layoutWithCodes(paragraph, parseParagraph, kind);

  function measure(paragraph, kind) {
    const { at } = paragraph;

    if (!readable(paragraph)) return undefined;

    if (at !== undefined && !(Array.isArray(at) && isNumber(at[0]) && isNumber(at[1]))) {
      return undefined;
    }

    const settings = settingsOf(paragraph);
    const place = [at?.[0] ?? 0, at?.[1] ?? 0, ...paragraphDirection(paragraph.rotation)];
    const lean = tangentOf(settings.obliqueAngle);
    const answer = ask(1, paragraph.value, settings, lean, kind, place);

    return answer && measureOf(answer, paragraph);
  }

  const measureAs = (kind) => (paragraph) =>
    measure(paragraph, kind) ??
    measured(paragraph, layoutWithCodes(paragraph, parseParagraph, kind));

  return {
    layoutParagraph: layoutAs(undefined),
    layoutCellText: layoutAs("cell"),
    layoutDimensionText: layoutAs("dimension"),
    measureParagraph: measureAs(undefined),
    measureDimensionText: measureAs("dimension"),
    ...layoutScopes(layout),
  };
}
