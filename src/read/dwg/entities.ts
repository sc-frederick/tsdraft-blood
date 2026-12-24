// What a decoded DWG entity reads as: the kinds of `ReadEntity`, each in the world's coordinates
// with the pen it sets for itself, as the core's `readDXF` reads the same entity from a DXF.
import { decipherSat, sabEdges, satEdges } from "../modeler.ts";
import {
  dimensionTextParts,
  gradientDegrees,
  readColor,
  type Point3,
  type ReadEdge,
  type ReadAttribute,
  type ReadAttributeDefinition,
  type ReadAttributeParagraph,
  type ReadColor,
  type ReadDimension,
  type ReadDimensionStyleOverrides,
  type ReadEntity,
  type ReadLeader,
  type ReadLeaderRoot,
  type ReadMultileaderStated,
  type ReadModelerGeometry,
  type ReadRadialDimension,
  type ReadAngularDimension,
  type ReadOrdinateDimension,
  type ReadArcLengthDimension,
  type ReadEntityBase,
  type ReadMark,
  type ReadGradient,
  type ReadHatchLoop,
  type ReadInsert,
  type ReadMask,
  type ReadTable,
  type ReadTableCell,
  type ReadSpline,
  type ReadTextPlacement,
  type ReadViewport,
} from "../model.ts";
import { fitSpline, ellipsePoint, splinePoint } from "../../curves.ts";
import { SPLINE_DEGREE_MOST } from "../../rules.ts";
import { fromImagePixels, wholeImageClip } from "../../images.ts";
import { LINEWEIGHTS } from "../../linetypes.ts";
import { readAlpha } from "../../transparency.ts";
import { type ParagraphColumns } from "../../paragraphs.ts";
import { type Point } from "../../drawing.ts";
import {
  fieldOf,
  R2004,
  R2013,
  R2018,
  type Cmc,
  type Enc,
  type Rec,
  type Value,
  type Eed,
} from "./schema.ts";
import { isNumber, isObjectOrArray, isString } from "../../guards.ts";
import { absolute } from "./document.ts";
import { hexOf } from "./handles.ts";
import { map } from "../records.ts";
import { MAX_TAGS, MTEXT_CHARACTERS, sidesOf } from "../entities.ts";
import { heldText } from "./text.ts";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** What a decoded record reads as: an entity, a kind left out and why, or a record that is broken. */
export type Reading =
  | {
      readonly entity: ReadEntity;
      /** What a dimension or a leader overrides by handle, named once it is kept, as `readDXF` names them. */
      readonly named?: ReadDimensionStyleOverrides;
      /**
       * What a table counts as `readDXF` reads its groups, which refuses it past the room left: one,
       * and one for each row, column and cell, merged cells included, and for each 32 characters
       * of the cells' text together.
       */
      readonly counted?: number;
    }
  | { readonly other: string }
  | { readonly malformed: string };

/** What a dimension or a leader overrides: by value, and the names of the records it names by handle. */
export interface Overrides {
  readonly values: ReadDimensionStyleOverrides;
  readonly named: ReadDimensionStyleOverrides;
}

/** The names of the records an entity refers to, by handle. */
export interface Names {
  /** A layer's name, `0` for none. */
  layer(handle: number | undefined): string;
  linetype(handle: number | undefined): string | undefined;
  /** A text style's name, `Standard` for none. */
  textStyle(handle: number | undefined): string;
  /** A dimension style's name, `Standard` for none. */
  dimensionStyle(handle: number | undefined): string;
  /** A block's name as its BLOCK entity gives it, `` for none. */
  block(handle: number | undefined): string;
  /** A multileader style's name, where the dictionary of them names it. */
  leaderStyle(handle: number | undefined): string | undefined;
  /** The length of an old leader's hook line in a dimension style: its arrow size, scaled. */
  hookLength(handle: number | undefined): number;
  /** The path of an image definition, where the handle is one's. */
  imagePath(handle: number | undefined): string | undefined;
  /** The path and page of a PDF definition, where the handle is one's. */
  underlayPage(handle: number | undefined): { path: string; page: string } | undefined;
  /** A table style's name, where the dictionary of them names it. */
  tableStyle(handle: number | undefined): string | undefined;
  /** The mark of tsdraft's an entity holds in its extended data, where it holds one. */
  mark(rec: Rec): ReadMark | undefined;
  /** What a dimension or a leader sets of its dimension style, in its extended data. */
  overrides(rec: Rec): Overrides | undefined;
  /** A linetype's name, where the handle is one's. */
  linetypeNamed(handle: number | undefined): string | undefined;
  /** A color of a book, where the handle is a DBCOLOR's: its true color, its book and its name. */
  colorBook(
    handle: number | undefined,
  ): { readonly rgb: number; readonly book: string; readonly name: string } | undefined;
}

/** A handle as the read model keeps it: upper-case hexadecimal digits. */
export const hex = hexOf;

/** The handle a reference field of a record names, or undefined for a null or missing one. */
export function target(rec: Rec, field: string, own: number): number | undefined {
  const value = fieldOf.handle(rec, field);

  if (value === undefined) return undefined;
  const h = absolute(value.code, value.value, own);

  return h === undefined || h === 0 ? undefined : h;
}

/** The handles of a list of reference fields. */
export function targets(rec: Rec, field: string, own: number): number[] {
  const list = fieldOf.handles(rec, field);

  if (list === undefined) return [];
  const out: number[] = [];

  for (const value of list) {
    const h = absolute(value.code, value.value, own);

    if (h !== undefined && h !== 0) out.push(h);
  }

  return out;
}

/**
 * A number of a record, or `otherwise` where it has none or holds one that is not finite, as the
 * core's `readDXF` takes a group that does not read as a finite number to be missing.
 */
export const numberAt = (rec: Rec, field: string, otherwise = 0): number => {
  const v = rec[field];

  return isNumber(v) && Number.isFinite(v) ? v : otherwise;
};

const n = numberAt;

/** The three numbers of a direction, each 0 where it is not finite, or straight up for none. */
const xyz = (rec: Rec, field: string): readonly number[] => {
  const v = fieldOf.numbers(rec, field);

  return v ? v.map((x) => (Number.isFinite(x) ? x : 0)) : [0, 0, 1];
};

/** The first two numbers of a point, each 0 where it is not finite. */
export const pointAt = (rec: Rec, field: string): Point => {
  const v = fieldOf.numbers(rec, field);
  const at = (x: number | undefined): number => (x !== undefined && Number.isFinite(x) ? x : 0);

  return [at(v?.[0]), at(v?.[1])];
};

const xy = pointAt;

/** A number of a list, or `otherwise` where it has none or holds one that is not finite. */
const numberIn = (list: Value | undefined, at: number, otherwise: number): number => {
  const v = Array.isArray(list) ? list[at] : undefined;

  return isNumber(v) && Number.isFinite(v) ? v : otherwise;
};

/** How an entity's own coordinates lie in the world: 1 as they are, -1 mirrored, 0 tilted. */
export type Facing = 1 | -1 | 0;

/** How its own coordinates lie, from its extrusion: as `facing` in the core's DXF reader. */
export function facing(extrusion: readonly number[] | undefined): Facing {
  const [x = 0, y = 0, z = 1] = extrusion ?? [];

  if (Math.abs(x) > 1e-9 || Math.abs(y) > 1e-9 || z === 0) return 0;

  return z > 0 ? 1 : -1;
}

/** A point of an entity's own coordinates, in the world's, for an entity that faces up or down. */
const placed = (p: Point, face: Facing): Point => (face === -1 ? [-p[0], p[1]] : p);

/** An angle of an entity's own coordinates in the world's, in degrees. */
const turned = (angle: number, face: Facing): number =>
  face === -1 ? (((180 - angle) % 360) + 360) % 360 : angle;

/** An angle in degrees, from 0 up to 360. */
const degrees = (a: number): number => ((a % 360) + 360) % 360;

/** Radians as degrees. */
export const inDegrees = (radians: number): number => (radians * 180) / Math.PI;

/** The last record whose decoder found every number finite as it read them. */
let lastFinite: Rec | undefined;

/** Notes that every number `record` holds is finite, so that the next check need not look. */
export const finite = (record: Rec): void => {
  lastFinite = record;
};

/** True when a number the record holds is not finite. Check its fields without copying them. */
export function brokenNumber(record: Rec): boolean {
  if (record === lastFinite) return false;

  if ("code" in record || "raw" in record) return false;

  for (const key in record) if (Object.hasOwn(record, key) && brokenValue(record[key])) return true;

  return false;
}

function brokenValue(value: Value | Eed | undefined): boolean {
  if (isNumber(value)) return !Number.isFinite(value);

  if (Array.isArray(value)) {
    for (const item of value) if (brokenValue(item)) return true;

    return false;
  }

  if (isObjectOrArray(value) && !("code" in value) && !("raw" in value))
    return Object.values(value).some(brokenValue);

  return false;
}

/** Lineweight in hundredths of a millimeter for a DWG index, or undefined for ByLayer. */
export function lineweightOf(index: number): number | undefined {
  if (index === 29) return undefined;

  if (index === 30) return -2;

  if (index === 31) return -3;
  const mm = LINEWEIGHTS[index];

  return mm === undefined ? -3 : Math.round(mm * 100);
}

/** An entity's color: its index and its true color, as DXF groups 62 and 420 hold them. */
/** An entity's color index, and its true color where it has one. */
export interface EntityColor {
  index: number;
  trueColor?: number;
}

export function colorOf(color: Enc | undefined): EntityColor {
  const raw = color?.raw ?? 256;

  return {
    index: raw & 0x1ff,
    ...((raw & 0x8000) !== 0 && color?.rgb !== undefined && { trueColor: color.rgb & 0xffffff }),
  };
}

/** The linetype an entity sets for itself, by its flags (spec 20.4.1), or undefined for ByLayer. */
export function linetypeOf(rec: Rec, own: number, names: Names): string | undefined {
  switch (n(rec, "linetypeFlags")) {
    case 1:
      return "ByBlock";
    case 2:
      return "Continuous";
    case 3:
      return names.linetype(target(rec, "linetype", own));
    default:
      return undefined;
  }
}

