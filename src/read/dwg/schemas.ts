// Additional object types and optional fields beyond the base layouts in `./object-schemas.ts`.
// Select the layout by fixed type number or class name.
import {
  ACAD_TABLE_FIELDS,
  BLOCK_HEADER_FIELDS,
  DICTIONARY_FIELDS,
  entity,
  INSERT_FIELDS,
  LAYOUT_FIELDS,
  FIELDS_BY_CLASS as WRITTEN_BY_CLASS,
  FIELDS_BY_TYPE as WRITTEN_BY_TYPE,
  MULTILEADER_FIELDS,
  PDFUNDERLAY_FIELDS,
  object,
  SOLID_FIELDS,
  TABLE_VALUE,
  TABLESTYLE_FIELDS,
  TYPE,
  is,
} from "./object-schemas.ts";
import {
  f,
  rule,
  countOf,
  fixedCount,
  optionalCount,
  graphicsCount,
  fieldOf,
  num,
  R2004,
  R2007,
  R2010,
  type Field,
  type FieldsByClass,
  type FieldsByType,
  type Rec,
  type ScalarType,
} from "./schema.ts";

/** Additional fixed type numbers (spec 20.3). */
export const EXTRA_TYPE = {
  BLOCK: 4,
  ENDBLK: 5,
  MINSERT: 8,
  VERTEX_2D: 10,
  VERTEX_3D: 11,
  POLYLINE_2D: 15,
  POLYLINE_3D: 16,
  LEADER: 45,
  MLINE: 47,
  TRACE: 32,
  GROUP: 72,
  OLE2FRAME: 74,
  PLACEHOLDER: 80,
} as const;

/**
 * An old-style leader (spec 20.4.47) stores its path, arrowhead flag, annotation and dimension
 * style. Only files through R2007 include both dimensions of the note box.
 */
export const LEADER_FIELDS = entity(
  f("unknownBit", "B"),
  // 0 an MTEXT, 1 a tolerance, 2 an insert, 3 none: DXF group 73.
  f("annotationType", "BS"),
  // 0 straight, 1 a spline: DXF group 72.
  f("pathType", "BS"),
  f("pointCount", "BL"),
  f("points", "3BD", { count: countOf("pointCount") }),
  f("origin", "3BD"),
  f("extrusion", "3BD"),
  f("xDirection", "3BD"),
  f("blockOffset", "3BD"),
  f("endOffset", "3BD"),
  f("boxHeight", "BD", { before: R2010 }),
  f("boxWidth", "BD", { before: R2010 }),
  f("hookline", "B"),
  f("arrowhead", "B"),
  f("unknownShort", "BS"),
  f("unknownBit2", "B"),
  f("unknownBit3", "B"),
  f("annotation", "H"),
  f("dimensionStyle", "H"),
);

/** The bytes an OLE frame's data starts with: a mark, then its corners. */
export const OLE_HEAD = 98;

/** The mark of a frame the leading CAD app places, as a raw short. */
export const OLE_MARK = 0x5580;

/**
 * The most a coordinate of a frame's corners may be: the core's bound on an edit's transform, so
 * that no transform an edit allows takes one past the doubles.
 */
export const OLE_MOST = 1e15;

const oleHead = rule(
  "atLeast",
  ["dataLength"],
  (r: Rec): boolean => num(r, "dataLength") >= OLE_HEAD,
  OLE_HEAD,
);

/** What an OLE frame's record holds before its data (spec 20.4.88): DXF's groups 70 and 72, and its data's length. */
const OLE2FRAME_START: readonly Field[] = [
  f("version", "BS"),
  f("tileMode", "BS"),
  f("dataLength", "BL"),
];

/**
 * An OLE frame (spec 20.4.88) starts its data with a two-byte marker and four XYZ corners running
 * from upper left around to lower left. The first and third give DXF groups 10 and 11. Keep the
 * object as bytes. The final byte corresponds to DXF group 73.
 */
