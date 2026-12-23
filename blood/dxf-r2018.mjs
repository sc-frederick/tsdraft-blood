import { placeAttribute } from "../src/blocks.ts";
import { storedColor } from "../src/colors.ts";
import { toDXFR2018 as writeR2018 } from "../src/dxf-r2018.ts";
import { hatchLines, loopBulged, maskOf } from "../src/fills.ts";
import { STANDARD_TEXT_STYLE } from "../src/fonts.ts";
import { fifteenDigits, fmt, writtenAngle } from "../src/format.ts";
import { isNumber } from "../src/guards.ts";
import { entityLinetype, lineweightCode } from "../src/linetypes.ts";
import { DrawingError, lint } from "../src/lint.ts";
import {
  lineSpacingStyleCode,
  paragraphAttachment,
  paragraphDirection,
} from "../src/paragraphs.ts";
import { TEXT_ALIGNS, TEXT_VERTICAL_ALIGNS } from "../src/rules.ts";
import { storedTransparency } from "../src/transparency.ts";

// Keep the packed runs and their text well below the string limit on Node.
// Entities past it stay with the TypeScript writer.
const limit = 250_000_000;

// Blood formats a number below 2^52 millionths. A larger one takes its text along.
const fixed = 2 ** 52 / 1e6;

// The most bytes of a group that holds a number, and of the groups of an
// entity or an attribute that hold no number and no string.
const numberSize = 28;
const entitySize = 288;
const largeEntitySize = 448;
const attributeSize = 320;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Thrown inside `take` for an entity whose fields Blood has no record for. */
const declined = new Error("Entity left to the TypeScript writer");

/** Writes a drawing as `toDXF` does, with one call to Blood for its common entities. */
export function toDXFR2018(drawing, options, call) {
  const asked = options.version;

  if (asked !== undefined && asked !== "R2018") {
    throw new Error("Unsupported DXF version: " + JSON.stringify(asked));
  }

  const errors = lint(drawing, options).filter(
    (d) => d.severity === "error" || d.rule === "check-capped",
  );

  if (errors.length > 0) throw new DrawingError(errors);

  return writeR2018(drawing, undefined, (names) => entityRuns(names, call));
}