/** The pen an entity sets for itself, with each part left out at ByLayer. */
export function baseOf(rec: Rec, own: number, names: Names): ReadEntityBase {
  const color = fieldOf.enc(rec, "color");
  const { index, trueColor } = colorOf(color);
  const book = names.colorBook(target(rec, "colorBook", own));
  const alpha = readAlpha(color?.transparency);
  const linetype = linetypeOf(rec, own, names);
  const lineweight = lineweightOf(n(rec, "lineweight", 29));
  const linetypeScale = n(rec, "linetypeScale", 1);
  const mark = names.mark(rec);

  return {
    handle: hex(own),
    layer: names.layer(target(rec, "layer", own)),
    ...(index !== 256 && { color: index }),
    ...(trueColor !== undefined && { trueColor }),
    ...(book !== undefined && {
      trueColor: book.rgb,
      colorBook: { book: book.book, name: book.name },
    }),
    ...(alpha !== undefined && { alpha }),
    ...(linetype !== undefined && !/^bylayer$/i.test(linetype.trim()) && { linetype }),
    ...(lineweight !== undefined && { lineweight }),
    ...(linetypeScale !== 1 && { linetypeScale }),
    ...(mark !== undefined && { mark }),
  };
}

const ALIGNS = ["left", "center", "right", "aligned", "middle", "fit"] as const;
const VALIGNS = ["baseline", "bottom", "middle", "top"] as const;

/** The extrusion of a text, an attribute or an attribute definition (spec 20.4.3). */
const textExtrusion = (rec: Rec): readonly number[] =>
  n(rec, "extrusionIsDefault", 1) === 1 ? [0, 0, 1] : xyz(rec, "extrusion");

/**
 * Where a text, an attribute or an attribute definition is. A DWG stores where the text starts,
 * so `at` is always the point the file stores.
 */
export function placementOf(rec: Rec, own: number, names: Names): Mutable<ReadTextPlacement> {
  const face = facing(textExtrusion(rec));
  const align = ALIGNS[n(rec, "horizontalAlignment")] ?? "left";

  // A text fitted or aligned between its points, or set on its middle, has no vertical one.
  const valign =
    align === "left" || align === "center" || align === "right"
      ? (VALIGNS[n(rec, "verticalAlignment")] ?? "baseline")
      : "baseline";

  const flags = n(rec, "generation");
  const own2 = xy(rec, "insertion");

  // Data flag 0x02 omits a zero alignment point (DXF groups 11 and 21).
  const ownAlign: Point =
    "alignmentX" in rec ? [n(rec, "alignmentX"), n(rec, "alignmentY")] : [0, 0];

  const rotation = inDegrees(n(rec, "rotation"));
  const widthFactor = n(rec, "widthFactor", 1);
  const oblique = inDegrees(n(rec, "oblique"));
  const stored = placed(own2, face);
  const justified = align !== "left" || valign !== "baseline";

  return {
    at: stored,
    startFrom: "file",
    stored,
    ...(justified && { alignAt: placed(ownAlign, face) }),
    height: n(rec, "height"),
    // Seen from below, a text turns the other way and reads backward.
    rotation: face === -1 ? degrees(-rotation) : rotation,
    style: names.textStyle(target(rec, "style", own)),
    ...(align !== "left" && { align }),
    ...(valign !== "baseline" && { valign }),
    ...(widthFactor !== 1 && { widthFactor }),
    ...(oblique !== 0 && { oblique }),
    ...(((flags & 2) !== 0) !== (face === -1) && { backward: true }),
    ...((flags & 4) !== 0 && { upsideDown: true }),
  };
}

/** Whether a text faces up or down, which a text in another plane does not. */
export const textFacing = (rec: Rec): Facing => facing(textExtrusion(rec));

/** An insert as `insertOf` reads it, and how it faces. */
export interface PlacedInsert {
  insert: Omit<ReadInsert, "tags">;
  face: Facing;
}

/** An insert's point, scale and rotation (spec 20.4.9), as `ReadInsert` holds them. */
export function insertOf(rec: Rec, base: ReadEntityBase, names: Names, own: number): PlacedInsert {
  const face = facing(xyz(rec, "extrusion"));
  const flags = n(rec, "scaleFlags");
  const sx = (flags & 1) === 0 ? n(rec, "scaleX", 1) : 1;
  const sy = (flags & 2) === 0 ? n(rec, "scaleY", 1) : flags === 3 ? 1 : sx;
  const rotation = inDegrees(n(rec, "rotation"));
  const block = target(rec, "block", own);
  const columns = Math.max(1, Math.floor(n(rec, "columns", 1)));
  const rows = Math.max(1, Math.floor(n(rec, "rows", 1)));
  const columnSpacing = n(rec, "columnSpacing") * (face === -1 ? -1 : 1);

  return {
    insert: {
      ...((columns > 1 || rows > 1) && {
        array: { columns, rows, columnSpacing, rowSpacing: n(rec, "rowSpacing") },
      }),
      ...base,
      kind: "insert",
      block: names.block(block),
      ...(block !== undefined && { blockHandle: hex(block) }),
      at: placed(xy(rec, "insertion"), face),
      scale: [face === -1 ? -sx : sx, sy],
      rotation: face === -1 ? ((-rotation % 360) + 360) % 360 : rotation,
    },
    face,
  };
}

/**
 * The paragraph of an attribute or a definition of paragraph text, its multiline text in the
 * world's coordinates (spec 20.4.4), and its value. Undefined for one of a single line, and null
 * for one whose paragraph lies off the plane.
 */
export function paragraphOfAttribute(
  rec: Rec,
  own: number,
  names: Names,
): { readonly paragraph: ReadAttributeParagraph; readonly value: string } | undefined | null {
  const p = fieldOf.record(rec, "paragraph");

  if (p === undefined || n(rec, "attributeType", 1) <= 1) return undefined;
  const face = facing(xyz(p, "extrusion"));

  if (face === 0) return null;
  const [dx, dy] = xyz(p, "xAxis");

  return {
    value: heldText(fieldOf.text(p, "text") ?? ""),
    paragraph: {
      at: xy(p, "insertion"),
      height: n(p, "textHeight"),
      width: n(p, "rectWidth"),
      attachment: n(p, "attachment", 1),
      rotation: dx !== 0 || dy !== 0 ? degrees(inDegrees(Math.atan2(dy ?? 0, dx ?? 0))) : 0,
      style: names.textStyle(target(p, "style", own)),
      lineSpacing: n(p, "lineSpacingFactor", 1),
      lineSpacingStyle: n(p, "lineSpacingStyle", 1) === 2 ? "exactly" : "at-least",
      ...(face === -1 && { mirrored: true }),
    },
  };
}

/** An attribute of an insert from its record. */
export function attributeOf(
  rec: Rec,
  own: number,
  names: Names,
): ReadAttribute | { malformed: string } | { other: string } {
  if (brokenNumber(rec)) return { malformed: "ATTRIB with a number that is not finite" };

  if (textFacing(rec) === 0) return { other: "ATTRIB in 3D" };
  const paragraph = paragraphOfAttribute(rec, own, names);

  if (paragraph === null) return { other: "ATTRIB of paragraph text in 3D" };

  const attribute: ReadAttribute = {
    ...baseOf(rec, own, names),
    ...placementOf(rec, own, names),
    tag: heldText(fieldOf.text(rec, "tag") ?? ""),
    value: paragraph ? paragraph.value : heldText(fieldOf.text(rec, "text") ?? ""),
    // Its own flag, or the entity's, as a dynamic block's state hides it.
    ...(((n(rec, "flags") & 1) !== 0 || n(rec, "invisible") === 1) && { invisible: true }),
    ...(paragraph && { paragraph: paragraph.paragraph }),
  };

  return pastDoubles(attribute)
    ? { malformed: "ATTRIB with a number past the doubles" }
    : attribute;
}

/** The type `dimension` takes for a jogged radius dimension, an object of a class. */
const JOGGED = -1;

/**
 * What a decoded entity of a kind with nothing after it reads as, or undefined for a kind it does
 * not read here. `kind` is its DXF name and `type` its type number.
 */
export function readingOf(
  rec: Rec,
  kind: string,
  type: number,
  own: number,
  names: Names,
  version: number = R2018,
): Reading | undefined {
  const reading = readingOfKind(rec, kind, type, own, names, version);

  // A finite angle in radians can be past the doubles in degrees.
  if (reading && "entity" in reading && pastDoubles(reading.entity))
    return { malformed: `${kind} with a number past the doubles` };

  return reading;
}

/** True when a reading holds a number that is not finite, which no answer holds. */
export const pastDoubles = (
  read: ReadEntity | ReadAttribute | ReadAttributeDefinition | ReadViewport,
): boolean => Object.values(read).some(brokenValue);

/**
 * A multiline's generated elements, as `readDXF` reads them. Each vertex's element parameters
 * place the element's point there: first how far along the miter, then how far along the segment.
 * A further parameter breaks the element, which the read model does not hold.
 */
function mline(rec: Rec, base: () => ReadEntityBase): Reading {
  const face = facing(xyz(rec, "extrusion"));

  if (face === 0) return { other: "MLINE in 3D" };

  const elements: Point[][] = Array.from(
    { length: Math.min(n(rec, "linesInStyle"), 64) },
    () => [],
  );

  let broken = false;

  for (const [at, vertex] of (fieldOf.records(rec, "vertices") ?? []).entries()) {
    const point = xy(vertex, "point");
    const along = xy(vertex, "direction");
    const miter = xy(vertex, "miter");

    for (const [index, element] of (fieldOf.records(vertex, "elements") ?? []).entries()) {
      if (n(element, "parameterCount") > 2) return { other: "MLINE with breaks" };
      const parameters = fieldOf.numbers(element, "parameters") ?? [];

      if (parameters.length === 0 || index >= elements.length) continue;
      const [offset, start = 0] = parameters;

      if (start !== 0 && at > 0) broken = true;
      elements[index]!.push([
        point[0] + miter[0] * offset! + along[0] * start,
        point[1] + miter[1] * offset! + along[1] * start,
      ]);
    }
  }

  if (broken) return { other: "MLINE with breaks" };

  return {
    entity: {
      ...base(),
      kind: "mline",
      elements: elements.filter((element) => element.length > 1),
      closed: (n(rec, "openClosed") & 2) !== 0,
    },
  };
}

