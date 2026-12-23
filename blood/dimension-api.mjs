// The public dimension functions, answered in Blood. A value the reference
// takes that these requests can't carry goes to it whole: a getter or a proxy,
// a field of another type, a number that isn't finite, and a name it refuses.
import {
  ARROWHEADS,
  DIMENSION_ANGLE_UNITS,
  DIMENSION_ARC_SYMBOLS,
  DIMENSION_FRACTIONS,
  DIMENSION_RADIAL_TEXTS,
  DIMENSION_TEXT_FITS,
  DIMENSION_TEXT_MOVES,
  DIMENSION_TEXT_PLACEMENTS,
  DIMENSION_UNITS,
  FEET_INCH_ZEROS,
  ZERO_SUPPRESSIONS,
} from "../src/arrowheads.ts";
import * as reference from "../src/dimensions.ts";
import { isObjectOrArray, isRecord, isString } from "../src/guards.ts";
import { textFontOf } from "../src/text-font.ts";
import { joinPoints } from "./dimension-points.mjs";
import { drawingBytes, isProxy } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const symbol = "tsdraft_dimension";
const options = { omitUndefined: true, limit: 16 << 20, initial: 2048 };
const pack = (value) => drawingBytes(value, options);
const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const near = (n) => Number.isFinite(n) && Math.abs(n) <= 1e12;

// Past this many turns the two engines may round a sine differently.
const degrees = (n) => near(n) && Math.abs(n) <= 1e6;
const size = (n) => near(n) && n >= 0;
const weight = (n) => size(n) && !Object.is(n, -0);
const point = (p) => Array.isArray(p) && p.length === 2 && near(p[0]) && near(p[1]);
const maybe = (check) => (value) => value === undefined || check(value);
const oneOf = (values) => (value) => values.includes(value);
const choice = (values) => maybe(oneOf(values));
const text = maybe(isString);

const words = { text, textBelow: text };
const radial = { center: point, point, textFromCenter: maybe(near) };

const kinds = {
  "linear-dimension": { from: point, to: point, line: point, angle: maybe(near) },
  "aligned-dimension": { from: point, to: point, offset: near },
  "radius-dimension": radial,
  "diameter-dimension": radial,
  "jogged-radius-dimension": { center: point, point, start: point, jog: point },
  "angular-dimension": { vertex: point, from: point, to: point, at: point },
  "arc-length-dimension": {
    center: point,
    radius: near,
    startAngle: degrees,
    endAngle: degrees,
    at: point,
  },
  "ordinate-dimension": {
    feature: point,
    origin: point,
    leaderEnd: point,
    axis: oneOf(["x", "y"]),
  },
};

const drawn = {
  ...words,
  textAt: maybe(point),
  scale: maybe(size),
  textPlacement: choice(DIMENSION_TEXT_PLACEMENTS),
  textMove: choice(DIMENSION_TEXT_MOVES),
};

const zeros = choice(ZERO_SUPPRESSIONS);

const length = {
  units: choice(DIMENSION_UNITS),
  precision: near,
  prefix: text,
  suffix: text,
  suppressZeros: zeros,
  feetInchZeros: choice(FEET_INCH_ZEROS),
  measurementScale: maybe(near),
  fraction: choice(DIMENSION_FRACTIONS),
  fractionScale: maybe(near),
};

const angle = {
  angleUnits: choice(DIMENSION_ANGLE_UNITS),
  anglePrecision: maybe(near),
  suppressAngleZeros: zeros,
};

const look = {
  ...length,
  ...angle,
  textHeight: size,
  arrowSize: size,
  extensionOffset: size,
  extensionBeyond: size,
  textGap: size,
  scale: maybe(size),
  lineExtension: maybe(size),
  dimensionLineweight: maybe(weight),
  extensionLineweight: maybe(weight),
  jogAngle: maybe(near),
  textStyle: text,
  arrowhead: choice(Object.keys(ARROWHEADS)),
  textPlacement: choice(DIMENSION_TEXT_PLACEMENTS),
  textFit: choice(DIMENSION_TEXT_FITS),
  textMove: choice(DIMENSION_TEXT_MOVES),
  radialText: choice(DIMENSION_RADIAL_TEXTS),
  arcSymbol: choice(DIMENSION_ARC_SYMBOLS),
};