export const OLE2FRAME_FIELDS = entity(
  ...OLE2FRAME_START,
  f("mark", "RS", { when: oleHead }),
  f("corners", "3RD", { when: oleHead, count: fixedCount(4) }),
  f("object", "RC", {
    count: rule(
      "ole",
      ["dataLength"],
      (r) => num(r, "dataLength") - (oleHead(r) ? OLE_HEAD : 0),
      OLE_HEAD,
    ),
  }),
  f("group73", "RC"),
);

/** A trace (spec 20.4.36): a solid's fields. */
export const TRACE_FIELDS = SOLID_FIELDS;

export const BLOCK_FIELDS = entity(f("name", "TV"));
export const ENDBLK_FIELDS = entity();

/** A 2D polyline (spec 20.4.16): its flags and the widths a vertex starts from, then its vertices. */
export const POLYLINE_2D_FIELDS = entity(
  f("flags", "BS"),
  f("curveType", "BS"),
  f("startWidth", "BD"),
  f("endWidth", "BD"),
  f("thickness", "BT"),
  f("elevation", "BD"),
  f("extrusion", "BE"),
  f("vertexCount", "BL", { from: R2004 }),
  f("firstVertex", "H", { before: R2004 }),
  f("lastVertex", "H", { before: R2004 }),
  f("vertices", "H", { from: R2004, count: countOf("vertexCount") }),
  f("sequenceEnd", "H"),
);

/**
 * A vertex of a 2D polyline (spec 20.4.11). A start width below 0 stands for both widths, and the
 * end width is left out.
 */
export const VERTEX_2D_FIELDS = entity(
  f("flags", "RC"),
  f("point", "3BD"),
  f("startWidth", "BD"),
  f("endWidth", "BD", { when: rule("atLeast", ["startWidth"], (r) => num(r, "startWidth") >= 0) }),
  f("bulge", "BD"),
  f("vertexId", "BL", { from: R2004 }),
  f("tangent", "BD"),
);

/**
 * A multiline (spec 20.4.50) gives scale, justification as a raw byte, base point, plane and
 * closure. Each vertex gives a point, segment direction and miter, with segment and fill
 * parameters per style element.
 */
export const MLINE_FIELDS = entity(
  f("scale", "BD"),
  f("justification", "RC"),
  f("base", "3BD"),
  f("extrusion", "3BD"),
  f("openClosed", "BS"),
  f("linesInStyle", "RC"),
  f("vertexCount", "BS"),
  {
    name: "vertices",
    type: [
      f("point", "3BD"),
      f("direction", "3BD"),
      f("miter", "3BD"),
      {
        name: "elements",
        type: [
          f("parameterCount", "BS"),
          f("parameters", "BD", { count: countOf("parameterCount") }),
          f("areaCount", "BS"),
          f("areaParameters", "BD", { count: countOf("areaCount") }),
        ],
        count: rule("parent", ["linesInStyle"], (_r, c) =>
          c.parent === undefined ? 0 : num(c.parent, "linesInStyle"),
        ),
      },
    ],
    count: countOf("vertexCount"),
  },
  f("style", "H"),
);

/** A vertex of a 3D polyline (spec 20.4.12): its flags and position. */
export const VERTEX_3D_FIELDS = entity(f("flags", "RC"), f("point", "3BD"));

/** A 3D polyline (spec 20.4.17): its spline and closed flags, then the vertices it owns and its end marker. */
export const POLYLINE_3D_FIELDS = entity(
  f("splineFlags", "RC"),
  f("flags", "RC"),
  f("vertexCount", "BL", { from: R2004 }),
  f("firstVertex", "H", { before: R2004 }),
  f("lastVertex", "H", { before: R2004 }),
  f("vertices", "H", { from: R2004, count: countOf("vertexCount") }),
  f("sequenceEnd", "H"),
);