function readingOfKind(
  rec: Rec,
  kind: string,
  type: number,
  own: number,
  names: Names,
  version: number,
): Reading | undefined {
  if (brokenNumber(rec)) return { malformed: `${kind} with a number that is not finite` };
  const base = (): ReadEntityBase => baseOf(rec, own, names);

  switch (kind) {
    case "LINE":
      return {
        entity: {
          ...base(),
          kind: "line",
          from: [n(rec, "startX"), n(rec, "startY")],
          to: [n(rec, "endX"), n(rec, "endY")],
        },
      };
    case "CIRCLE": {
      const face = facing(xyz(rec, "extrusion"));

      if (face === 0) return { other: "CIRCLE in 3D" };

      return {
        entity: {
          ...base(),
          kind: "circle",
          center: placed(xy(rec, "center"), face),
          radius: n(rec, "radius"),
        },
      };
    }

    case "ARC": {
      const face = facing(xyz(rec, "extrusion"));

      if (face === 0) return { other: "ARC in 3D" };
      const [start, end] = [inDegrees(n(rec, "startAngle")), inDegrees(n(rec, "endAngle"))];

      // Seen from below, an arc runs the other way: its end is the world's start.
      return {
        entity: {
          ...base(),
          kind: "arc",
          center: placed(xy(rec, "center"), face),
          radius: n(rec, "radius"),
          start: turned(face === -1 ? end : start, face),
          end: turned(face === -1 ? start : end, face),
        },
      };
    }

    case "POINT": {
      // `xAngle` is the angle the figure is turned clockwise by in its own coordinates, as DXF's
      // group 50, which turn the other way seen from below.
      const turn = inDegrees(n(rec, "xAngle"));
      const rotation = degrees(facing(xyz(rec, "extrusion")) === -1 ? turn : -turn);

      return {
        entity: {
          ...base(),
          kind: "point",
          at: xy(rec, "at"),
          ...(rotation !== 0 && { rotation }),
        },
      };
    }

    case "ELLIPSE":
      return ellipse(rec, base);
    case "SPLINE":
      return spline(rec, base);
    case "LWPOLYLINE":
      return lwpolyline(rec, base);
    case "TEXT": {
      if (textFacing(rec) === 0) return { other: "TEXT in 3D" };

      return {
        entity: {
          ...base(),
          kind: "text",
          ...placementOf(rec, own, names),
          value: heldText(fieldOf.text(rec, "text") ?? ""),
        },
      };
    }

    case "MLINE":
      return mline(rec, base);
    case "MTEXT": {
      const face = facing(xyz(rec, "extrusion"));

      if (face !== 1) return { other: face === -1 ? "MTEXT seen from below" : "MTEXT in 3D" };
      const text = fieldOf.text(rec, "text") ?? "";

      if (text.length > MTEXT_CHARACTERS)
        return { malformed: `MTEXT of more than ${MTEXT_CHARACTERS} characters` };
      const [dx, dy] = xyz(rec, "xAxis");

      return {
        entity: {
          ...base(),
          kind: "mtext",
          at: xy(rec, "insertion"),
          height: n(rec, "textHeight"),
          width: n(rec, "rectWidth"),
          attachment: n(rec, "attachment", 1),
          rotation: dx !== 0 || dy !== 0 ? degrees(inDegrees(Math.atan2(dy ?? 0, dx ?? 0))) : 0,
          style: names.textStyle(target(rec, "style", own)),
          value: heldText(text),
          lineSpacing: n(rec, "lineSpacingFactor", 1),
          lineSpacingStyle: n(rec, "lineSpacingStyle", 1) === 2 ? "exactly" : "at-least",
          ...columnsOf(rec),
          ...maskOf(rec),
        },
      };
    }

    case "SOLID":
    case "TRACE": {
      const face = facing(xyz(rec, "extrusion"));

      if (face === 0) return { other: `${kind} in 3D` };
      const corner = (field: string): Point => placed(xy(rec, field), face);

      return {
        entity: {
          ...base(),
          kind: "solid",
          points: ["corner1", "corner2", "corner4", "corner3"].map(corner),
          ...(kind === "TRACE" && { trace: true }),
        },
      };
    }

    // Its upper-left and lower-right corners, the first and third its data holds.
    case "OLE2FRAME": {
      const corners = fieldOf.points(rec, "corners");

      if (corners?.length !== 4) return { other: "OLE2FRAME with no corners" };
      const at = (p: readonly number[]): Point => [p[0]!, p[1]!];

      return {
        entity: { ...base(), kind: "ole-frame", corners: [at(corners[0]!), at(corners[2]!)] },
      };
    }

    case "DIMENSION":
      return overridden(dimension(rec, type, own, names, base), rec, names);
    case "LARGE_RADIAL_DIMENSION":
      return overridden(dimension(rec, JOGGED, own, names, base), rec, names);
    case "ARC_DIMENSION":
      return overridden(arcLengthDimension(rec, own, names, base), rec, names);
    case "MULTILEADER":
      return multileader(rec, own, names, base, version);
    case "LEADER":
      return overridden(leader(rec, own, names, base), rec, names);
    case "IMAGE":
      return image(rec, own, names, base);
    case "PDFUNDERLAY":
    case "PDFREFERENCE":
      return underlay(rec, own, names, base);
    case "HATCH":
      return hatch(rec, base, own);
    case "WIPEOUT":
      return wipeout(rec, base);
    case "ACAD_TABLE":
      return table(rec, own, names, base);
    case "3DSOLID":
    case "REGION":
    case "BODY":
      return modeler(rec, kind, base, version);
    default:
      return undefined;
  }
}

/**
 * A solid, a region or a body by the edges of its modeler data (spec 20.4.41): blocks of the text
 * form in a cipher, or the binary form, in a file before 2013. A file from 2013 on keeps the data
 * in its data storage, which is not read.
 */
/** The kind a solid or a region reads as, and a body for any other. */
function modelerKind(kind: string): ReadModelerGeometry["kind"] {
  switch (kind) {
    case "3DSOLID":
      return "3dsolid";
    case "REGION":
      return "region";
    default:
      return "body";
  }
}

function modeler(rec: Rec, kind: string, base: () => ReadEntityBase, version: number): Reading {
  const read = modelerKind(kind);
  let edges: ReturnType<typeof satEdges> | undefined;

  if (n(rec, "noData") === 0 && n(rec, "modelerVersion") === 1) {
    const blocks = fieldOf.records(rec, "satBlocks") ?? [];
    let text = "";

    for (const block of blocks) {
      const bytes = fieldOf.numbers(block, "bytes")!;

      for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]!);
    }

    edges = satEdges(decipherSat(text));
  } else if (n(rec, "noData") === 0 && n(rec, "modelerVersion") === 2) {
    edges = sabEdges(Uint8Array.from(fieldOf.numbers(rec, "sab")!));
  }

  // Before 2013 a record with no data holds no body, as a solid whose body is missing.
  if (edges === undefined && n(rec, "noData") === 1 && version < R2013)
    return { entity: { ...base(), kind: read, edges: [] } };

  if (edges === undefined || edges.unread < 0)
    return { entity: { ...base(), kind: read, edges: [], dataUnread: true } };

  return {
    entity: {
      ...base(),
      kind: read,
      edges: edges.edges,
      ...(edges.unread > 0 && { edgesUnread: edges.unread }),
    },
  };
}

/**
 * An MTEXT's mask (spec 20.4.46): bit 0 of its background flags, DXF group 90, puts one behind it,
 * and bit 1 fills it with the drawing's background, where its color, DXF groups 63 and 421, is not
 * read.
 */
function maskOf(rec: Rec): { mask: ReadMask } | Record<string, never> {
  const flags = n(rec, "backgroundFlags");

  if ((flags & 1) === 0) return {};
  const offsetFactor = n(rec, "backgroundScale", 1.5);

  if ((flags & 2) !== 0) return { mask: { offsetFactor } };
  const raw = fieldOf.cmc(rec, "backgroundColor")?.rgb ?? 0xc0000000;

  return {
    mask: {
      ...(raw >>> 24 === 0xc2 ? { trueColor: raw & 0xffffff } : { color: maskColor(raw) }),
      offsetFactor,
    },
  };
}

const HATCH_STYLES = ["normal", "outer", "ignore"] as const;

/**
 * A hatch (spec 20.4.75): its pattern, its style and its loops, each a polyline's points and
 * bulges or its edges read as one, in the world's coordinates. A hatch in another plane is counted.
 */
function hatch(rec: Rec, base: () => ReadEntityBase, own: number): Reading {
  const face = facing(xyz(rec, "extrusion"));

  if (face === 0) return { other: "HATCH in 3D" };
  const loops: ReadHatchLoop[] = [];
  const elevation = face * n(rec, "elevation");

  for (const path of fieldOf.records(rec, "paths") ?? []) {
    const loop = (n(path, "flags") & 2) !== 0 ? pathLoop(path) : edgeLoop(path, face, elevation);

    if ("malformed" in loop) return loop;
    const points = loop.points.map((p) => placed(p, face));
    const bulges = loop.bulges.map((b) => (face === -1 ? -b : b) + 0);

    // The entities an associative hatch's loop is made from.
    const boundaries =
      n(rec, "associative") === 1 ? targets(path, "boundaries", own).map((h) => hex(h)) : [];

    loops.push({
      points,
      ...(bulges.some((b) => b !== 0) && { bulges }),
      flags: n(path, "flags"),
      ...(boundaries.length > 0 && { boundaries }),
      ...(loop.edges !== undefined && { edges: loop.edges }),
    });
  }

  const solid = n(rec, "solid") === 1;
  // A pattern's lines as the file holds them, their angles in radians where the DXF has degrees.
  const degrees = (radians: number) => (radians * 180) / Math.PI;

  const lines = solid
    ? []
    : (fieldOf.records(rec, "patternLines") ?? []).map((line) => {
        const angle = degrees(n(line, "angle"));
        const dashes = (fieldOf.numbers(line, "dashes") ?? []).map((d) => d + 0);

        return {
          angle: face === -1 ? 180 - angle : angle,
          base: placed(xy(line, "through"), face),
          offset: placed(xy(line, "offset"), face),
          ...(dashes.length > 0 && { dashes }),
        };
      });

  return {
    entity: {
      ...base(),
      kind: "hatch",
      pattern: String(rec.name ?? ""),
      solid,
      style: HATCH_STYLES[n(rec, "style")] ?? "normal",
      ...(n(rec, "associative") === 1 && { associative: true as const }),
      loops,
      ...(!solid && {
        patternType: n(rec, "patternType"),
        patternAngle: degrees(n(rec, "patternAngle")),
        patternScale: n(rec, "patternScale"),
        ...(n(rec, "patternDouble") === 1 && { crossed: true as const }),
        patternLines: lines,
      }),
      ...(n(rec, "gradient") !== 0 && { gradient: hatchGradient(rec, face) }),
    },
  };
}

/**
 * A hatch's gradient as `readDXF` reads it: each color's true color, 0xC2 and the color, as group
 * 421, the first two of them, and the tint where it has one color.
 */