// The input is the counts of names and runs, the place and size of each name,
// the runs, then the names. A run is its owner, its space, the next counted
// handle, its count and its entities. All integers are little-endian u32
// unless a byte holds them, and a number is a double.
function entityRuns({ styleOf, patternOf, blockOf }, call) {
  let bytes = new Uint8Array(65536);
  let view = new DataView(bytes.buffer);
  let at = 0;
  let capacity = 0;
  let runs = 0;
  let countAt = 0;
  let count = 0;
  const names = [];
  const indexes = new Map();

  function reserve(n) {
    if (at + n <= bytes.length) return;
    const next = new Uint8Array(Math.max(bytes.length * 2, at + n));
    next.set(bytes.subarray(0, at));
    bytes = next;
    view = new DataView(bytes.buffer);
  }

  function byte(value) {
    reserve(1);
    bytes[at++] = value;
  }

  function word(value) {
    reserve(4);
    view.setUint32(at, value, true);
    at += 4;
  }

  function double(value) {
    reserve(8);
    view.setFloat64(at, value, true);
    at += 8;
  }

  function literal(text) {
    byte(text.length);
    reserve(text.length);

    for (let i = 0; i < text.length; i++) bytes[at++] = text.charCodeAt(i);
    capacity += numberSize + text.length;
  }

  function number(value) {
    double(value);
    capacity += numberSize;

    if (!(Math.abs(value) < fixed)) literal(fmt(value));
  }

  // Blood takes whole turns off an angle, which needs its millionths.
  function angle(value) {
    if (!(Math.abs(value) < fixed)) throw declined;
    double(value);
    capacity += numberSize;
  }

  function point([x, y]) {
    number(x);
    number(y);
  }

  function name(value) {
    let index = indexes.get(value);

    if (index === undefined) {
      if (/[\uD800-\uDFFF]/.test(value)) throw declined;
      index = names.length;
      names.push(encoder.encode(value));
      indexes.set(value, index);
    }

    word(index);
    capacity += names[index].length;
  }

  // An escape can make a string almost three times as long. lint refuses a text
  // above U+FFFF, which an MTEXT's chunk could cut and a handle hashes by halves.
  function string(value) {
    word(0);
    const start = at;
    reserve(value.length * 3);

    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);

      if (code > 0x7f) {
        if (/[\uD800-\uDFFF]/.test(value)) throw declined;
        at = start + encoder.encodeInto(value, bytes.subarray(start)).written;
        break;
      }

      bytes[at++] = code;
    }

    view.setUint32(start - 4, at - start, true);
    capacity += 3 * (at - start);
  }

  function begin(kind, e, size = entitySize) {
    byte(kind);
    const flagsAt = at;
    let flags = 0;
    byte(0);
    // SEQEND names the layer again.
    name(e.layer);
    capacity += size + names[indexes.get(e.layer)].length;

    if (e.id !== undefined) {
      flags |= 1;
      byte(e.id.length);
      reserve(e.id.length);

      for (let i = 0; i < e.id.length; i++) bytes[at++] = e.id.charCodeAt(i);
    }

    const linetype = entityLinetype(e);

    if (linetype !== undefined) {
      flags |= 2;
      name(linetype);
    }

    const color = storedColor(e.color);

    if (color !== undefined) {
      flags |= 4;
      byte(color.index);

      if (color.rgb !== undefined) {
        flags |= 8;
        word(color.rgb);
      }
    }

    const transparency = storedTransparency(e.transparency);

    if (transparency !== undefined) {
      flags |= 16;
      word(transparency);
    }

    if (e.lineweight !== undefined && e.lineweight !== "ByLayer") {
      flags |= 32;
      word(lineweightCode(e.lineweight) + 3);
    }

    if (isNumber(e.linetypeScale) && e.linetypeScale !== 1) {
      flags |= 64;
      number(e.linetypeScale);
    }

    bytes[flagsAt] = flags;
  }

  function polyline(e) {
    begin(2, e);
    const { points, widths, bulges } = e;

    byte((e.closed ? 1 : 0) | (e.linetypeGeneration ? 2 : 0) | (widths ? 4 : 0) | (bulges ? 8 : 0));
    word(points.length);

    if (!widths) number(e.width ?? 0);

    for (let i = 0; i < points.length; i++) {
      point(points[i]);

      if (widths) {
        number(widths[i]?.[0] ?? 0);
        number(widths[i]?.[1] ?? 0);
      }

      if (bulges) number(bulges[i] ?? 0);
    }
  }

  function textFields(e, style, placed) {
    const widthFactor = placed?.widthFactor ?? style?.widthFactor ?? 1;
    const obliqueAngle = placed?.obliqueAngle ?? style?.obliqueAngle ?? 0;
    const align = e.align === "middle" ? 4 : TEXT_ALIGNS.indexOf(e.align ?? "left");
    const valign = TEXT_VERTICAL_ALIGNS.indexOf(e.valign ?? "baseline");

    const flags =
      (e.rotation === 0 ? 0 : 1) |
      (widthFactor === 1 ? 0 : 2) |
      (obliqueAngle === 0 ? 0 : 4) |
      (placed?.mirrored ? 8 : 0);

    byte(flags | (align << 4));
    byte(valign);
    point(e.at);
    number(e.height);
    string(e.value);

    if (flags & 1) number(e.rotation);

    if (flags & 2) number(widthFactor);

    if (flags & 4) number(obliqueAngle);
    name(style?.name ?? STANDARD_TEXT_STYLE);
    // The alignment point repeats the first, which may hold two long numbers.
    capacity += 4 * numberSize;
  }

  function insert(e) {
    const block = blockOf(e.block);
    const definitions = block?.attributes ?? [];

    if (definitions.some((definition) => definition.kind === "paragraph")) throw declined;
    begin(7, e, largeEntitySize);
    const [x, y] = e.scale ?? [1, 1];
    const rotated = e.rotation !== undefined && e.rotation !== 0;
    byte((x === 1 ? 0 : 1) | (y === 1 ? 0 : 2) | (rotated ? 4 : 0));
    word(definitions.length);
    name(e.block);
    point(e.at);

    if (x !== 1) number(x);

    if (y !== 1) number(y);

    if (rotated) number(e.rotation);

    for (const definition of definitions) {
      const style = styleOf(definition.style);
      const placed = placeAttribute(definition, style, e, block.base);
      name(definition.layer);
      string(definition.tag);
      textFields({ ...definition, ...placed }, style, placed);
      capacity += attributeSize;
    }

    return e.id === undefined && definitions.length > 0 ? definitions.length + 2 : 1;
  }

  function ellipse(e) {
    begin(8, e);
    point(e.center);
    point(e.majorAxis);
    number(e.ratio);
    // These follow writeEntity: the end is past the start by up to a turn.
    const radians = (t) => (writtenAngle(t) * Math.PI) / 180;
    const start = e.startParameter === undefined ? 0 : radians(e.startParameter);
    let end = e.endParameter === undefined ? 2 * Math.PI : radians(e.endParameter);

    if (end <= start) end += 2 * Math.PI;
    literal(start === 0 ? "0" : fifteenDigits(start));
    literal(fifteenDigits(end));
  }

  function paragraph(e) {
    if (e.columns) throw declined;
    begin(9, e);
    const [cos, sin] = paragraphDirection(e.rotation);
    const turned = cos !== 1 || sin !== 0;
    const mask = maskOf(e.mask);
    byte(
      (turned ? 1 : 0) |
        (mask ? 2 : 0) |
        (mask?.color === undefined ? 0 : 4) |
        (lineSpacingStyleCode(e) === 2 ? 8 : 0),
    );
    byte(paragraphAttachment(e));
    point(e.at);
    number(e.height);
    number(e.width ?? 0);
    string(e.value);
    name(styleOf(e.style)?.name ?? STANDARD_TEXT_STYLE);

    if (turned) {
      literal(fifteenDigits(cos));
      literal(fifteenDigits(sin));
    }

    number(e.lineSpacing ?? 1);

    if (!mask) return;

    if (mask.color !== undefined) byte(mask.color);
    number(mask.offsetFactor);
  }

  function hatch(e) {
    if (e.gradient !== undefined) throw declined;
    const pattern = hatchLines(e, patternOf);
    begin(10, e, largeEntitySize);
    byte(pattern ? 1 : 0);

    if (pattern) name(pattern.name);
    word(e.loops.length);

    for (const loop of e.loops) {
      const bulged = loopBulged(loop);
      byte(bulged ? 1 : 0);
      word(loop.points.length);
      capacity += 64;

      for (let i = 0; i < loop.points.length; i++) {
        point(loop.points[i]);

        if (bulged) number(loop.bulges?.[i] ?? 0);
      }
    }

    byte(pattern ? pattern.type : 1);

    if (!pattern) return;
    number(pattern.angle);
    number(pattern.scale);
    byte(pattern.crossed ? 1 : 0);
    word(pattern.lines.length);

    for (const line of pattern.lines) {
      for (const value of [line.angle, ...line.base, ...line.offset]) literal(fifteenDigits(value));
      word(line.dashes.length);
      capacity += 32;

      for (const dash of line.dashes) literal(fifteenDigits(dash));
    }
  }

  // Packs an entity and returns how many handles it counts when it has no id.
  function pack(e) {
    switch (e.kind) {
      case "line":
        begin(1, e);
        point(e.from);
        point(e.to);

        return 1;
      case "polyline":
        polyline(e);

        return 1;
      case "circle":
        begin(3, e);
        point(e.center);
        number(e.radius);

        return 1;
      case "arc":
        begin(4, e);
        point(e.center);
        number(e.radius);
        angle(e.startAngle);
        angle(e.endAngle);

        return 1;
      case "point":
        begin(5, e);
        point(e.at);
        angle(e.rotation ?? 0);

        return 1;
      case "text":
        begin(6, e);
        textFields(e, styleOf(e.style));

        return 1;
      case "insert":
        return insert(e);
      case "ellipse":
        ellipse(e);

        return 1;
      case "paragraph":
        paragraph(e);

        return 1;
      case "hatch":
        hatch(e);

        return 1;
      default:
        throw declined;
    }
  }

  return {
    take(entity, owner, paper, seed, follows) {
      const kept = [at, capacity, countAt, names.length];

      try {
        if (!follows) {
          name(owner);
          byte(paper ? 1 : 0);
          word(seed);
          countAt = at;
          word(0);
        }

        const counted = pack(entity);

        if (at + capacity > limit) throw declined;

        if (follows) count++;
        else {
          runs++;
          count = 1;
        }

        view.setUint32(countAt, count, true);

        return entity.id === undefined ? counted : 0;
      } catch (error) {
        if (error !== declined) throw error;
        let length;
        [at, capacity, countAt, length] = kept;

        // Forget the names only this entity had.
        for (const added of indexes.keys()) if (indexes.get(added) >= length) indexes.delete(added);
        names.length = length;

        return undefined;
      }
    },
    finish() {
      if (runs === 0) return [];
      const start = 8 + 8 * names.length;
      let size = start + at;

      for (const { length } of names) size += length;
      const input = new Uint8Array(size);
      const header = new DataView(input.buffer);
      header.setUint32(0, names.length, true);
      header.setUint32(4, runs, true);
      input.set(bytes.subarray(0, at), start);
      let end = start + at;
      names.forEach((text, i) => {
        header.setUint32(8 + 8 * i, end, true);
        header.setUint32(12 + 8 * i, text.length, true);
        input.set(text, end);
        end += text.length;
      });

      const output = call("tsdraft_dxf_r2018", input, 4 * runs + capacity);
      const sizes = new DataView(output.buffer, output.byteOffset);
      const texts = [];
      let from = 4 * runs;

      for (let i = 0; i < runs; i++) {
        const to = from + sizes.getUint32(4 * i, true);
        // The writer puts the line end after each run.
        texts.push(decoder.decode(output.subarray(from, to - 2)));
        from = to;
      }

      return texts;
    },
  };
}