export const DICTIONARY_WITH_DEFAULT_FIELDS: readonly Field[] = [
  ...DICTIONARY_FIELDS,
  f("defaultEntry", "H"),
];

export const PLACEHOLDER_FIELDS = object();

/**
 * Group description, unnamed and selectable flags and hard pointers to its entities (spec
 * 20.4.72).
 */
export const GROUP_FIELDS = object(
  f("description", "TV"),
  f("unnamed", "BS"),
  f("selectable", "BS"),
  f("entityCount", "BL"),
  f("entities", "H", { count: countOf("entityCount") }),
);

/** The list of a drawing's fields (spec 20.4.77): a count, a bit, and each field by handle. */
export const FIELDLIST_FIELDS = object(
  f("fieldCount", "BL"),
  f("unknownBit", "B"),
  f("fields", "H", { count: countOf("fieldCount") }),
);

/**
 * A sort table (spec 20.4.93) gives the draw order of a space or block. Each entity has a sort
 * handle in the data stream and an entity handle after the block in the handle stream.
 */
export const SORTENTSTABLE_FIELDS = object(
  f("entryCount", "BL"),
  f("sortHandles", "XH", { count: countOf("entryCount") }),
  f("block", "H"),
  f("entities", "H", { count: countOf("entryCount") }),
);

/**
 * An entity can name a color book entry by handle. Its record holds 0xC2 and the true color, flags
 * 3, the color name and the book name.
 */
export const DBCOLOR_FIELDS = object(f("color", "CMCFULL"));

/**
 * The spatial filter an insert's clip is (spec 20.4.94): the boundary's points, its plane, the two
 * clipping distances when each is on, then the inverse of the insert's transform and the
 * boundary's own transform, 12 numbers each, in DXF order.
 */
export const SPATIAL_FILTER_FIELDS = object(
  f("pointCount", "BS"),
  f("points", "2RD", { count: countOf("pointCount") }),
  f("normal", "3BD"),
  f("origin", "3BD"),
  f("displayBoundary", "BS"),
  f("frontClip", "BS"),
  f("frontDistance", "BD", { when: is("frontClip", 1) }),
  f("backClip", "BS"),
  f("backDistance", "BD", { when: is("backClip", 1) }),
  f("inverseBlock", "BD", { count: fixedCount(12) }),
  f("clipTransform", "BD", { count: fixedCount(12) }),
);

/**
 * The value kind determines whether a field holds data, regardless of flags. Kind 0 carries none
 * (spec 20.4.99).
 */
const holds = (...kinds: number[]) =>
  rule(
    "fieldValue",
    ["dataType"],
    (r: Rec): boolean => kinds.includes(num(r, "dataType")),
    kinds.reduce((mask, kind) => mask | (kind || 1024), 0),
  );

/**
 * A field's value (spec 20.4.99). Its kinds 128 and 256 have no layout. Before R2007 a text is a
 * TV and the value has no flags, units, format or string.
 */
const FIELD_VALUE: readonly Field[] = [
  f("flags", "BL", { from: R2007 }),
  f("dataType", "BL"),
  // Before R2007 the kind 0 holds a long too, as the spec gives it.
  f("long", "BL", { before: R2007, when: holds(0, 1) }),
  f("long", "BL", { from: R2007, when: holds(1) }),
  f("double", "BD", { when: holds(2) }),
  f("string", "TV", { before: R2007, when: holds(4) }),
  f("size", "BL", { before: R2007, when: holds(8, 16, 32) }),
  f("bytes", "RC", { before: R2007, when: holds(8), count: countOf("size") }),
  // A text is a count of bytes and its UTF-16 units with a zero after them, in the data stream
  // where the spec gives a TV: the FIELD 0x25C holds a path of 69 characters in 140 bytes.
  f("size", "BL", { from: R2007, when: holds(4, 8, 16, 32, 512) }),
  f("bytes", "RC", { from: R2007, when: holds(4, 8, 512), count: countOf("size") }),
  f("point", "2RD", { when: holds(16) }),
  f("point3", "3RD", { when: holds(32) }),
  f("object", "H", { when: holds(64) }),
  f("unitType", "BL", { from: R2007 }),
  f("format", "TV", { from: R2007 }),
  f("valueString", "TV", { from: R2007 }),
];