function hatchGradient(rec: Rec, face: number): ReadGradient {
  const angle = gradientDegrees(n(rec, "gradientAngle"));
  const colors: number[] = [];

  for (const held of fieldOf.records(rec, "gradientColors") ?? []) {
    const rgb = fieldOf.cmc(held, "color")?.rgb ?? 0;

    if (rgb >>> 24 === 0xc2 && colors.length < 2) colors.push(rgb & 0xffffff);
  }

  return {
    name: String(rec.gradientName ?? ""),
    angle: face === -1 ? 180 - angle : angle,
    centered: n(rec, "gradientShift") === 0,
    colors,
    ...(n(rec, "gradientSingleColor") === 1 && { tint: Math.fround(n(rec, "gradientTint")) }),
  };
}

/** A hatch loop: its points, bulges and, for an edge loop, its stated edges. */
interface PathLoop {
  points: Point[];
  bulges: number[];
  edges?: ReadEdge[];
}

/** A polyline path's points and the bulge of each side, in the hatch's own coordinates. */
function pathLoop(path: Rec): PathLoop {
  const held = fieldOf.records(path, "points") ?? [];

  return {
    points: held.map((p) => xy(p, "point")),
    bulges: held.map((p) => n(p, "bulge")),
  };
}

/** The pieces of a turn an ellipse's edge is drawn as, and of a span of a spline's edge. */
const HATCH_ELLIPSE_STEPS = 64;
const HATCH_SPLINE_STEPS = 16;

/** The sweep of an arc edge, from 0 to a turn, and its first angle and direction. */
function edgeSweep(edge: Rec) {
  const ccw = n(edge, "counterclockwise") === 1;
  const [start, end] = [n(edge, "startAngle"), n(edge, "endAngle")];
  const turn = 2 * Math.PI;
  let sweep = (((end - start) % turn) + turn) % turn;

  if (sweep === 0 && end !== start) sweep = turn;

  return { sweep, from: ccw ? start : -start, sign: ccw ? 1 : -1 };
}

/**
 * Approximate an elliptical edge with straight sides. Leave the last endpoint to the next edge's
 * start or the loop's first point.
 */
function ellipseEdge(edge: Rec): Point[] {
  const { sweep, from, sign } = edgeSweep(edge);
  const steps = Math.max(1, Math.ceil((HATCH_ELLIPSE_STEPS * sweep) / (2 * Math.PI)));
  const points: Point[] = [];

  for (let k = 0; k < steps; k++)
    points.push(
      ellipsePoint(
        xy(edge, "center"),
        xy(edge, "majorEnd"),
        n(edge, "ratio"),
        from + (sign * sweep * k) / steps,
      ),
    );

  return points;
}

/**
 * A spline edge as the ends of straight sides, all but the edge's own end, `HATCH_SPLINE_STEPS`
 * to each span of its knots. Undefined for a B-spline the core cannot draw.
 */
function splineEdge(
  degree: number,
  knots: readonly number[],
  controls: readonly Point[],
  weights: readonly number[] | undefined,
): Point[] | undefined {
  if (
    !Number.isInteger(degree) ||
    degree < 1 ||
    degree > SPLINE_DEGREE_MOST ||
    controls.length <= degree ||
    knots.length !== controls.length + degree + 1 ||
    (weights !== undefined && weights.length !== controls.length)
  )
    return undefined;

  const spans: number[] = [];

  for (let i = degree; i <= controls.length; i++) {
    const u = knots[i]!;

    if (!Number.isFinite(u)) return undefined;

    if (spans.length === 0 || u > spans[spans.length - 1]!) spans.push(u);
  }

  if (spans.length < 2) return undefined;
  const points: Point[] = [];

  for (let span = 0; span + 1 < spans.length; span++) {
    const [u0, u1] = [spans[span]!, spans[span + 1]!];

    for (let step = 0; step < HATCH_SPLINE_STEPS; step++) {
      const u = u0 + ((u1 - u0) * step) / HATCH_SPLINE_STEPS;
      points.push(splinePoint(degree, knots, controls, weights, u));
    }
  }

  return points;
}

/**
 * Build a loop from edge starts and bulges. Lines have zero bulge. A counterclockwise arc uses its
 * start and end angles, a clockwise one their negatives. Split a whole circle into halves and
 * approximate ellipses and splines with straight sides.
 */
function edgeLoop(path: Rec, face: 1 | -1, elevation: number): PathLoop | { malformed: string } {
  const points: Point[] = [];
  const bulges: number[] = [];
  const edges: ReadEdge[] = [];
  const world = (p: Point): Point3 => [...placed(p, face), elevation];

  const straight = (edgePoints: readonly Point[]) => {
    for (const point of edgePoints) {
      points.push([...point]);
      bulges.push(0);
    }
  };

  for (const edge of fieldOf.records(path, "edges") ?? []) {
    const type = n(edge, "type");

    if (type === 1) {
      const start = xy(edge, "start");
      edges.push({ kind: "line", from: world(start), to: world(xy(edge, "end")) });
      points.push(start);
      bulges.push(0);
      continue;
    }

    if (type === 2 || type === 3) {
      const ratio = type === 2 ? 1 : n(edge, "ratio");
      const major: Point = type === 2 ? [n(edge, "radius"), 0] : xy(edge, "majorEnd");
      const [start, end] = [n(edge, "startAngle"), n(edge, "endAngle")];
      const sign = n(edge, "counterclockwise") === 1 ? 1 : -1;

      const parameter = (a: number) => {
        if (type === 2) return (a * 180) / Math.PI;
        const turn = 2 * Math.PI;
        const r = a % turn;
        const t = Math.atan2(Math.sin(r), ratio * Math.cos(r));

        return ((t + turn * Math.round((a - t) / turn)) * 180) / Math.PI;
      };

      const startParameter = parameter(start);

      const whole =
        Math.abs(Math.abs(end - start) - 2 * Math.PI) <= 1e-9 || (type === 2 && start === end);

      edges.push({
        kind: "ellipse",
        center: world(xy(edge, "center")),
        majorAxis: [...placed(major, face), 0],
        normal: [0, 0, sign * face],
        ratio,
        startParameter,
        endParameter: whole ? startParameter + 360 : parameter(end),
      });
    }

    if (type === 3) {
      straight(ellipseEdge(edge));
      continue;
    }

    if (type === 4) {
      const degree = n(edge, "degree");
      const knots = fieldOf.numbers(edge, "knots") ?? [];
      const held = fieldOf.records(edge, "controls") ?? [];
      const controls = held.map((c) => xy(c, "point"));
      const weights = n(edge, "rational") === 1 ? held.map((c) => n(c, "weight", 1)) : undefined;
      const curve = splineEdge(degree, knots, controls, weights);

      if (curve === undefined)
        return {
          malformed:
            "HATCH with a spline edge whose knots do not match its degree and control points",
        };
      edges.push({
        kind: "spline",
        degree,
        knots,
        controlPoints: controls.map(world),
        ...(weights !== undefined && { weights }),
      });
      straight(curve);
      continue;
    }

    if (type !== 2) return { malformed: "HATCH with an edge of no known kind" };
    const [cx, cy] = xy(edge, "center");
    const radius = n(edge, "radius");
    const { sweep, from, sign } = edgeSweep(edge);

    const at = (angle: number): Point => [
      cx + radius * Math.cos(angle),
      cy + radius * Math.sin(angle),
    ];

    if (sweep >= 2 * Math.PI) {
      points.push(at(from), at(from + sign * Math.PI));
      bulges.push(sign, sign);
    } else {
      points.push(at(from));
      bulges.push(sign * Math.tan(sweep / 4));
    }
  }

  return { points, bulges, edges };
}

/**
 * A wipeout clips a one-pixel image to a polygon. Transform the clip into world coordinates. DWG
 * omits the closing point, so keep any repeated vertex. Expand two opposite corners into a
 * rectangle. Count an out-of-plane wipeout as unread.
 */
function wipeout(rec: Rec, base: () => ReadEntityBase): Reading {
  const [at, u, v, pixels] = [xy(rec, "at"), xy(rec, "u"), xy(rec, "v"), xy(rec, "pixels")];

  const tilted = (field: string, [x, y]: Point): boolean => {
    const [, , z = 0] = fieldOf.numbers(rec, field) ?? [];

    return Math.abs(z) > 1e-9 * Math.hypot(x, y, z);
  };

  if (tilted("u", u) || tilted("v", v)) return { other: "WIPEOUT in 3D" };
  const rectangle = n(rec, "clipType") === 1;
  const held = fieldOf.points(rec, rectangle ? "clipCorners" : "clipPoints") ?? [];
  let points = held.map(([x = 0, y = 0]): Point => [x, y]);
  const [corner, opposite] = points;

  if (rectangle && points.length === 2 && corner && opposite) {
    const [[x0, y0], [x1, y1]] = [corner, opposite];
    points = [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ];
  }

  return {
    entity: {
      ...base(),
      kind: "wipeout",
      points: points.map((p) => fromImagePixels(at, u, v, pixels, p)),
    },
  };
}

/**
 * A lightweight polyline (spec 20.4.85). Its lists of bulges and widths each give the side from
 * a point to the next, and a point past either list gives 0.
 */
function lwpolyline(rec: Rec, base: () => ReadEntityBase): Reading {
  const flag = n(rec, "flag");
  const face = facing((flag & 1) !== 0 ? xyz(rec, "extrusion") : [0, 0, 1]);

  if (face === 0) return { other: "LWPOLYLINE in 3D" };
  const own = fieldOf.records(rec, "points") ?? [];

  const points = own.map((p, i): Point =>
    placed([n(p, i === 0 ? "x" : "dx"), n(p, i === 0 ? "y" : "dy")], face),
  );

  const closed = (flag & 512) !== 0;
  const bulges = fieldOf.numbers(rec, "bulges") ?? [];
  const widths = fieldOf.points(rec, "widths") ?? [];
  const sides = closed ? points.length : Math.max(0, points.length - 1);

  const each = <T>(list: readonly T[], none: T): T[] =>
    Array.from({ length: sides }, (_, i) => list[i] ?? none);

  return {
    entity: {
      ...base(),
      kind: "polyline",
      points,
      closed,
      ...sidesOf(
        points.length,
        closed,
        each(bulges, 0),
        each(widths, [0, 0]).map(([a = 0, b = 0]) => [a, b] as const),
        n(rec, "constantWidth"),
        face,
      ),
      // Continue the linetype pattern across vertices.
      ...((flag & 256) !== 0 && { linetypeGeneration: true as const }),
    },
  };
}

/**
 * Why a 2D polyline's record, before its vertices, is not read as one: a 3D polyline, a mesh or one
 * in another plane, or a number that is not finite. Undefined for one that is read.
 */