const face = { font: text, widthFactor: maybe(near), obliqueAngle: maybe(near) };
const label = { value: isString, height: Number.isFinite, rotation: Number.isFinite };

const fits = (value, fields) =>
  isRecord(value) && Object.keys(fields).every((key) => fields[key](value[key]));

const measured = (dimension) =>
  isRecord(dimension) &&
  Object.hasOwn(kinds, dimension.kind) &&
  fits(dimension, kinds[dimension.kind]);

// Only the perpendicular coordinate of an ordinate leader may exceed
// the measurement limit. Its endpoints still need to fit the CAD writer.
function drawable(dimension, op) {
  if (op !== "picture" || dimension?.kind !== "ordinate-dimension") return measured(dimension);
  const { axis, origin, feature, leaderEnd } = dimension;
  const across = axis === "x" ? 0 : 1;

  const end = (p) =>
    Array.isArray(p) &&
    p.length === 2 &&
    near(p[across]) &&
    Number.isFinite(p[1 - across]) &&
    Math.abs(p[1 - across]) < 1e100;

  return (
    isRecord(dimension) &&
    (axis === "x" || axis === "y") &&
    point(origin) &&
    end(feature) &&
    end(leaderEnd)
  );
}

// Whether reading a field of its own runs none of the caller's code.
function ordinary(value) {
  if (!isObjectOrArray(value) || isProxy?.(value)) return false;

  return [Object.prototype, Array.prototype, null].includes(Object.getPrototypeOf(value));
}

const plain = (value) =>
  ordinary(value) &&
  Object.values(Object.getOwnPropertyDescriptors(value)).every((d) => "value" in d);

// The fields a function reads, so that no other one crosses.
function only(value, fields) {
  if (!ordinary(value)) return;
  const own = {};

  for (const key of Object.keys(fields)) {
    const property = Object.getOwnPropertyDescriptor(value, key);

    if (property && !("value" in property)) return;
    own[key] = property?.value;
  }

  return own;
}

const sender = (call) => (input, capacity) => requestBytes(call, symbol, input, capacity, 64 << 20);

// The reply to a request whose fields pass. A caller's object is only read
// once it is known to be plain, which writing the request finds out.
const asker = (send) => (request, passes) => {
  const input = pack(request);

  if (!input || !passes()) return;
  const reply = send(input, Math.min(4 << 20, 1024 + 4 * input.length));

  if (reply) return JSON.parse(decoder.decode(reply)).value;
};

// A dimension with all that its picture is drawn from. What a reader noted of a
// style or a font is kept beside it, by object, so the reference has those.
function askDrawn(ask, op, dimension, style, font) {
  if (reference.fileOutsideText.has(style) || (isRecord(font) && textFontOf(font))) return;

  return ask(
    { op, dimension, style, font: font ?? {} },
    () =>
      drawable(dimension, op) &&
      fits(dimension, drawn) &&
      fits(style, look) &&
      fits(font ?? {}, face),
  );
}

/** What the builders use of `src/dimensions.ts`, which the package doesn't export. */
export function dimensionRules(call) {
  const ask = asker(sender(call));

  return {
    dimensionDrawnProblem(dimension, style, textStyle, warn) {
      const found = askDrawn(ask, "problem", dimension, style, textStyle);

      if (!found) return reference.dimensionDrawnProblem(dimension, style, textStyle, warn);

      for (const message of found.warnings) warn?.(message);

      return found.problem ?? undefined;
    },
  };
}