/**
 * An R2007 or later field (spec 20.4.76) gives its code, children and value. After the error
 * message, read its own value, value string and string length before the child values.
 */
const fieldFields = (text: "TV" | "TS") =>
  object(
    f("evaluator", "TV"),
    f("code", text),
    f("childCount", "BL"),
    f("children", "H", { count: countOf("childCount") }),
    f("objectCount", "BL"),
    f("objects", "H", { count: countOf("objectCount") }),
    f("format", "TV", { before: R2007 }),
    f("evaluationOptions", "BL"),
    f("filingOptions", "BL"),
    f("state", "BL"),
    f("status", "BL"),
    f("errorCode", "BL"),
    f("errorMessage", "TV"),
    { name: "value", type: FIELD_VALUE },
    f("valueString", text),
    f("valueLength", "BL"),
    f("childValueCount", "BL"),
    {
      name: "childValues",
      type: [f("key", "TV"), { name: "value", type: FIELD_VALUE }],
      count: countOf("childValueCount"),
    },
  );

export const FIELD_FIELDS = fieldFields("TV");

/**
 * `FIELD_FIELDS` as the drawing's reader decodes it: the code and the value string held only up
 * to `FIELD_STRING`, and a longer one passed over unread. An edit decodes the record whole.
 */
export const FIELD_HELD_FIELDS = fieldFields("TS");

/**
 * An optional graphic follows the entity's graphic flag as a bitlonglong byte count and the bytes
 * (spec 20.2).
 */
const GRAPHICS: readonly Field[] = [
  f("graphicsSize", "BLL", { from: R2010, when: is("hasGraphics", 1) }),
  f("graphicsSize", "RL", { before: R2010, when: is("hasGraphics", 1) }),
  f("graphics", "RC", {
    when: is("hasGraphics", 1),
    count: graphicsCount,
  }),
];

/** A block record's preview, its bytes after their count (spec 20.4.52). */
const PREVIEW: readonly Field[] = [f("preview", "RC", { count: countOf("previewSize") })];

/**
 * Extend the base layout with an optional graphic and type-specific fields. `after` names the
 * field that precedes an insertion.
 */
function reading(
  fields: readonly Field[],
  after?: { field: string; more: readonly Field[] },
): readonly Field[] {
  return fields.flatMap((field) =>
    field.name === "hasGraphics"
      ? [field, ...GRAPHICS]
      : field.name === after?.field
        ? [field, ...after.more]
        : [field],
  );
}

/** What the reader reads of an OLE frame by its layout: its start, and not its data. */
export const OLE2FRAME_PLACE = reading(entity(...OLE2FRAME_START));

const reads = (all: Readonly<Record<string, readonly Field[]>>) =>
  Object.fromEntries(Object.entries(all).map(([key, fields]) => [key, reading(fields)]));

/**
 * A table style before R2010 (spec 20.4.101.1): its margins, then the data's, the title's and the
 * header's row styles in that order, each with its text, its colors and its six borders.
 */
const OLD_TABLESTYLE: readonly Field[] = [
  f("description", "TV"),
  f("flowDirection", "BS"),
  f("flags", "BS"),
  f("horizontalMargin", "BD"),
  f("verticalMargin", "BD"),
  f("suppressTitle", "B"),
  f("suppressHeader", "B"),
  {
    name: "rows",
    type: [
      f("textStyle", "H"),
      f("textHeight", "BD"),
      f("alignment", "BS"),
      f("textColor", "CMCFULL"),
      f("fillColor", "CMCFULL"),
      f("filled", "B"),
      {
        name: "borders",
        type: [f("lineweight", "BS"), f("visible", "B"), f("color", "CMCFULL")],
        count: fixedCount(6),
      },
      f("dataType", "BL", { from: R2007 }),
      f("unitType", "BL", { from: R2007 }),
      f("format", "TV", { from: R2007 }),
    ],
    count: fixedCount(3),
  },
];