export function polylineKind(rec: Rec): { other: string } | { malformed: string } | undefined {
  // 8 is a 3D polyline, 16 a mesh and 64 a face mesh.
  if ((n(rec, "flags") & (8 | 16 | 64)) !== 0 || facing(xyz(rec, "extrusion")) === 0)
    return { other: "POLYLINE in 3D" };

  if (brokenNumber(rec)) return { malformed: "POLYLINE with a number that is not finite" };

  return undefined;
}

/**
 * A 2D polyline (spec 20.4.16) from its vertices (spec 20.4.11), each of which gives the side from
 * it to the next its bulge and widths, as `readDXF` reads its DXF. A spline's frame point is not
 * one of its points. One of another kind, such as a 3D polyline or a mesh, is counted.
 */
export function polylineOf(rec: Rec, vertices: readonly Rec[], base: ReadEntityBase): Reading {
  const kind = polylineKind(rec);

  if (kind !== undefined) return kind;

  if (vertices.some((v) => brokenNumber(v)))
    return { malformed: "POLYLINE with a number that is not finite" };
  const flags = n(rec, "flags");
  const face = facing(xyz(rec, "extrusion"));

  if (face === 0) return { other: "POLYLINE in 3D" };
  const points: Point[] = [];
  const bulges: number[] = [];
  const widths: [number, number][] = [];

  for (const v of vertices) {
    if ((n(v, "flags") & 16) !== 0) continue;
    const start = n(v, "startWidth");
    points.push(placed(xy(v, "point"), face));
    bulges.push(n(v, "bulge"));
    widths.push(start < 0 ? [-start, -start] : [start, n(v, "endWidth")]);
  }

  const closed = (flags & 1) !== 0;

  return {
    entity: {
      ...base,
      kind: "polyline",
      points,
      closed,
      ...sidesOf(points.length, closed, bulges, widths, 0, face),
      // As the DXF's group 70 holds it: the DXF Reference's 128, linetype generation.
      ...((flags & 128) !== 0 && { linetypeGeneration: true as const }),
      heavy: true,
    },
  };
}

/**
 * A level 3D polyline (spec 20.4.17) as the plan polyline its footprint already is. One whose
 * vertices move in Z is counted, as a genuinely vertical spline is.
 */
export function polyline3DOf(rec: Rec, vertices: readonly Rec[], base: ReadEntityBase): Reading {
  if (brokenNumber(rec) || vertices.some((v) => brokenNumber(v)))
    return { malformed: "POLYLINE with a number that is not finite" };

  const points: Point[] = [];
  let low = Infinity;
  let high = -Infinity;

  for (const v of vertices) {
    if ((n(v, "flags") & 16) !== 0) continue;
    const point = xyz(v, "point");
    points.push([point[0] ?? 0, point[1] ?? 0]);
    low = Math.min(low, point[2] ?? 0);
    high = Math.max(high, point[2] ?? 0);
  }

  if (high - low > 1e-9) return { other: "POLYLINE in 3D" };
  const flags = n(rec, "flags");
  const closed = (flags & 1) !== 0;

  return {
    entity: {
      ...base,
      kind: "polyline",
      points,
      closed,
      ...sidesOf(points.length, closed, [], [], 0, 1),
      // As the DXF's group 70 holds it: the DXF Reference's 128, linetype generation.
      ...((flags & 128) !== 0 && { linetypeGeneration: true as const }),
      heavy: true,
    },
  };
}

function dimension(
  rec: Rec,
  type: number,
  own: number,
  names: Names,
  base: () => ReadEntityBase,
): Reading {
  const face = facing(xyz(rec, "extrusion"));

  if (face !== 1) return { other: face === -1 ? "DIMENSION seen from below" : "DIMENSION in 3D" };

  if (type === 0x14) return ordinateDimension(rec, own, names, base);

  if (type === 0x19 || type === 0x1a || type === JOGGED) {
    return radialDimension(rec, type, own, names, base);
  }

  if (type === 0x17 || type === 0x18) return angularDimension(rec, type, own, names, base);

  if (type !== 0x15 && type !== 0x16) return { other: "DIMENSION of another kind" };
  const angle = type === 0x15 ? inDegrees(n(rec, "rotation")) : 0;
  const text = fieldOf.text(rec, "text");
  const block = target(rec, "block", own);
  const parts = text === undefined ? {} : dimensionTextParts(heldText(text));

  const entity: ReadDimension = {
    ...base(),
    kind: "dimension",
    type: type === 0x15 ? "linear" : "aligned",
    from: xy(rec, "firstPoint"),
    to: xy(rec, "secondPoint"),
    line: xy(rec, "definitionPoint"),
    ...(angle !== 0 && { angle }),
    textAt: xy(rec, "textMidpoint"),
    ...((n(rec, "flags") & 1) === 0 && { placed: true }),
    measurement: n(rec, "measurement"),
    ...parts,
    style: names.dimensionStyle(target(rec, "style", own)),
    ...(block !== undefined &&
      names.block(block) !== "" && { block: names.block(block), blockHandle: hex(block) }),
  };

  return { entity };
}

/** The color index of a mask's color from the 32 bits a file holds: ByBlock 0, an index, else 256. */
export function maskColor(raw: number): number {
  const method = raw >>> 24;

  switch (method) {
    case 0xc1:
      return 0;
    case 0xc3:
      return raw & 0xff;
    default:
      return 256;
  }
}

/** The type of a radial dimension by its type number: 0x19 a radius, 0x1a a diameter. */
function radialType(type: number): ReadRadialDimension["type"] {
  switch (type) {
    case 0x19:
      return "radius";
    case 0x1a:
      return "diameter";
    default:
      return "jogged-radius";
  }
}

/**
 * A radius (0x19), a diameter (0x1a) or a jogged radius dimension, as `readDXF` reads one. A
 * diameter holds the far end of its line, and its center is halfway to its circle's point.
 */
function radialDimension(
  rec: Rec,
  type: number,
  own: number,
  names: Names,
  base: () => ReadEntityBase,
): Reading {
  const text = fieldOf.text(rec, "text");
  const block = target(rec, "block", own);
  const parts = text === undefined ? {} : dimensionTextParts(heldText(text));
  const point = xy(rec, "chordPoint");
  const definition = xy(rec, "definitionPoint");

  const center: Point =
    type === 0x1a ? [(definition[0] + point[0]) / 2, (definition[1] + point[1]) / 2] : definition;

  const entity: ReadRadialDimension = {
    ...base(),
    kind: "radial-dimension",
    type: radialType(type),
    center,
    point,
    ...(type === JOGGED && { start: xy(rec, "start"), jog: xy(rec, "jog") }),
    textAt: xy(rec, "textMidpoint"),
    // Bit 0 of the flags off: the text stands where it was placed.
    ...((n(rec, "flags") & 1) === 0 && { placed: true }),
    measurement: n(rec, "measurement"),
    ...parts,
    style: names.dimensionStyle(target(rec, "style", own)),
    ...(block !== undefined &&
      names.block(block) !== "" && { block: names.block(block), blockHandle: hex(block) }),
  };

  return { entity };
}

/**
 * An arc length dimension, an object of its class, as `readDXF` reads one (spec 20.4.19).
 */
function arcLengthDimension(
  rec: Rec,
  own: number,
  names: Names,
  base: () => ReadEntityBase,
): Reading {
  const face = facing(xyz(rec, "extrusion"));

  if (face !== 1)
    return { other: face === -1 ? "ARC_DIMENSION seen from below" : "ARC_DIMENSION in 3D" };
  const text = fieldOf.text(rec, "text");
  const block = target(rec, "block", own);
  const parts = text === undefined ? {} : dimensionTextParts(heldText(text));
  const center = xy(rec, "center");
  const end = xy(rec, "firstPoint");

  const degrees = (field: string): number => {
    const value = n(rec, field) * (180 / Math.PI);

    return Number.isFinite(value) ? value : 0;
  };

  const entity: ReadArcLengthDimension = {
    ...base(),
    kind: "arc-length-dimension",
    center,
    radius: Math.hypot(end[0] - center[0], end[1] - center[1]),
    startAngle: degrees("startAngle"),
    endAngle: degrees("endAngle"),
    at: xy(rec, "definitionPoint"),
    textAt: xy(rec, "textMidpoint"),
    // Bit 0 of the flags off: the text stands where it was placed.
    ...((n(rec, "flags") & 1) === 0 && { placed: true }),
    ...(n(rec, "partial") !== 0 && { partial: true }),
    measurement: n(rec, "measurement"),
    ...parts,
    style: names.dimensionStyle(target(rec, "style", own)),
    ...(block !== undefined &&
      names.block(block) !== "" && { block: names.block(block), blockHandle: hex(block) }),
  };

  return { entity };
}

/**
 * An ordinate dimension (0x14), as `readDXF` reads one: giving X where its second flags hold 1.
 * One drawn in a turned coordinate system, whose horizontal direction turns its axes, is left out.
 */
function ordinateDimension(
  rec: Rec,
  own: number,
  names: Names,
  base: () => ReadEntityBase,
): Reading {
  if (n(rec, "horizontalDirection") !== 0) {
    return { other: "DIMENSION ordinate in a turned coordinate system" };
  }

  const text = fieldOf.text(rec, "text");
  const block = target(rec, "block", own);
  const parts = text === undefined ? {} : dimensionTextParts(heldText(text));

  const entity: ReadOrdinateDimension = {
    ...base(),
    kind: "ordinate-dimension",
    axis: (n(rec, "flags2") & 1) !== 0 ? "x" : "y",
    origin: xy(rec, "origin"),
    feature: xy(rec, "feature"),
    leaderEnd: xy(rec, "leaderEnd"),
    textAt: xy(rec, "textMidpoint"),
    // Bit 0 of the flags off: the text stands where it was placed.
    ...((n(rec, "flags") & 1) === 0 && { placed: true }),
    measurement: n(rec, "measurement"),
    ...parts,
    style: names.dimensionStyle(target(rec, "style", own)),
    ...(block !== undefined &&
      names.block(block) !== "" && { block: names.block(block), blockHandle: hex(block) }),
  };

  return { entity };
}

/**
 * An angular dimension by three points (0x17) or by two lines (0x18), as `readDXF` reads one, with
 * its measurement in degrees.
 */