export function dimensionAPI(call) {
  const send = sender(call);
  const ask = asker(send);

  function doubles(op, values, capacity) {
    const input = new Uint8Array(1 + 8 * values.length);
    input[0] = op;
    values.forEach((value, i) => {
      view(input).setFloat64(1 + 8 * i, value, true);
    });
    const reply = send(input, capacity);

    if (reply)
      return Array.from({ length: reply.length / 8 }, (_, i) =>
        view(reply).getFloat64(8 * i, true),
      );
  }

  return {
    angleNumber(radians, style) {
      const format = only(style, angle);

      const number =
        format &&
        ask({ op: "angle", radians, style: format }, () => size(radians) && fits(format, angle));

      return number ?? reference.angleNumber(radians, style);
    },

    arcLengthArc(dimension) {
      return (
        ask(
          { op: "arc", dimension },
          () => dimension?.kind === "arc-length-dimension" && measured(dimension),
        ) ?? reference.arcLengthArc(dimension)
      );
    },

    arrowheadHandles(arrowhead) {
      const handles = ask({ op: "arrow", arrowhead }, () => isString(arrowhead));

      return handles === undefined ? reference.arrowheadHandles(arrowhead) : (handles ?? undefined);
    },

    dimensionAngle(dimension) {
      if (plain(dimension)) {
        const given = dimension.angle ?? 0;
        const turn = near(given) && doubles(1, [given], 8);

        if (turn) return turn[0];
      }

      return reference.dimensionAngle(dimension);
    },

    dimensionArcPoints(arc) {
      if (plain(arc) && plain(arc.center) && arc.center.length === 2) {
        const angles = [arc.start, arc.end];
        const values = [...arc.center, arc.radius, ...angles];
        const flat = values.every(near) && angles.every(degrees) && doubles(2, values, 96);

        if (flat)
          return Array.from({ length: flat.length / 2 }, (_, i) => [flat[2 * i], flat[2 * i + 1]]);
      }

      return reference.dimensionArcPoints(arc);
    },

    dimensionFileText(dimension) {
      const own = only(dimension, words);
      const value = own && ask({ op: "file", dimension: own }, () => fits(own, words));

      return value === undefined ? reference.dimensionFileText(dimension) : (value ?? undefined);
    },

    dimensionMeasure(dimension) {
      return (
        ask({ op: "measure", dimension }, () => measured(dimension)) ??
        reference.dimensionMeasure(dimension)
      );
    },

    dimensionPicture(dimension, style, font) {
      const picture = askDrawn(ask, "picture", dimension, style, font);

      return picture
        ? joinPoints(picture, dimension)
        : reference.dimensionPicture(dimension, style, font);
    },

    dimensionPictureHandles(place) {
      return (
        ask({ op: "handles", place }, () => fits(place, { id: text, layout: text })) ??
        reference.dimensionPictureHandles(place)
      );
    },

    dimensionStyleHandle(name) {
      return (
        ask({ op: "style", name }, () => isString(name)) ?? reference.dimensionStyleHandle(name)
      );
    },

    dimensionTextMove(style) {
      if (plain(style)) {
        const own = style.textMove ?? undefined;

        const input = Uint8Array.of(
          3,
          Number(own !== undefined),
          Number(style.textFit === "leader"),
        );

        const move = send(input, 4)?.[0];

        if (move !== undefined) return [own, "leader", "line"][move];
      }

      return reference.dimensionTextMove(style);
    },

    dimensionTexts(dimension, measurement, format) {
      const own = only(dimension, words);
      const numbers = only(format, length);

      const texts =
        own &&
        numbers &&
        ask(
          { op: "texts", dimension: own, length: measurement, format: numbers },
          () => near(measurement) && fits(own, words) && fits(numbers, length),
        );

      if (!texts) return reference.dimensionTexts(dimension, measurement, format);

      return [texts[0], texts[1] ?? undefined];
    },

    findDimensionStyle(drawing, name) {
      const styles = plain(drawing) ? drawing.dimensionStyles : undefined;

      const index =
        styles && ask({ op: "find", styles, name }, () => Array.isArray(styles) && isString(name));

      if (index === undefined) return reference.findDimensionStyle(drawing, name);

      return index < 0 ? undefined : styles[index];
    },

    mtextOfLabel(value) {
      return ask({ op: "label", value }, () => isString(value)) ?? reference.mtextOfLabel(value);
    },

    pictureTexts(picture, font) {
      const parts = { label: true, textMiddle: true, below: true };
      const own = only(picture, parts);
      const below = own?.below && only(own.below, { label: true, middle: true });

      const texts =
        own &&
        (own.below === undefined || below) &&
        ask(
          {
            op: "paragraphs",
            picture: { label: own.label, below: below && { label: below.label } },
            font: font ?? {},
          },
          () =>
            fits(own.label, label) &&
            (!below || fits(below.label, label)) &&
            fits(font ?? {}, face),
        );

      if (!texts) return reference.pictureTexts(picture, font);
      texts[0].at = own.textMiddle;

      if (texts.length > 1) texts[1].at = below.middle;

      return texts;
    },
  };
}