/** Fields in their order, each present where its bit of a flags field is set. */
const byBit = (
  flags: string,
  fields: readonly (readonly [string, ScalarType, number])[],
): Field[] =>
  fields.map(([name, type, bit]) =>
    f(name, type, {
      when: rule("set", [flags], (r: Rec) => flags in r && (num(r, flags) & bit) !== 0, bit),
    }),
  );

/** A table's eighteen borders: six of its title, of its header and of its data rows. */
const BORDERS = ["Title", "Header", "Data"].flatMap((row) =>
  ["Top", "InsideHorizontal", "Bottom", "Left", "InsideVertical", "Right"].map((at) => row + at),
);

const isNull = (name: string) => (r: Rec) => fieldOf.handle(r, name)?.value === 0;

/**
 * A table's cell before R2010 (spec 20.4.96.1): its kind, 1 a text and 2 a block, its merging,
 * what it holds, and what it overrides of its row's style by the bits of its override flags.
 */
const OLD_TABLE_CELL: readonly Field[] = [
  f("type", "BS"),
  f("edgeFlags", "RC"),
  f("merged", "B"),
  f("autoFit", "B"),
  f("mergedWidth", "BL"),
  f("mergedHeight", "BL"),
  f("rotation", "BD"),
  // A text cell's MTEXT or field, or a block cell's block; a text cell of none holds its text,
  // and from R2007 its value holds it instead.
  f("content", "H"),
  f("text", "TV", {
    before: R2007,
    when: rule("empty", ["type", "content"], (r) => num(r, "type") === 1 && isNull("content")(r)),
  }),
  f("blockScale", "BD", { when: is("type", 2) }),
  f("hasAttributes", "B", { when: is("type", 2) }),
  f("attributeCount", "BS", {
    when: rule(
      "attributes",
      ["type", "hasAttributes"],
      (r) => num(r, "type") === 2 && num(r, "hasAttributes") === 1,
    ),
  }),
  {
    name: "attributes",
    type: [f("index", "BS"), f("text", "TV"), f("definition", "H")],
    count: optionalCount("attributeCount"),
  },
  f("hasOverrides", "B"),
  f("overrides", "BL", { when: is("hasOverrides", 1) }),
  f("virtualEdges", "RC", { when: is("hasOverrides", 1) }),
  ...byBit("overrides", [
    ["alignment", "BS", 0x1],
    ["noFill", "B", 0x2],
    ["fillColor", "CMC", 0x4],
    ["color", "CMC", 0x8],
    ["textStyle", "H", 0x10],
    ["textHeight", "BD", 0x20],
    ...(["top", "right", "bottom", "left"] as const).flatMap(
      (edge, k) =>
        [
          [`${edge}Color`, "CMC", 0x40 << k],
          [`${edge}Lineweight`, "BS", 0x400 << k],
          [`${edge}Visible`, "BS", 0x4000 << k],
        ] as const,
    ),
  ]),
  f("unknownLong", "BL", { from: R2007 }),
  { name: "value", type: TABLE_VALUE, from: R2007 },
];

/**
 * A table before R2010 (spec 20.4.96.1): an insert's fields, its rows and columns and their
 * sizes, each cell in reading order, then what the table overrides of its style, by the bits of
 * four flags fields: its rows' text and fill, and its borders' colors, lineweights and visibility.
 */