function angularDimension(
  rec: Rec,
  type: number,
  own: number,
  names: Names,
  base: () => ReadEntityBase,
): Reading {
  const text = fieldOf.text(rec, "text");
  const block = target(rec, "block", own);
  const parts = text === undefined ? {} : dimensionTextParts(heldText(text));
  const radians = n(rec, "measurement");
  // An angle of radians too large for degrees is left out, as no angle.
  const degrees = radians === -1 ? -1 : radians * (180 / Math.PI);

  const entity: ReadAngularDimension = {
    ...base(),
    kind: "angular-dimension",
    ...(type === 0x17
      ? {
          type: "three-point",
          vertex: xy(rec, "vertex"),
          from: xy(rec, "firstPoint"),
          to: xy(rec, "secondPoint"),
        }
      : {
          type: "two-line",
          first: [xy(rec, "firstStart"), xy(rec, "firstEnd")],
          second: [xy(rec, "secondStart"), xy(rec, "secondEnd")],
        }),
    at: xy(rec, "arcPoint"),
    textAt: xy(rec, "textMidpoint"),
    // Bit 0 of the flags off: the text stands where it was placed.
    ...((n(rec, "flags") & 1) === 0 && { placed: true }),
    ...(Number.isFinite(degrees) && { measurement: degrees }),
    ...parts,
    style: names.dimensionStyle(target(rec, "style", own)),
    ...(block !== undefined &&
      names.block(block) !== "" && { block: names.block(block), blockHandle: hex(block) }),
  };

  return { entity };
}

/**
 * A multileader, as `readDXF` reads one, from the content that says how it is drawn (spec 20.4.86
 * and 20.4.48): every root with its shafts, a note or a block, and its own properties. A block's
 * labels are keyed by the handle of the definition each fills until the read ends. One whose note
 * or block leaves the plane is left out.
 */
function multileader(
  rec: Rec,
  own: number,
  names: Names,
  base: () => ReadEntityBase,
  version: number,
): Reading {
  const context = fieldOf.record(rec, "context")!;

  const color = (held: Rec, field: string): ReadColor | undefined =>
    cmcColor(fieldOf.cmc(held, field), version);

  const hasText = n(context, "hasText") === 1;
  const hasBlock = !hasText && n(context, "hasBlock") === 1;

  const up = (field: string): boolean => {
    const [x = 0, y = 0, z = 1] = xyz(context, field);

    return Math.abs(x) <= 1e-9 && Math.abs(y) <= 1e-9 && z > 0;
  };

  if ((hasText && !up("normal")) || (hasBlock && !up("blockNormal")))
    return { other: "MULTILEADER in 3D" };
  let attributes: Record<string, string> | undefined;
  let kept = 0;

  for (const label of hasBlock ? (fieldOf.records(rec, "labels") ?? []) : []) {
    attributes ??= map<string>();
    const definition = target(label, "definition", own);

    if (definition === undefined || hex(definition) in attributes) continue;

    if (kept++ >= MAX_TAGS) break;
    attributes[hex(definition)] = heldText(String(label.text ?? ""));
  }

  const block = hasBlock
    ? {
        name: names.block(target(context, "block", own) ?? target(rec, "block", own)),
        at: xy(context, "blockLocation"),
        scale: numberIn(context.blockScale, 0, 1),
        rotation: inDegrees(n(context, "blockRotation")),
        ...(attributes && { attributes }),
        ...color(context, "blockColor"),
      }
    : undefined;

  const textAt = hasText ? xy(context, "location") : (block?.at ?? xy(context, "contentBase"));

  const roots = (fieldOf.records(context, "roots") ?? []).map((root): ReadLeaderRoot => {
    const lines = fieldOf.records(root, "lines") ?? [];
    const z = xyz(root, "direction")[2] ?? 0;

    return {
      at: xy(root, "connection"),
      direction: xy(root, "direction"),
      landing: n(root, "landing"),
      shafts: lines.map((line) =>
        (fieldOf.points(line, "points") ?? []).map(([x = 0, y = 0]): Point => [x, y]),
      ),
      shaftColors: lines.map((line) => lineColor(fieldOf.cmc(line, "color"))),
      ...(n(root, "unknownBit") === 1 && { hasDirection: true }),
      ...(n(root, "attachmentDirection") === 1 && { vertical: true }),
      ...(Number.isFinite(z) && z !== 0 && { directionZ: z }),
    };
  });

  const [first] = roots;
  const style = names.leaderStyle(target(rec, "style", own));
  const background = fieldOf.cmc(context, "backgroundColor");
  const textColor = hasText ? color(context, "textColor") : undefined;
  const shaftColor = color(rec, "leaderColor");
  const statedTextColor = color(rec, "textColor");
  const blockColor = color(rec, "blockColor");
  const shaftLinetype = names.linetypeNamed(target(rec, "leaderLinetype", own));

  const stated: ReadMultileaderStated = {
    shaft: SHAFTS[n(rec, "leaderType", 1)] ?? "straight",
    dogleg: n(rec, "doglegEnabled") === 1,
    ...(shaftColor && { shaftColor }),
    ...(shaftLinetype !== undefined && { shaftLinetype }),
    shaftLineweight: n(rec, "leaderLineweight"),
    ...(statedTextColor && { textColor: statedTextColor }),
    ...(blockColor && { blockColor }),
  };

  return {
    entity: {
      ...base(),
      kind: "multileader",
      ...(style !== undefined && { style }),
      shafts: first?.shafts ?? [],
      at: first?.at ?? textAt,
      direction: first?.direction ?? [1, 0],
      landing: first?.landing ?? 0,
      roots,
      shaft: SHAFTS[n(rec, "leaderType", 1)] ?? "straight",
      text: hasText ? heldText(fieldOf.text(context, "text") ?? "") : "",
      textAt,
      textAttachment: hasText ? n(context, "alignment", 1) : 1,
      width: hasText ? n(context, "boundaryWidth") : 0,
      textDirection: hasText ? xy(context, "direction") : [1, 0],
      lineSpacing: hasText ? n(context, "lineSpacingFactor", 1) : 1,
      lineSpacingStyle: hasText && n(context, "lineSpacingStyle", 1) === 2 ? "exactly" : "at-least",
      ...(textColor && { textColor }),
      overallScale: n(context, "scale", 1),
      landingGap: n(context, "landingGap"),
      ...(hasText &&
        n(context, "boundaryHeight") > 0 && { boxHeight: n(context, "boundaryHeight") }),
      textHeight: n(context, "textHeight"),
      // A note names its text style in the content, and the multileader its own.
      textStyle: names.textStyle(target(hasText ? context : rec, "textStyle", own)),
      arrowSize: n(context, "arrowSize"),
      attachments: {
        left: n(context, "leftAttachment", 1),
        right: n(context, "rightAttachment", 1),
        top: n(context, "topAttachment", 9),
        bottom: n(context, "bottomAttachment", 9),
      },
      ...(n(rec, "attachmentDirection") === 1 && { vertical: true }),
      ...(n(rec, "textFrame") === 1 && { frame: true }),
      // The mask's bit, DXF group 292, and the bit before it, 291, for the drawing's background.
      ...(hasText &&
        n(context, "backgroundMask") === 1 && {
          mask: {
            offsetFactor: n(context, "backgroundScale", 1.5),
            ...(n(context, "backgroundFill") !== 1 && {
              color: maskColor(background?.rgb ?? 0xc0000000),
            }),
          },
        }),
      ...(block && { block }),
      stated,
    },
  };
}

/** How a multileader draws its shafts, by DXF group 170 and its DWG field. */
const SHAFTS = ["none", "straight", "curved"] as const;

/**
 * From R2010 the line holds its own color, with ByBlock for no override. Earlier formats keep
 * overrides in round-trip data.
 */
function lineColor(cmc: Cmc | undefined): ReadColor | null {
  if (cmc === undefined || cmc.rgb >>> 24 === 0xc1) return null;

  return readColor(cmc.rgb) ?? null;
}

/**
 * A color as a CMC holds it, as `readColor` decodes the 32 bits. Before R2004 a CMC holds an index
 * alone, 256 for ByLayer and 0 for ByBlock.
 */
export function cmcColor(cmc: Cmc | undefined, version: number): ReadColor | undefined {
  if (cmc === undefined) return undefined;

  if (version >= R2004) return readColor(cmc.rgb);

  return cmc.index === 256 ? {} : { color: cmc.index };
}

/** A dimension or a leader, which may override its dimension style. */
type Overridden =
  | ReadDimension
  | ReadRadialDimension
  | ReadAngularDimension
  | ReadArcLengthDimension
  | ReadOrdinateDimension
  | ReadLeader;

/** A dimension's or a leader's reading, with what it sets of its dimension style for itself. */
function overridden(reading: Reading, rec: Rec, names: Names): Reading {
  if (!("entity" in reading)) return reading;
  const overrides = names.overrides(rec);

  if (overrides === undefined) return reading;
  // SAFETY: a reading of a dimension's or a leader's record is one of those kinds.
  const entity = { ...reading.entity, overrides: overrides.values } as Overridden;

  return { entity, named: overrides.named };
}

/**
 * An old-style leader (spec 20.4.47) can have one more point in DXF than in DWG. For a straight
 * leader with a note whose last segment leaves the x direction, insert the start of the hook line
 * one arrow size back from the end along x. The hook bit chooses the side.
 */
function leader(rec: Rec, own: number, names: Names, base: () => ReadEntityBase): Reading {
  if (facing(xyz(rec, "extrusion")) === 0) return { other: "LEADER in 3D" };

  const points = (fieldOf.points(rec, "points") ?? []).map(([x = 0, y = 0]): Point => [x, y]);

  const annotationType = n(rec, "annotationType", 3);
  const annotated = annotationType !== 3;
  const curved = n(rec, "pathType") === 1;
  const style = target(rec, "dimensionStyle", own);
  const [end, before] = [points.at(-1), points.at(-2)];
  const horizontal = xy(rec, "xDirection");
  let hook = false;

  if (annotated && !curved && end && before) {
    const [dx, dy] = horizontal;
    const length = Math.hypot(dx, dy);
    const [ux, uy] = length > 0 ? [dx / length, dy / length] : [1, 0];
    const [sx, sy] = [end[0] - before[0], end[1] - before[1]];

    if (Math.abs(sx * uy - sy * ux) > 1e-9 * Math.hypot(sx, sy)) {
      const along = names.hookLength(style) * (n(rec, "hookline") === 1 ? 1 : -1);
      points.splice(-1, 0, [end[0] + along * ux, end[1] + along * uy]);
      hook = true;
    }
  }

  const note = annotated ? target(rec, "annotation", own) : undefined;

  return {
    entity: {
      ...base(),
      kind: "leader",
      style: names.dimensionStyle(style),
      points,
      shaft: curved ? "curved" : "straight",
      arrowhead: n(rec, "arrowhead") === 1,
      ...(note !== undefined && { note: hex(note) }),
      annotationType,
      ...(hook && { hook }),
      // The leading CAD app's DXF keeps the hook's side only where a hook or a curve is drawn.
      ...((hook || curved) && { hookWithHorizontal: n(rec, "hookline") === 1 }),
      horizontal,
    },
  };
}