const OLD_TABLE: readonly Field[] = [
  ...INSERT_FIELDS.slice(entity().length),
  f("flags", "BS"),
  f("direction", "3BD"),
  f("columnCount", "BL"),
  f("rowCount", "BL"),
  f("columnWidths", "BD", { count: countOf("columnCount") }),
  f("rowHeights", "BD", { count: countOf("rowCount") }),
  f("tableStyle", "H"),
  {
    name: "cells",
    type: OLD_TABLE_CELL,
    count: rule(
      "product",
      ["rowCount", "columnCount"],
      (r) => num(r, "rowCount") * num(r, "columnCount"),
    ),
  },
  f("hasTableOverrides", "B"),
  f("tableOverrides", "BL", { when: is("hasTableOverrides", 1) }),
  // Bit 2 says the header is suppressed and holds nothing.
  ...byBit("tableOverrides", [
    ["suppressTitle", "B", 0x1],
    ["flowDirection", "BS", 0x4],
    ["horizontalMargin", "BD", 0x8],
    ["verticalMargin", "BD", 0x10],
    ...(["title", "header", "data"] as const).map(
      (row, k) => [`${row}Color`, "CMC", 0x20 << k] as const,
    ),
    ...(["title", "header", "data"] as const).map(
      (row, k) => [`${row}NoFill`, "B", 0x100 << k] as const,
    ),
    ...(["title", "header", "data"] as const).map(
      (row, k) => [`${row}FillColor`, "CMC", 0x800 << k] as const,
    ),
    ...(["title", "header", "data"] as const).map(
      (row, k) => [`${row}Alignment`, "BS", 0x4000 << k] as const,
    ),
    ...(["title", "header", "data"] as const).map(
      (row, k) => [`${row}TextStyle`, "H", 0x20000 << k] as const,
    ),
    ...(["title", "header", "data"] as const).map(
      (row, k) => [`${row}TextHeight`, "BD", 0x100000 << k] as const,
    ),
  ]),
  ...(
    [
      ["Color", "CMC"],
      ["Lineweight", "BS"],
      ["Visible", "BS"],
    ] as const
  ).flatMap(([what, type]) => [
    f(`hasBorder${what}s`, "B"),
    f(`border${what}s`, "BL", { when: is(`hasBorder${what}s`, 1) }),
    ...byBit(
      `border${what}s`,
      BORDERS.map((border, k) => [`border${what}${border}`, type, 1 << k] as const),
    ),
  ]),
];

/** The words that end binary modeler data: `End`, `of`, the kernel's name and `data`. */
const SAB_ENDS = ["ACIS", "ASM"].map((kernel) =>
  [...`End\x0e\x02of\x0e${String.fromCharCode(kernel.length)}${kernel}\x0d\x04data`].map((c) =>
    c.charCodeAt(0),
  ),
);

/**
 * The start of a region, a 3D solid or a body (spec 20.4.41): its modeler data. A file before 2013
 * holds it in the record, as blocks of text in a cipher, each a size and its bytes, which a size of
 * 0 ends, or as the binary form, which its own last words end. A file from 2013 on holds it in the
 * file's data storage and says so with its first bit. The reader reads this much of the record:
 * what follows, a wireframe of the edges and silhouettes, it does not need.
 */
export const MODELER_START = entity(
  f("noData", "B"),
  f("unknownBit", "B", { when: is("noData", 0) }),
  f("modelerVersion", "BS", { when: is("noData", 0) }),
  {
    name: "satBlocks",
    type: [f("size", "BL"), f("bytes", "RC", { count: countOf("size") })],
    zeroEnded: true,
    when: rule(
      "modeler",
      ["noData", "modelerVersion"],
      (r) => num(r, "noData") === 0 && num(r, "modelerVersion") === 1,
      1,
    ),
  },
  {
    name: "sab",
    type: "RC",
    endsWith: SAB_ENDS,
    when: rule(
      "modeler",
      ["noData", "modelerVersion"],
      (r) => num(r, "noData") === 0 && num(r, "modelerVersion") === 2,
      2,
    ),
  },
);

/** An insert with columns and rows (spec 20.4.10): an insert's layout, then its array. */
const MINSERT_FIELDS: readonly Field[] = [
  ...INSERT_FIELDS,
  f("columns", "BS"),
  f("rows", "BS"),
  f("columnSpacing", "BD"),
  f("rowSpacing", "BD"),
];

/** Fields of a layout that changed at a format: `before` until it, `after` from it on. */
const changedAt = (version: number, before: readonly Field[], after: readonly Field[]): Field[] => [
  ...before.map((field) => ({ ...field, before: Math.min(field.before ?? version, version) })),
  ...after.map((field) => ({ ...field, from: Math.max(field.from ?? version, version) })),
];

const OBJECT_HEAD_LENGTH = object().length;

/** Fixed type layouts by type number. */
export const FIELDS_BY_TYPE: FieldsByType = {
  ...reads({
    ...WRITTEN_BY_TYPE,
    [EXTRA_TYPE.BLOCK]: BLOCK_FIELDS,
    [EXTRA_TYPE.ENDBLK]: ENDBLK_FIELDS,
    [EXTRA_TYPE.MINSERT]: MINSERT_FIELDS,
    [EXTRA_TYPE.VERTEX_2D]: VERTEX_2D_FIELDS,
    [EXTRA_TYPE.VERTEX_3D]: VERTEX_3D_FIELDS,
    [EXTRA_TYPE.POLYLINE_2D]: POLYLINE_2D_FIELDS,
    [EXTRA_TYPE.POLYLINE_3D]: POLYLINE_3D_FIELDS,
    [EXTRA_TYPE.LEADER]: LEADER_FIELDS,
    [EXTRA_TYPE.MLINE]: MLINE_FIELDS,
    [EXTRA_TYPE.PLACEHOLDER]: PLACEHOLDER_FIELDS,
    [EXTRA_TYPE.GROUP]: GROUP_FIELDS,
    [EXTRA_TYPE.TRACE]: TRACE_FIELDS,
    [EXTRA_TYPE.OLE2FRAME]: OLE2FRAME_FIELDS,
  }),
  [TYPE.BLOCK_HEADER]: reading(BLOCK_HEADER_FIELDS, { field: "previewSize", more: PREVIEW }),
};

/** Class-based layouts by DXF name. */
export const FIELDS_BY_CLASS: FieldsByClass = {
  ...reads({
    ...WRITTEN_BY_CLASS,
    ACDBDICTIONARYWDFLT: DICTIONARY_WITH_DEFAULT_FIELDS,
    FIELD: FIELD_FIELDS,
    FIELDLIST: FIELDLIST_FIELDS,
    SORTENTSTABLE: SORTENTSTABLE_FIELDS,
    LAYOUT: LAYOUT_FIELDS,
    DBCOLOR: DBCOLOR_FIELDS,
    SPATIAL_FILTER: SPATIAL_FILTER_FIELDS,
  }),
  MULTILEADER: reading(MULTILEADER_FIELDS),
  PDFREFERENCE: reading(PDFUNDERLAY_FIELDS),
  ACAD_TABLE: [
    ...reading(entity()),
    ...changedAt(R2010, OLD_TABLE, ACAD_TABLE_FIELDS.slice(entity().length)),
  ],
  TABLESTYLE: [
    ...object(),
    ...changedAt(R2010, OLD_TABLESTYLE, TABLESTYLE_FIELDS.slice(OBJECT_HEAD_LENGTH)),
  ],
};

/** What every entity starts with, for one of a kind with no layout here (spec 20.2, 20.4.2). */
export const ENTITY_COMMON = reading(entity());

/** Choose a layout by type. */
export function schemaFor(
  type: number,
  className: string | undefined,
): readonly Field[] | undefined {
  return className === undefined
    ? FIELDS_BY_TYPE[type]
    : Object.hasOwn(FIELDS_BY_CLASS, className)
      ? FIELDS_BY_CLASS[className]
      : undefined;
}