/**
 * A PDF underlay stores its page, path, origin, scales and rotation. Convert the clip from inches
 * relative to the page's lower-left corner to world coordinates. As in `readDXF`, count a
 * placement outside the drawing plane as unread.
 */
function underlay(rec: Rec, own: number, names: Names, base: () => ReadEntityBase): Reading {
  const [nx, ny, nz] = xyz(rec, "extrusion");

  if (Math.abs(nx!) > 1e-9 || Math.abs(ny!) > 1e-9 || !(nz! > 0))
    return { other: "PDFUNDERLAY in 3D" };
  const flags = n(rec, "flags", 2);
  const held = fieldOf.points(rec, "clip") ?? [];
  const points = held.map(([x = 0, y = 0]): Point => [x, y]);
  const definition = target(rec, "definition", own);
  const page = names.underlayPage(definition);
  const at = xy(rec, "at");
  const scale: [number, number] = [n(rec, "scaleX", 1), n(rec, "scaleY", 1)];
  const degrees = (n(rec, "rotation") * 180) / Math.PI;
  const rotation = ((degrees % 360) + 360) % 360;
  const contrast = n(rec, "contrast", 100);
  const fade = n(rec, "fade");
  let clip: Point[] | undefined;

  if (points.length >= 2) {
    const turn = (rotation * Math.PI) / 180;
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    clip = points.map(([x, y]): Point => {
      const [sx, sy] = [x * scale[0], y * scale[1]];

      return [at[0] + sx * cos - sy * sin, at[1] + sx * sin + sy * cos];
    });

    if (!clip.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))) {
      return { malformed: "PDFUNDERLAY whose clip is past the doubles" };
    }
  }

  return {
    entity: {
      ...base(),
      kind: "underlay",
      path: page?.path ?? "",
      page: page?.page ?? "",
      ...(definition !== undefined && { definition: hex(definition) }),
      at,
      scale,
      rotation,
      ...(clip !== undefined && { clip }),
      ...(clip !== undefined && (flags & 1) === 0 && { unclipped: true }),
      ...((flags & 16) !== 0 && clip !== undefined && { invertClip: true }),
      ...((flags & 4) !== 0 && { monochrome: true }),
      ...((flags & 2) === 0 && { hidden: true }),
      ...(fade !== 0 && { fade }),
      ...(contrast !== 100 && { contrast }),
    },
  };
}

/**
 * An image (spec 20.4.80) as the file places it: its corner, the vectors of one pixel and the
 * pixels it states, and its clip, which the file holds in pixels, in the world's coordinates when
 * the file turns it on: a rectangle's two corners, or a polygon without its first point again.
 * One whose vectors leave the plane is counted.
 */
function image(rec: Rec, own: number, names: Names, base: () => ReadEntityBase): Reading {
  const [at, u, v, pixels] = [xy(rec, "at"), xy(rec, "u"), xy(rec, "v"), xy(rec, "pixels")];

  // A vector that leaves the plane by more than a billionth of its length.
  const tilted = (field: string, [x, y]: Point): boolean => {
    const [, , z = 0] = fieldOf.numbers(rec, field) ?? [];

    return Math.abs(z) > 1e-9 * Math.hypot(x, y, z);
  };

  if (tilted("u", u) || tilted("v", v)) return { other: "IMAGE in 3D" };
  const display = n(rec, "display");
  const definition = target(rec, "definition", own);
  // Flag 4 enables clipping regardless of the clip bit. A full-image boundary has no effect unless
  // inverted, in which case it hides the image.
  let clip: Point[] | undefined;
  const type = n(rec, "clipType");
  const held = fieldOf.points(rec, type === 1 ? "clipCorners" : "clipPoints") ?? [];
  const points = held.map(([x = 0, y = 0]): Point => [x, y]);

  const kept =
    n(rec, "clipOn") === 1 || n(rec, "clipMode") === 1 || !wholeImageClip(type, points, pixels);

  if (points.length > 0 && kept) {
    const [first] = points;
    const last = points.at(-1);

    if (type !== 1 && points.length > 1 && first![0] === last![0] && first![1] === last![1])
      points.pop();
    clip = points.map((p) => fromImagePixels(at, u, v, pixels, p));
  }

  const brightness = n(rec, "brightness", 50);
  const contrast = n(rec, "contrast", 50);
  const fade = n(rec, "fade");

  return {
    entity: {
      ...base(),
      kind: "image",
      path: names.imagePath(definition) ?? "",
      ...(definition !== undefined && { definition: hex(definition) }),
      pixels,
      at,
      u,
      v,
      ...(clip !== undefined && { clip }),
      ...(n(rec, "clipMode") === 1 && { invertClip: true }),
      ...((display & 8) !== 0 && { transparent: true }),
      ...((display & 1) === 0 && { hidden: true }),
      ...((display & 4) === 0 && { unclipped: true }),
      ...(brightness !== 50 && { brightness }),
      ...(contrast !== 50 && { contrast }),
      ...(fade !== 0 && { fade }),
    },
  };
}

/** A viewport (spec 20.4.38) as `ReadViewport` holds it, or undefined for a number past the doubles. */
export function viewportOf(rec: Rec, own: number, names: Names): ReadViewport | undefined {
  const height = n(rec, "height");
  const viewHeight = n(rec, "viewHeight");
  const twist = inDegrees(n(rec, "viewTwist"));
  const [cx, cy] = xy(rec, "viewCenter");
  const [tx = 0, ty = 0] = xyz(rec, "viewTarget");
  // The view's center is in the coordinates of its display, which turn with its twist and
  // start at its target.
  const t = (-twist * Math.PI) / 180;

  const viewCenter: Point = [
    tx + cx * Math.cos(t) - cy * Math.sin(t),
    ty + cx * Math.sin(t) + cy * Math.cos(t),
  ];

  const ratio = viewHeight > 0 ? height / viewHeight : 0;

  if (![...viewCenter, ratio].every(Number.isFinite)) return undefined;
  const [dx = 0, dy = 0, dz = 1] = xyz(rec, "viewDirection");

  // Bit 16 of the status clips the viewport by the entity its clip boundary names.
  const clipBy = (n(rec, "status") & 0x10000) !== 0 ? target(rec, "clipBoundary", own) : undefined;

  const viewport: ReadViewport = {
    handle: hex(own),
    layer: names.layer(target(rec, "layer", own)),
    center: xy(rec, "center"),
    width: n(rec, "width"),
    height,
    viewCenter,
    viewHeight,
    ratio,
    twist,
    // Bit 17 of the status, DXF group 90, turns a viewport off.
    on: (n(rec, "status") & 0x20000) === 0,
    frozenLayers: targets(rec, "frozenLayers", own).map((h) => names.layer(h)),
    turnedView: dx !== 0 || dy !== 0 || dz <= 0,
    ...(clipBy !== undefined && { clipBy: hex(clipBy) }),
  };

  return pastDoubles(viewport) ? undefined : viewport;
}

/** The most points of an insert's clip kept, as `readDXF` keeps them. A longer one clips nothing. */
export const CLIP_POINTS = 4096;

/**
 * The outline of a spatial filter (spec 20.4.94) in the coordinates of the block its insert
 * places, as `readDXF` works it out: its points, two for a rectangle's opposite corners, moved by
 * its origin and taken through the inverse block transform it holds as 3 rows of 4. Undefined for
 * a filter in another plane, one of fewer than 2 points or more than `CLIP_POINTS`, or one whose
 * numbers are not finite.
 */
export function spatialOutline(rec: Rec): Point[] | undefined {
  const numbers = (field: string): readonly number[] => fieldOf.numbers(rec, field) ?? [];
  const points = fieldOf.points(rec, "points") ?? [];

  // The flag DXF group 71 holds is 0 for a clip turned off, which clips nothing.
  if (rec.displayBoundary === 0) return undefined;

  if (points.length < 2 || points.length > CLIP_POINTS) return undefined;
  const [nx, ny, nz] = numbers("normal");

  if (nx !== 0 || ny !== 0 || !(nz! > 0)) return undefined;
  const [ox = NaN, oy = NaN] = numbers("origin");
  const m = numbers("inverseBlock");

  if (m.length !== 12) return undefined;
  const moved = points.map(([x = 0, y = 0]): Point => [x + ox, y + oy]);
  const a = moved[0]!;
  const b = moved[1]!;
  const corners: Point[] = moved.length === 2 ? [a, [b[0], a[1]], b, [a[0], b[1]]] : moved;

  const outline = corners.map(([x, y]): Point => [
    m[0]! * x + m[1]! * y + m[3]!,
    m[4]! * x + m[5]! * y + m[7]!,
  ]);

  return outline.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y)) ? outline : undefined;
}

/**
 * An MTEXT's columns, as readDXF reads them from its embedded object, with the width of each:
 * static ones, type 1, by their count; dynamic ones, type 2, by their height, or one by one by
 * their heights up to the first of 0, which takes the rest. Nothing for one without columns.
 */
function columnsOf(rec: Rec): { width: number; columns: ParagraphColumns } | Record<string, never> {
  const type = rec.columnType;
  const width = n(rec, "columnWidth", 0);
  const height = n(rec, "rectHeight", 0);
  const gutter = n(rec, "gutter", 0);
  const good = (value: number): boolean => Number.isFinite(value);

  if ((type !== 1 && type !== 2) || !good(width) || width <= 0 || !good(height) || !(gutter >= 0)) {
    return {};
  }

  if (type === 1) {
    const count = n(rec, "columnHeightCount", 0);

    return count >= 1 ? { width, columns: { count, height, gutter } } : {};
  }

  if (n(rec, "autoHeight", 1) !== 0) return { width, columns: { height, gutter } };
  const heights: number[] = [];

  for (const tall of fieldOf.numbers(rec, "columnHeights") ?? []) {
    if (!(tall > 0)) break;
    heights.push(tall);
  }

  return heights.length > 0 ? { width, columns: { heights, gutter } } : {};
}

/** The bits of a format's overrides (spec 20.4.101.3) a cell's reading takes. */
const OVERRIDES = {
  blockScale: 0x8,
  alignment: 0x10,
  color: 0x20,
  textHeight: 0x80,
  autoScale: 0x100,
  background: 0x200,
} as const;

/** A text a value holds (spec 20.4.99): its UTF-16 units up to a zero, or its string. */
function valueText(value: Rec | undefined): string | undefined {
  if (value === undefined || (n(value, "flags") & 1) !== 0) return undefined;

  if (n(value, "dataType") !== 4) {
    const shown = value.valueString;

    return isString(shown) && shown !== "" ? shown : undefined;
  }

  const bytes = fieldOf.numbers(value, "bytes") ?? [];
  let text = "";

  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const unit = bytes[i]! | (bytes[i + 1]! << 8);

    if (unit === 0) break;
    text += String.fromCharCode(unit);
  }

  return text === "" ? undefined : text;
}

/**
 * Read table rows, columns and cells in order (spec 20.4.96.2 and 20.4.97). Keep the first cell of
 * each merged range and each cell's style overrides. The style number identifies title and header
 * rows. Count a table with overlapping merged ranges as unread.
 */
function table(rec: Rec, own: number, names: Names, base: () => ReadEntityBase): Reading {
  const content = fieldOf.record(rec, "content") ?? {};
  const rows = fieldOf.records(content, "rows") ?? [];
  const columns = fieldOf.records(content, "columns") ?? [];
  // The top left of each merged range and how far it reaches, and each place a range covers: no
  // more places than the table has cells, where its ranges do not overlap.
  const starts = new Map<string, [number, number]>();
  const covered = new Set<string>();
  const most = rows.reduce((sum, row) => sum + (fieldOf.records(row, "cells") ?? []).length, 0);
  let work = 0;

  for (const range of fieldOf.records(content, "merged") ?? []) {
    const [top, left] = [n(range, "top"), n(range, "left")];

    if (!(top >= 0 && left >= 0 && top < rows.length)) continue;
    const bottom = Math.min(n(range, "bottom"), rows.length - 1);
    const right = Math.min(n(range, "right"), columns.length - 1);

    if (bottom < top || right < left) continue;

    for (let r = top; r <= bottom; r++) {
      for (let c = left; c <= right; c++) {
        const key = `${r}/${c}`;

        if (starts.has(key) || covered.has(key) || ++work > most)
          return { malformed: "ACAD_TABLE whose merged cells overlap" };

        if (r !== top || c !== left) covered.add(key);
      }
    }

    starts.set(`${top}/${left}`, [bottom - top + 1, right - left + 1]);
  }

  const cells: ReadTableCell[] = [];
  let characters = 0;
  rows.forEach((row, r) => {
    (fieldOf.records(row, "cells") ?? []).forEach((cell, c) => {
      const held = (fieldOf.records(cell, "contents") ?? [])[0];
      const kind = held === undefined ? 0 : n(held, "type");
      const stored = kind === 1 ? valueText(fieldOf.record(held!, "value")) : undefined;
      const text = stored === undefined ? undefined : heldText(stored);
      characters += text?.length ?? 0;

      if (covered.has(`${r}/${c}`)) return;
      const [rowSpan, columnSpan] = starts.get(`${r}/${c}`) ?? [1, 1];
      const format = (held && fieldOf.record(held, "format")) ?? {};
      const style = fieldOf.record(cell, "style") ?? {};
      const styled = fieldOf.record(style, "format") ?? {};
      const [formatOverrides, styleOverrides] = [n(format, "overrides"), n(style, "overrides")];

      /** A field the content's format overrides, or else the cell style's. */
      const overridden = (bit: number, field: string): Value | undefined =>
        (formatOverrides & bit) !== 0
          ? format[field]
          : (styleOverrides & bit) !== 0
            ? styled[field]
            : undefined;

      const number = (v: Value | undefined): number | undefined =>
        isNumber(v) && Number.isFinite(v) ? v : undefined;

      const colorIndex = (v: Value | undefined): number | undefined =>
        isObjectOrArray(v) && "rgb" in v && isNumber(v.rgb) ? maskColor(v.rgb) : undefined;

      const block = kind === 4 ? target(held!, "block", own) : undefined;

      const fitted =
        (formatOverrides & OVERRIDES.autoScale) !== 0 &&
        (n(format, "propertyFlags") & OVERRIDES.autoScale) !== 0;

      const alignment = number(overridden(OVERRIDES.alignment, "alignment"));
      const textHeight = number(overridden(OVERRIDES.textHeight, "textHeight"));
      const color = colorIndex(overridden(OVERRIDES.color, "color"));
      const background = fieldOf.cmc(style, "background")?.rgb;

      const fill =
        (styleOverrides & OVERRIDES.background) !== 0 &&
        background !== undefined &&
        background >>> 24 !== 0xc8
          ? maskColor(background)
          : undefined;

      cells.push({
        row: r,
        column: c,
        rowSpan,
        columnSpan,
        ...(text !== undefined && { text }),
        ...(block !== undefined && { block: names.block(block) }),
        ...(block !== undefined && !fitted && { blockScale: n(format, "blockScale", 1) }),
        ...(alignment !== undefined && { alignment }),
        ...(textHeight !== undefined && { textHeight }),
        ...(color !== undefined && { color }),
        ...(fill !== undefined && { fill }),
      });
    });
  });
  const style = names.tableStyle(target(content, "tableStyle", own));
  const blockHandle = target(rec, "block", own);
  const kindOf = (row: Rec | undefined): number => (row === undefined ? 0 : n(row, "styleId"));
  const title = kindOf(rows[0]) === 1;
  const [dx, dy] = xyz(rec, "direction");

  const read: ReadTable = {
    ...base(),
    kind: "table",
    ...(style !== undefined && { style }),
    at: xy(rec, "insertion"),
    direction: [dx ?? 1, dy ?? 0],
    rows: rows.map((row) => n(row, "height")),
    columns: columns.map((column) => n(column, "width")),
    title,
    header: kindOf(rows[title ? 1 : 0]) === 2,
    cells,
    ...(blockHandle !== undefined && {
      block: names.block(blockHandle),
      blockHandle: hex(blockHandle),
    }),
  };

  const counted = 1 + rows.length + columns.length + most + Math.floor(characters / 32);

  return { entity: read, counted };
}

const TAU = 2 * Math.PI;

/**
 * An ellipse stores its center and major axis in world coordinates (spec 20.4.39). Seen from
 * below, it runs from a turn minus its end angle to a turn minus its start angle. Omit the
 * parameters for a full turn.
 */
function ellipse(rec: Rec, base: () => ReadEntityBase): Reading {
  const face = facing(xyz(rec, "extrusion"));

  if (face === 0) return { other: "ELLIPSE in 3D" };
  const [start, end] = [n(rec, "startParameter"), n(rec, "endParameter")];
  const whole = Math.abs(end - start) >= TAU * (1 - 1e-12);
  const [from, to] = face === -1 ? [TAU - end, TAU - start] : [start, end];

  return {
    entity: {
      ...base(),
      kind: "ellipse",
      center: xy(rec, "center"),
      majorAxis: xy(rec, "majorAxis"),
      ratio: n(rec, "ratio"),
      ...(!whole && {
        startParameter: degrees(inDegrees(from)),
        endParameter: degrees(inDegrees(to)),
      }),
    },
  };
}

/** The knot parameter of a spline by fit points, as `ReadSpline.knotSpacing`. */
const SPACINGS: readonly ReadSpline["knotSpacing"][] = ["chord", "square-root", "uniform"];

/** True for a list of points whose heights are within the plane's tolerance. */
const level = (points: readonly (readonly number[])[]): boolean =>
  points.every((p) => Math.abs(p[2] ?? 0) <= 1e-9);

/**
 * A spline (spec 20.4.40). One by fit points holds no control points, which are worked out with
 * the core's `fitSpline`, as the leading CAD app works them out; a closed one holds its first
 * point again at the end, and the tangent where it joins at both ends where it is smooth there.
 * One by control points reads as the file holds it.
 */
function spline(rec: Rec, base: () => ReadEntityBase): Reading {
  const degree = n(rec, "degree");

  const raw = (field: string): number[][] => fieldOf.points(rec, field) ?? [];

  if (Array.isArray(rec.fitPoints)) {
    const all = raw("fitPoints");

    if (!level(all)) return { other: "SPLINE in 3D" };
    // Before R2013 a spline holds no knot parameter, and its knots are spaced by the chord.
    const spacing = SPACINGS[n(rec, "knotParameter", 0)];

    if (spacing === undefined)
      return { other: `SPLINE of knot parameter ${n(rec, "knotParameter")}` };

    if (degree !== 3) return { other: `SPLINE by fit points of degree ${degree}` };
    const points = all.map((p): Point => [p[0]!, p[1]!]);
    const [first, last] = [points[0], points[points.length - 1]];
    const closed = points.length >= 4 && first![0] === last![0] && first![1] === last![1];
    const fit = closed ? points.slice(0, -1) : points;

    if (fit.length < 2) return { malformed: "SPLINE with fewer than 2 fit points" };

    const tangent = (field: string): Point | undefined => {
      const [x, y] = xy(rec, field);

      return x === 0 && y === 0 ? undefined : [x, y];
    };

    const [start, end] = [tangent("startTangent"), tangent("endTangent")];
    // Repeat the first fit point to close the ring. Tangents at the join make it periodic.
    const fitted = fitSpline(points, spacing, start, end);

    return {
      entity: {
        ...base(),
        kind: "spline",
        degree: 3,
        knots: [...fitted.knots],
        controlPoints: fitted.controlPoints.map((p): Point => [p[0], p[1]]),
        closed,
        ...(closed && start && end && { periodic: true }),
        fitPoints: fit,
        ...(start && { startTangent: start }),
        ...(end && { endTangent: end }),
        fitTolerance: n(rec, "fitTolerance"),
        knotSpacing: spacing,
      },
    };
  }

  const controls = fieldOf.records(rec, "controls") ?? [];
  const points = controls.map((c) => fieldOf.numbers(c, "point") ?? [0, 0, 0]);

  if (!level(points)) return { other: "SPLINE in 3D" };
  const knots = fieldOf.numbers(rec, "knots") ?? [];

  if (!(Number.isInteger(degree) && degree >= 1) || knots.length !== points.length + degree + 1)
    return { malformed: "SPLINE whose knots do not match its degree and control points" };
  const weighted = n(rec, "weighted") === 1;

  // Before R2013 the file has no spline flags. A closed spline can be marked periodic even with
  // clamped knots at the ends, which make it nonperiodic.
  const clamped = (k: readonly number[]): boolean =>
    k.slice(0, degree + 1).every((x) => x === k[0]) &&
    k.slice(-degree - 1).every((x) => x === k.at(-1));

  const periodic = n(rec, "periodic") === 1 && ("splineFlags" in rec || !clamped(knots));

  return {
    entity: {
      ...base(),
      kind: "spline",
      degree,
      knots: [...knots],
      controlPoints: points.map((p): Point => [p[0]!, p[1]!]),
      ...(weighted && { weights: controls.map((c) => n(c, "weight", 1)) }),
      closed: n(rec, "closed") === 1,
      ...(periodic && { periodic: true }),
    },
  };
}
