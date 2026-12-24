// `readDWG`: the read model of a DWG of the formats from 2000 to 2018, filled as the core's
// `readDXF` fills it from a DXF.
// It walks the object map, so it reads every object once, those nothing refers to included, and
// keeps where each is in the document it gives beside the model.
import {
  BLOCK_ITEMS,
  CENSUS_LIMIT,
  GEOMETRY_ITEMS,
  READ_FORMAT,
  DIMENSION_STYLE_CODES,
  type DimensionStyleHeld,
  type DrawingRead,
  type ReadColor,
  type ReadDimensionStyleOverrides,
  type ReadAttribute,
  type ReadAttributeDefinition,
  type ReadBlock,
  type ReadCensus,
  type ReadCensusDimension,
  type ReadCensusInsert,
  type ReadCensusText,
  type ReadDimensionStyle,
  type ReadEntity,
  type ReadField,
  type ReadMtext,
  type ReadHeader,
  type ReadImageDefinition,
  type ReadUnderlayDefinition,
  type ReadInsert,
  type ReadLayer,
  type ReadLayerCensus,
  type ReadLayout,
  type ReadLeaderStyle,
  type ReadEditRecord,
  type ReadLinetype,
  type ReadLinetypeMark,
  type ReadMultileader,
  type ReadOptions,
  type ReadTableCellStyle,
  type ReadTableStyle,
  type ReadTextStyle,
  type ReadUnreadEntity,
  type ReadView,
  type ReadViewport,
  type ReadXref,
} from "../model.ts";
import { OUTSIDE_THE_READ, ownBlocks, partFilter, workedKind, type PartFilter } from "../part.ts";
import { OlePictures } from "../ole-picture.ts";
import { ReadError } from "../groups.ts";
import { type Point } from "../../drawing.ts";
import { STANDARD_TABLE_STYLE_SIZES } from "../../tables.ts";
import { MARK_APP, markOf, recordAdditions } from "../mark.ts";
import { matchedIndex } from "../../colors.ts";
import { DIMENSION_LINEAR_FIELDS } from "./object-schemas.ts";
import type { Field, Rec, Value } from "./schema.ts";
import { f, fieldOf, isHandle, num, R2000, R2004, R2007, R2010, R2013, R2018 } from "./schema.ts";
import { isNumber, isString } from "../../guards.ts";
import { sha256 as hashBytes } from "../../sha256.ts";
import { BitReader, Malformed } from "./bits.ts";
import { DecodeBudget } from "./decode.ts";
import {
  CONTAINER_LIMITS,
  readContainer,
  type Container,
  type ContainerLimits,
  type StoredPageDecoder,
} from "./container.ts";
import { readContainer2000 } from "./container2000.ts";
import { readContainer2007 } from "./container2007.ts";
import {
  absolute,
  buildDocument,
  extendedItems,
  headerReferences,
  isEntityType,
  MOST_OBJECTS,
  MOST_REFERENCES,
  PLACE,
  RECORD,
  XRECORD_START,
  xrecordGroups,
  type XrecordGroup,
  type ClassInfo,
  type DwgDocument,
} from "./document.ts";
import {
  attributeOf,
  paragraphOfAttribute,
  baseOf,
  pastDoubles,
  numberAt,
  pointAt,
  brokenNumber,
  colorOf,
  hex,
  inDegrees,
  insertOf,
  lineweightOf,
  linetypeOf,
  placementOf,
  polylineKind,
  polylineOf,
  polyline3DOf,
  maskColor,
  cmcColor,
  readingOf,
  target,
  targets,
  textFacing,
  facing,
  spatialOutline,
  viewportOf,
  type Names,
  type Overrides,
  type Reading,
} from "./entities.ts";
import { handleOf, keyOf, LIMIT, shifted } from "./handles.ts";
import {
  decodeObject,
  leftOver,
  readRawObject,
  type DecodedObject,
  type ObjectReader,
} from "./objects.ts";
import { add, map } from "../records.ts";
import { attributeCost, costOf, MAX_TAGS, nameCost } from "../entities.ts";
import { FIELD_CHARS, FIELD_PARTS, FIELD_STRING, placedParts } from "../fields.ts";
import { FIELD_WORK, fieldKind, inlineHeights, kept as keptField, LONGEST_NAME } from "../dxf.ts";
import { HOUSEKEEPING, READ_ENTITIES } from "./rules.ts";
import {
  ENTITY_COMMON,
  EXTRA_TYPE,
  FIELD_HELD_FIELDS,
  MODELER_START,
  OLE_HEAD,
  OLE_MARK,
  OLE_MOST,
  OLE2FRAME_PLACE,
  schemaFor,
} from "./schemas.ts";
import { aeccPointOf } from "./aecc-point.ts";
import { cogoPointOf } from "./cogo-point.ts";
import { readClasses, readHeader, readMeasurement, type SectionFormat } from "./sections.ts";
import { heldText } from "./text.ts";

/** The most a read keeps of each list, and what its sections may hold. */
export interface DwgReadLimits {
  /** The most texts, dimensions, inserts and viewports a space lists, and fields in all. */
  readonly census: number;
  /** The most items the blocks keep in all. */
  readonly blockItems: number;
  /** The most items what the spaces draw keeps in all. */
  readonly geometryItems: number;
  /** What decompression may write. */
  readonly container: ContainerLimits;
  /** The most entries of the object map. */
  readonly objects: number;
  /** The most references the document lists. */
  readonly references: number;
  /** What decoding the records may build. */
  readonly decoded: DecodeLimits;
}

/** What decoding the records of a read may build, in the units of `DecodeBudget`. */
export interface DecodeLimits {
  /** The most units, as a multiple of the file's size. */
  readonly ratio: number;
  /** The most units in all. The budget is the smaller of the two. */
  readonly units: number;
}

/** Limit the cost of decoding records relative to the file size, including reads by layout. */
export const DECODE_LIMITS: DecodeLimits = { ratio: 48, units: 2 ** 30 };

/** The decode budget of a file of `length` bytes within `limits`. */
export const decodeBudgetOf = (
  length: number,
  limits: DecodeLimits = DECODE_LIMITS,
): DecodeBudget => new DecodeBudget(Math.min(limits.units, Math.floor(length * limits.ratio)));

export const DWG_READ_LIMITS: DwgReadLimits = {
  census: CENSUS_LIMIT,
  blockItems: BLOCK_ITEMS,
  geometryItems: GEOMETRY_ITEMS,
  container: CONTAINER_LIMITS,
  objects: MOST_OBJECTS,
  references: MOST_REFERENCES,
  decoded: DECODE_LIMITS,
};

/**
 * Reads a DWG of the 2018, 2013, 2010, 2007, 2004 or 2000 format (AC1032 to AC1015) from its
 * bytes. It throws tsdraft's `ReadError` for a file it cannot read at all, a DWG of another version
 * and a stream of more than 1 GB among them, and reads everything else, counting what it did not
 * understand.
 */
export function readDWG(
  input: Uint8Array | AsyncIterable<Uint8Array>,
  options: ReadOptions = {},
): Promise<DrawingRead> {
  return readDWGWithin(input, options, DWG_READ_LIMITS);
}

/** `readDWG` within the limits given. */
export async function readDWGWithin(
  input: Uint8Array | AsyncIterable<Uint8Array>,
  options: ReadOptions,
  limits: DwgReadLimits,
): Promise<DrawingRead> {
  return (await readDWGDocument(input, options, limits)).read;
}

/**
 * What of an entity's cost is charged after the whole file, as `readDXF` charges it: a table's
 * style name, and a multileader's style, note style, block and shaft linetype names.
 */
function deferredCost(entity: ReadEntity): number {
  switch (entity.kind) {
    case "table":
      return nameCost(entity.style);
    case "multileader":
      return (
        nameCost(entity.style) +
        nameCost(entity.textStyle) +
        nameCost(entity.block?.name) +
        nameCost(entity.stated?.shaftLinetype)
      );
    default:
      return 0;
  }
}

// A complete container or a decline. The built-in reader still supplies the
// original diagnostics for damaged, oversize or unsupported files.
type ContainerDecoder = (file: Uint8Array, limits: ContainerLimits) => Container | undefined;

/** The read of a DWG and its document: every record of the file, which the read's handles name. */
export async function readDWGDocument(
  input: Uint8Array | AsyncIterable<Uint8Array>,
  options: ReadOptions = {},
  limits: DwgReadLimits = DWG_READ_LIMITS,
  decodePage?: StoredPageDecoder,
  objectReader?: ObjectReader,
  decodeContainer?: ContainerDecoder,
): Promise<DocumentRead> {
  // A plain view of the bytes, so that nothing the read does can reach the caller's: the `slice` of
  // a subclass of `Uint8Array` may share its memory.
  const file =
    input instanceof Uint8Array
      ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
      : await whole(input);

  return reading(file, options, limits, decodePage, objectReader, decodeContainer);
}

/** `readDWGDocument` of bytes held whole, read in the caller's turn. */
export function readDWGBytes(
  input: Uint8Array,
  options: ReadOptions = {},
  limits: DwgReadLimits = DWG_READ_LIMITS,
  decodePage?: StoredPageDecoder,
  objectReader?: ObjectReader,
  decodeContainer?: ContainerDecoder,
): DocumentRead {
  return reading(
    new Uint8Array(input.buffer, input.byteOffset, input.byteLength),
    options,
    limits,
    decodePage,
    objectReader,
    decodeContainer,
  );
}

/** The most bytes a read takes from a stream: 1 GB, the largest file the tsdraft command reads. */
const MOST_STREAMED = 2 ** 30;

async function whole(chunks: AsyncIterable<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let length = 0;

  for await (const chunk of chunks) {
    length += chunk.length;

    if (length > MOST_STREAMED)
      throw new ReadError("the file is larger than 1 GB, which no read takes");
    parts.push(chunk);
  }

  const out = new Uint8Array(length);
  let at = 0;

  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }

  return out;
}

/** A read of a DWG and its document. */
export interface DocumentRead {
  readonly read: DrawingRead;
  readonly document: DwgDocument;
  /** The units of the read's `DecodeBudget` that decoding spent. */
  readonly decoded: number;
}

/** The order a space draws its entities in, where a sort table gives one. */
interface DrawOrder {
  drawOrder?: string[];
}

/** The fields of the drawing's texts, and the count of those not read, by why. */
interface FieldsRead {
  fields: ReadField[];
  otherFields: Record<string, number>;
}

/**
 * Read all four XYZ corners only when the stated data length and trailing byte end the record, the
 * data starts with `OLE_MARK`, and all twelve coordinates are within `OLE_MOST`. As in `readDXF`,
 * return undefined otherwise.
 */
function oleCorners(d: DecodedObject): number[][] | undefined {
  const length = d.rec?.dataLength;
  const l = d.layout;

  if (!isNumber(length) || !Number.isInteger(length) || length < OLE_HEAD || l === undefined)
    return undefined;
  const stop = l.dataEnd + 8 * (length + 1);

  if (leftOver(l, stop) !== undefined) return undefined;
  const r = new BitReader(d.raw.reader.data, l.dataEnd, stop);

  if (r.rs() !== OLE_MARK) return undefined;
  const corners = [0, 1, 2, 3].map(() => [r.rd(), r.rd(), r.rd()]);

  return corners.flat().every((n) => Math.abs(n) <= OLE_MOST) ? corners : undefined;
}

/** What a kind left out of the read is counted as, where it is not read in the plane. */
function unreadKind(kind: string): string {
  switch (kind) {
    case "DIMENSION":
      return "DIMENSION of another kind";
    case "POLYLINE":
      return "POLYLINE in 3D";
    default:
      return kind;
  }
}

/** The longest text round-trip data restores, past the most an MTEXT holds by far. */
const MOST_RESTORED_TEXT = 1 << 20;

/** The first type number a class takes. */
const FIRST_CLASS = 500;

/** The kinds whose extension dictionary holds round-trip data that names records to leave out. */
const ROUND_TRIP_OWNERS = new Set(["ATTRIB", "ATTDEF", "MTEXT"]);

/** The kinds a paragraph attribute's round-trip data names: its further lines and an underline. */
const PARAGRAPH_LINES = ["ATTRIB", "ATTDEF", "LINE"];

/** A number by a format's version code. */
interface FormatNumbers {
  readonly [code: string]: number;
}

/** The number of each format `readDWG` reads, by its version code. */
const FORMATS: FormatNumbers = {
  AC1015: R2000,
  AC1018: R2004,
  AC1021: R2007,
  AC1024: R2010,
  AC1027: R2013,
  AC1032: R2018,
};

const VERSION_CODES: Readonly<Record<number, string>> = Object.fromEntries(
  Object.entries(FORMATS).map(([code, number]) => [number, code]),
);

/**
 * Before R2007 the header gives the code page at 0x13 (spec 3.2.5). Decode as ANSI_1252, then
 * expand `\U+XXXX` in one pass, dropping `\U+0000`. Expand `\M+NXXXX` afterwards as in later
 * formats.
 */
function decoderOf(codePage: number, unknown: () => void): (bytes: Uint8Array) => string {
  const decoder = new TextDecoder("windows-1252");

  return (bytes) => {
    if (codePage !== 30 && bytes.some((b) => b >= 0x80)) unknown();
    const text = decoder.decode(bytes);

    return text.includes("\\") ? unicodeEscapes(text) : text;
  };
}

const unicodeEscapes = (text: string): string =>
  text.replace(
    /\\[Uu]\+(D[89AB][0-9A-Fa-f]{2})\\[Uu]\+(D[C-F][0-9A-Fa-f]{2})|\\[Uu]\+([0-9A-Fa-f]{4})/gi,
    (_whole, high?: string, low?: string, hex?: string) => {
      if (high !== undefined)
        return String.fromCharCode(Number.parseInt(high, 16), Number.parseInt(low!, 16));
      const code = Number.parseInt(hex!, 16);

      if (code === 0) return "";

      return code >= 0xd800 && code <= 0xdfff ? "\ufffd" : String.fromCharCode(code);
    },
  );

/** The sections a read decodes besides the objects and their map. */
const READ_SECTIONS = new Set(["AcDb:Header", "AcDb:Classes", "AcDb:Template"]);

/** The sections a read cannot do without: every object is in one, and the map finds them. */
function sound(container: Container, name: string): Uint8Array {
  const s = container.sections.find((x) => x.name === name);

  if (!s) throw new ReadError(`the file has no section ${name}`);

  if (s.problem !== undefined)
    throw new ReadError(`the section ${name} cannot be read: ${s.problem}`);

  return s.data;
}

function reading(
  file: Uint8Array,
  options: ReadOptions,
  limits: DwgReadLimits,
  decodePage?: StoredPageDecoder,
  objectReader?: ObjectReader,
  decodeContainer?: ContainerDecoder,
): DocumentRead {
  const version = String.fromCharCode(...file.subarray(0, 6));
  const number = FORMATS[version];

  if (number === undefined)
    throw new ReadError(
      `the file is a DWG of version ${JSON.stringify(version)}, and readDWG reads the formats of 2000 to 2018: AC1015, AC1018, AC1021, AC1024, AC1027 and AC1032`,
    );

  const unread = {
    entities: map<number>(),
    objects: map<number>(),
    malformed: map<number>(),
  };

  // Only code page 30 (ANSI_1252) is supported. Use it as a fallback and count each text with
  // non-ASCII bytes on another page.
  const codePage = file[0x13]! | (file[0x14]! << 8);

  const format: SectionFormat = {
    version: number,
    maintenance: file[0x0b]!,
    ...(number < R2007 && {
      decode8: decoderOf(codePage, () =>
        add(unread.malformed, `text in code page ${codePage}, read as ANSI_1252`),
      ),
      codePage,
    }),
  };

  const sha256 = objectReader?.sha256?.(file) ?? hashBytes(file);

  const container =
    number < R2004
      ? readContainer2000(file)
      : number === R2007
        ? readContainer2007(file, limits.container)
        : (decodeContainer?.(file, limits.container) ??
          readContainer(file, limits.container, decodePage));

  const budget = decodeBudgetOf(file.length, limits.decoded);

  const objects = sound(container, "AcDb:AcDbObjects");
  const objectMap = sound(container, "AcDb:Handles");

  if (number >= R2004 && (objects.length < 4 || objects[0] !== 0xca || objects[1] !== 0x0d))
    throw new ReadError("the section AcDb:AcDbObjects does not start as one does");

  for (const s of container.sections) {
    // A section the read does not use, such as `AcDb:FileDepList`, whose pages a file with xrefs
    // holds encrypted, is only copied; the document keeps its stored pages.
    if (s.problem !== undefined && READ_SECTIONS.has(s.name))
      add(unread.malformed, `the section ${s.name}, which cannot be read`);

    for (const p of s.pages)
      if (!p.dataChecksumOk || !p.headerChecksumOk)
        add(unread.malformed, "a page whose checksum does not match");
  }

  if (!container.headerCrcOk) add(unread.malformed, "the file header, whose CRC does not match");

  if (!container.pageMapPage.checksumOk)
    add(unread.malformed, "the page map, whose checksum does not match");

  if (!container.sectionMapPage.checksumOk)
    add(unread.malformed, "the section map, whose checksum does not match");

  const part = <T>(name: string, read: (data: Uint8Array) => T): T | undefined => {
    const s = container.sections.find((x) => x.name === name);

    if (!s || s.problem !== undefined) return undefined;

    try {
      return read(s.data);
    } catch (e) {
      if (!(e instanceof Malformed)) throw e;
      add(unread.malformed, `the section ${name}, which cannot be read`);

      return undefined;
    }
  };

  const crc = <T extends { crcOk: boolean }>(name: string, read: T): T => {
    if (!read.crcOk) add(unread.malformed, `the section ${name}, whose CRC does not match`);

    return read;
  };

  const vars =
    part("AcDb:Header", (data) => crc("AcDb:Header", readHeader(data, format, budget)).vars) ?? {};

  const classList =
    part(
      "AcDb:Classes",
      (data) => crc("AcDb:Classes", readClasses(data, format, budget)).classes,
    ) ?? [];

  const measurement = part("AcDb:Template", readMeasurement);
  const classes = new Map<number, ClassInfo>();

  for (const k of classList) {
    const n = fieldOf.number(k, "classNumber");

    // A class numbers the type of its objects from 500, and a type below is a fixed one (spec
    // 10.2), which no class may take.
    if (n === undefined || !Number.isInteger(n) || n < FIRST_CLASS) {
      add(unread.malformed, "a class whose number is not that of a class");
      continue;
    }

    classes.set(n, { name: String(k.dxfName), entity: k.itemClassId === 0x1f2 });
  }

  const handleOf = (name: string): number => fieldOf.handle(vars, name)?.value ?? 0;

  let document: DwgDocument;

  try {
    document = buildDocument(
      file,
      container,
      objects,
      objectMap,
      classes,
      {
        refs: headerReferences(vars),
        paperSpace: handleOf("paperSpaceBlock"),
        modelSpace: handleOf("modelSpaceBlock"),
      },
      limits.objects,
      limits.references,
      format,
      budget,
      objectReader,
    );
  } catch (e) {
    if (!(e instanceof Malformed)) throw e;
    throw new ReadError(`the object map cannot be read: ${e.message}`);
  }

  if (document.mapCrcBad > 0)
    add(unread.malformed, "a part of the object map whose CRC does not match", document.mapCrcBad);

  if (document.referencesPast > 0)
    add(unread.malformed, "an object whose references are past the limit", document.referencesPast);
  let kept: PartKept | undefined;

  if (options.geometry === true && options.only !== undefined) {
    // The layouts and the blocks first, from a read without geometry, which leaves the document
    // as it found it and counts into a copy of what is counted so far.
    const held = [
      document.places.slice(),
      document.ranks.slice(),
      document.owners.slice(),
    ] as const;

    const first = new DwgReader(
      document,
      classes,
      vars,
      options.blocks === undefined ? {} : { blocks: options.blocks },
      limits,
      structuredClone(unread),
      budget,
      objectReader,
    );

    const firstRead = first.read(sha256, file.length, measurement, true);
    // A text's fields reach as far as their names only in a read that gives them.

    const filter = partFilter(
      firstRead,
      options.only,
      options.fieldText === true ? first.fieldReach() : undefined,
    );

    document.places.set(held[0]);
    document.ranks.set(held[1]);
    document.owners.set(held[2]);
    const papers = new Set<number>();

    for (const [name, space] of first.layoutSpaces) if (filter.keepsLayout(name)) papers.add(space);
    kept = { filter, papers };
  }

  const reader = new DwgReader(
    document,
    classes,
    vars,
    options,
    limits,
    unread,
    budget,
    objectReader,
    kept,
  );

  const read = reader.read(sha256, file.length, measurement);

  if (budget.refused > 0)
    add(unread.malformed, "a list longer than the read may build", budget.refused);

  return { read, document, decoded: budget.units - budget.left };
}

/** The kinds of which a read without geometry needs only the fields every entity has. */
const LINEWORK: ReadonlySet<string> = new Set(["LINE", "LWPOLYLINE", "HATCH", "ARC", "CIRCLE"]);

/** A field's string the reader does not hold: longer than `FIELD_STRING`, or past `FIELD_CHARS`. */
const TOO_LONG = Symbol("too long");
const SPENT = Symbol("spent");

type FieldString = string | typeof TOO_LONG | typeof SPENT;

/** A FIELD object as the reader holds it. */
interface FieldObject {
  readonly evaluator: string;
  readonly code: string | typeof TOO_LONG;
  /** Its saved value, held only in a read that gives the text of fields. */
  readonly value: FieldString;
  readonly evaluation?: number;
  /** True for a field a picture may work out, as `workedKind` says. */
  readonly worked: boolean;
  readonly children: number[];
}

/** The text of an `MTEXT` made of fields, as the read gives it in `fieldText`. */
interface FieldText {
  readonly template: string;
  readonly parts: readonly {
    readonly code: string;
    readonly value: string;
    readonly evaluation: number;
  }[];
}

/** What the reader finds of the text of an `MTEXT`'s fields, and the work it took. */
interface FieldTextFound {
  /** None where it shows none, `"not kept"` where the reader cannot keep it. */
  readonly text: FieldText | "not kept" | undefined;
  readonly work: number;
  /** True where `FIELD_CHARS` ran out first. */
  readonly spent?: boolean;
}

/** Gives an `MTEXT` the reader made the text of its fields, before the read is given out. */
function setFieldText(e: ReadMtext, text: FieldText | "not kept"): void {
  // SAFETY: the reader made the entity, and finishes it here before the read is given out.
  (e as { fieldText?: FieldText | "not kept" }).fieldText = text;
}

/** A layout's plot scale, paper units for each unit of its paper space, where it has one. */
function plotScaleOf(
  paper: number | undefined,
  drawing: number | undefined,
): { plotScale?: number } {
  const scale = paper !== undefined && drawing !== undefined && drawing > 0 ? paper / drawing : NaN;

  return Number.isFinite(scale) ? { plotScale: scale } : {};
}

/** A handle's value as the header holds it, as hexadecimal digits in capitals. */
function handleValue(value: Value | undefined): string | undefined {
  return isHandle(value) ? hex(value.value) : undefined;
}

/** A dimension style as it is read, before the records it names by handle are named. */
type DimensionStyleDraft = ReadDimensionStyle & {
  textStyleHandle?: number;
  arrowheadHandle?: number;
  firstArrowheadHandle?: number;
  secondArrowheadHandle?: number;
  linetypeHandle?: number;
};

/** A color as group 62 holds an index: 0 ByBlock, 256 ByLayer. Undefined for a true color. */
function dimensionColor(color: ReadColor | undefined): number | undefined {
  if (color === undefined || color.trueColor !== undefined) return undefined;

  return color.color ?? 256;
}

/** A field of the read model that holds a number, where the record holds a finite one. */
function finite<K extends string>(key: K, value: Value | undefined): Partial<Record<K, number>> {
  const held: Partial<Record<K, number>> = {};

  if (isNumber(value) && Number.isFinite(value)) held[key] = value;

  return held;
}

/**
 * The roots of a multileader's context, copied, with each line's color from the round-trip data
 * before R2010: each part `Leaderline` and a number, by the line's index (91), its color (92). From
 * R2010 the record holds each line's color, and a part left from an older save is stale.
 */
export function rootsColored(
  context: Rec,
  lines: readonly (readonly XrecordGroup[])[],
  version: number,
): Rec[] {
  // A line by the index it holds, which is the multileader's own across its roots.
  const byLine = new Map<Value | undefined, Rec>();

  const roots = (fieldOf.records(context, "roots") ?? []).map((root): Rec => {
    const copied = (fieldOf.records(root, "lines") ?? []).map((line) => {
      const copy = { ...line };
      byLine.set(copy.index, copy);

      return copy;
    });

    return { ...root, lines: copied };
  });

  if (version >= R2010) return roots;

  for (const groups of lines) {
    const index = groups.find((g) => g.code === 91)?.value;
    const color = groups.find((g) => g.code === 92)?.value;
    const line = isNumber(index) ? byLine.get(index) : undefined;

    if (line && isNumber(color)) line.color = { index: 0, rgb: color, flags: 0 };
  }

  return roots;
}

/**
 * Recover multileader data in older formats by DXF group code. `ROUNDTRIP_MLCONTEXT` holds content
 * direction (272), left and right attachments (174, 175), top and bottom attachments (273, 274)
 * and each root index (91) with its landing (40). `ACAD_ROUNDTRIP_2010_MLEADER` holds direction
 * (272), left and right attachments (173, 174), dogleg length (41) and top and bottom attachments
 * (273, 274). A numbered `Leaderline` gives an index (91) and a color override (92). From R2010
 * the record itself supplies directions and line colors. Ignore stale overrides for these.
 */
export function leaderRestored(
  rec: Rec,
  parts: ReadonlyMap<string, readonly XrecordGroup[]>,
  version: number,
): Rec {
  const content = parts.get("ROUNDTRIP_MLCONTEXT");
  const leader = parts.get("ACAD_ROUNDTRIP_2010_MLEADER");
  const lines = [...parts].flatMap(([name, g]) => (/^Leaderline\d+$/.test(name) ? [g] : []));

  if (!content && !leader && lines.length === 0) return rec;
  const context = { ...fieldOf.record(rec, "context")! };
  const roots = rootsColored(context, lines, version);

  // A root by the index it holds, or failing that by its place.
  const byIndex = new Map(roots.map((r, k) => [r.index, k] as const));
  let root: Rec | undefined;
  let direction: number | undefined;

  for (const { code, value } of content ?? []) {
    if (!isNumber(value)) continue;

    if (code === 91) root = roots[byIndex.get(value) ?? value];
    else if (root && code === 40) root.landing = value;
    else if (!root && code === 272 && version < R2010) direction = value;
    else if (!root && code === 174) context.leftAttachment = value;
    else if (!root && code === 175) context.rightAttachment = value;
    else if (!root && code === 273) context.topAttachment = value;
    else if (!root && code === 274) context.bottomAttachment = value;
  }

  if (direction !== undefined) for (const r of roots) r.attachmentDirection = direction;
  context.roots = roots;
  const out: Rec = { ...rec, context };

  for (const { code, value } of leader ?? []) {
    if (!isNumber(value) || (code === 272 && version >= R2010)) continue;

    const field = {
      272: "attachmentDirection",
      173: "leftAttachment",
      174: "rightAttachment",
      41: "doglegLength",
      273: "topAttachment",
      274: "bottomAttachment",
    }[code];

    if (field) out[field] = value;
  }

  return out;
}

/** A DXF name by a type number. */
interface KindNames {
  readonly [type: number]: string;
}

/** The DXF name of each fixed type (spec 20.3, and the DXF Reference's names). */
export const FIXED_KINDS: KindNames = {
  0x01: "TEXT",
  0x02: "ATTRIB",
  0x03: "ATTDEF",
  0x04: "BLOCK",
  0x05: "ENDBLK",
  0x06: "SEQEND",
  0x07: "INSERT",
  0x08: "INSERT",
  0x0a: "VERTEX",
  0x0b: "VERTEX",
  0x0c: "VERTEX",
  0x0d: "VERTEX",
  0x0e: "VERTEX",
  0x0f: "POLYLINE",
  0x10: "POLYLINE",
  0x11: "ARC",
  0x12: "CIRCLE",
  0x13: "LINE",
  0x14: "DIMENSION",
  0x15: "DIMENSION",
  0x16: "DIMENSION",
  0x17: "DIMENSION",
  0x18: "DIMENSION",
  0x19: "DIMENSION",
  0x1a: "DIMENSION",
  0x1b: "POINT",
  0x1c: "3DFACE",
  0x1d: "POLYLINE",
  0x1e: "POLYLINE",
  0x1f: "SOLID",
  0x20: "TRACE",
  0x21: "SHAPE",
  0x22: "VIEWPORT",
  0x23: "ELLIPSE",
  0x24: "SPLINE",
  0x25: "REGION",
  0x26: "3DSOLID",
  0x27: "BODY",
  0x28: "RAY",
  0x29: "XLINE",
  0x2a: "DICTIONARY",
  0x2b: "OLEFRAME",
  0x2c: "MTEXT",
  0x2d: "LEADER",
  0x2e: "TOLERANCE",
  0x2f: "MLINE",
  0x30: "BLOCK_CONTROL",
  0x31: "BLOCK_RECORD",
  0x32: "LAYER_CONTROL",
  0x33: "LAYER",
  0x34: "STYLE_CONTROL",
  0x35: "STYLE",
  0x38: "LTYPE_CONTROL",
  0x39: "LTYPE",
  0x3c: "VIEW_CONTROL",
  0x3d: "VIEW",
  0x3e: "UCS_CONTROL",
  0x3f: "UCS",
  0x40: "VPORT_CONTROL",
  0x41: "VPORT",
  0x42: "APPID_CONTROL",
  0x43: "APPID",
  0x44: "DIMSTYLE_CONTROL",
  0x45: "DIMSTYLE",
  0x46: "VP_ENT_HDR_CONTROL",
  0x47: "VP_ENT_HDR",
  0x48: "GROUP",
  0x49: "MLINESTYLE",
  0x4a: "OLE2FRAME",
  0x4b: "DUMMY",
  0x4c: "LONG_TRANSACTION",
  0x4d: "LWPOLYLINE",
  0x4e: "HATCH",
  0x4f: "XRECORD",
  0x50: "ACDBPLACEHOLDER",
  0x51: "VBA_PROJECT",
  0x52: "LAYOUT",
  0x1f2: "ACAD_PROXY_ENTITY",
  0x1f3: "ACAD_PROXY_OBJECT",
};

/** The table objects and records the model reads or keeps no part of. */
const TABLE_HOUSEKEEPING = new Set([
  "BLOCK_CONTROL",
  "LAYER_CONTROL",
  "STYLE_CONTROL",
  "LTYPE_CONTROL",
  "VIEW_CONTROL",
  "VIEW",
  "UCS_CONTROL",
  "UCS",
  "VPORT_CONTROL",
  "VPORT",
  "APPID_CONTROL",
  "APPID",
  "DIMSTYLE_CONTROL",
  "VP_ENT_HDR_CONTROL",
  "VP_ENT_HDR",
  "DICTIONARY",
  "BLOCK",
  "ENDBLK",
  "SEQEND",
  "DUMMY",
  "LONG_TRANSACTION",
]);

/** A dimension's start, which every kind shares, and its style: enough for a space's census. */
const DIMENSION_START: readonly Field[] = [
  ...DIMENSION_LINEAR_FIELDS.slice(
    0,
    DIMENSION_LINEAR_FIELDS.findIndex((field) => field.name === "firstPoint"),
  ),
  f("style", "H"),
];

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

interface LayerRow extends Mutable<ReadLayerCensus> {
  kinds: Record<string, number>;
  lineweights: Record<string, number>;
}

class Census {
  readonly layers: Record<string, LayerRow> = map();
  readonly texts: ReadCensusText[] = [];
  readonly dimensions: ReadCensusDimension[] = [];
  readonly inserts: ReadCensusInsert[] = [];
  readonly counts = { texts: 0, dimensions: 0, inserts: 0 };
  capped = false;
  readonly #limit: number;

  constructor(limit: number) {
    this.#limit = limit;
  }

  count(
    kind: string,
    layer: string,
    pen: { color: boolean; linetype: boolean; lineweight?: number },
  ): void {
    let row = this.layers[layer];

    if (!row) {
      row = {
        kinds: map(),
        ownColor: 0,
        ownLinetype: 0,
        ownLineweight: 0,
        lineweights: map(),
      };
      this.layers[layer] = row;
    }

    add(row.kinds, kind);

    if (pen.color) row.ownColor++;

    if (pen.linetype) row.ownLinetype++;

    if (pen.lineweight !== undefined) {
      row.ownLineweight++;
      add(row.lineweights, String(pen.lineweight));
    }
  }

  list<T>(items: T[], kind: keyof Census["counts"], item: () => T): void {
    this.counts[kind]++;

    if (items.length < this.#limit) items.push(item());
    else this.capped = true;
  }

  done(): ReadCensus {
    return {
      layers: this.layers,
      texts: this.texts,
      dimensions: this.dimensions,
      inserts: this.inserts,
      counts: this.counts,
      capped: this.capped,
    };
  }
}

/** Where the entities a reading keeps go: a block's definition, or a space read with geometry. */
interface Target {
  entities: ReadEntity[];
  other: Record<string, number>;
  /** True for a block, whose items count against `blockItems`. */
  block: boolean;
  /** True for a block `ReadOptions.blocks` names, which keeps its items in a room of its own. */
  ownRoom?: boolean;
  /**
   * The sort handle of each entity its sort table maps, by the entity's key, where its record's
   * extension dictionary names a table that reads.
   */
  sorts?: ReadonlyMap<number, bigint>;
}

interface Space extends Target {
  /** The handle of its block's record. */
  handle: number;
  census: Census;
  /** Its viewports. */
  viewports: ReadViewport[];
  /**
   * The handle of its layout's own view of its paper: its first viewport,
   * where every record it lists before that one reads as a kind, and `null` where one does not, so
   * that which is its own cannot be told. Undefined until its list is walked.
   */
  own: string | null | undefined;
  inserts: ReadInsert[];
  /** What it draws of a kind the reader does not read, in the order of the file. */
  unread: ReadUnreadEntity[];
}

interface BlockDraft extends Target {
  handle: string;
  name: string;
  base: Point;
  anonymous: boolean;
  stateOf?: string;
  attributeDefinitions: ReadAttributeDefinition[];
}

interface PendingMtext {
  handle: string;
  dictionary: number;
  at: Point;
  height: number;
  width: number;
  layer: string;
  space: number | undefined;
  block: string | undefined;
}

interface LayoutDraft {
  /** Its record in the document. */
  index: number;
  handle: string;
  name: string;
  tab: number;
  blockRecord: number | undefined;
  media?: string;
  plotter?: string;
  paperSize?: readonly [number, number];
  paperUnits?: number;
  plotScale?: number;
  plotStyleTable?: string;
  plotRotation: number;
}

/** What a read with `only` keeps: the filter of model space, and the paper spaces by their records. */
interface PartKept {
  readonly filter: PartFilter;
  readonly papers: ReadonlySet<number>;
}

/** A color of a book: its true color as 0xRRGGBB, its book and its name. */
interface ColorBook {
  readonly rgb: number;
  readonly book: string;
  readonly name: string;
}

/** An image definition as read, and its entry in `images` when the dictionary of them lists it. */
interface ImageFile {
  path: string;
  pixels: Point;
  loaded: boolean;
  listed?: Mutable<ReadImageDefinition>;
}

/** A PDF definition as read, and its name where the dictionary of them lists it. */
interface UnderlayPage {
  path: string;
  page: string;
  name?: string;
}

const MODEL = "*MODEL_SPACE";

/**
 * Invisible entities (spec 20.4.1, DXF group 60) include those belonging to inactive states of a
 * dynamic block.
 */
const hidden = (rec: Rec): boolean => rec.invisible === 1;

/**
 * The items of extended data that may hold an override's value, by how its field is held: a short
 * (1070) or a real (1040), a string (1000), or a handle (1005).
 */
const OVERRIDE_ITEMS: Readonly<Record<DimensionStyleHeld, readonly number[]>> = {
  number: [70, 40],
  string: [0],
  "text style": [5],
  block: [5],
  linetype: [5],
};

class DwgReader {
  readonly #doc: DwgDocument;
  readonly #classes: ReadonlyMap<number, ClassInfo>;
  readonly #classNames: ReadonlyMap<number, string>;
  readonly #vars: Rec;
  readonly #geometry: boolean;
  readonly #limits: DwgReadLimits;
  /** What decoding the records may still build. */
  readonly #budget: DecodeBudget;
  readonly #objectReader: ObjectReader | undefined;
  /** With `only`: what model space keeps, and the paper spaces kept, by their records' handles. */
  readonly #part: PartKept | undefined;
  /** Each layout's paper space, by the handle of its record, keyed by its name. */
  readonly layoutSpaces = new Map<string, number>();
  readonly #unread: {
    entities: Record<string, number>;
    objects: Record<string, number>;
    malformed: Record<string, number>;
  };
  /** Each record decoded so far, so that none is decoded twice. */
  readonly #seen: Uint8Array;

  readonly layers: ReadLayer[] = [];
  readonly linetypes: ReadLinetype[] = [];
  readonly textStyles: ReadTextStyle[] = [];
  readonly dimensionStyles: ReadDimensionStyle[] = [];
  readonly leaderStyles: ReadLeaderStyle[] = [];
  #edits: ReadEditRecord[] = [];
  readonly #leaderStyleDrafts: {
    readonly textStyleHandle: number | undefined;
    readonly arrowheadHandle: number | undefined;
    readonly style: ReadLeaderStyle;
  }[] = [];
  readonly blocks: BlockDraft[] = [];
  readonly xrefs: ReadXref[] = [];
  readonly layouts: LayoutDraft[] = [];
  readonly mtexts: PendingMtext[] = [];
  /** The definitions the dictionary of images lists, in its order. */
  readonly images: Mutable<ReadImageDefinition>[] = [];
  /** Each image definition read, by its handle. */
  readonly #imageFiles = new Map<number, ImageFile>();
  readonly #colorBooks = new Map<number, ColorBook | undefined>();
  /** The PDF definitions the dictionary of them lists, by handle in its order. */
  readonly #underlaysListed: number[] = [];
  /** Each PDF definition read, by its handle. */
  readonly #underlayPages = new Map<number, UnderlayPage>();
  /** How many underlays name each handle as their definition. */
  readonly #underlayUses = new Map<number, number>();
  /** Each record's name, by handle, for the tables entities name. */
  readonly #layerNames = new Map<number, string>();
  readonly #linetypeNames = new Map<number, string>();
  readonly #styleNames = new Map<number, string>();
  readonly #dimstyleNames = new Map<number, string>();
  readonly #blockNames = new Map<number, string>();
  readonly #appNames = new Map<number, string>();
  readonly #leaderStyles = new Map<number, string>();
  readonly #tableStyleNames = new Map<number, string>();
  /** The table styles the dictionary of them lists, in its order. */
  readonly tableStyles: ReadTableStyle[] = [];
  readonly #xrecords = new Map<number, XrecordGroup[]>();
  /** The XRECORDs of round-trip data a record has restored from. */
  readonly #claimed = new Set<number>();
  #stylesByName: Map<string, number> | undefined;
  /**
   * The records a format before R2018 adds for what a newer one holds in one record, which the
   * read leaves out: the single-line copies of the further lines of paragraph attributes, and the
   * MTEXT of each further column of paragraph text.
   */
  readonly #paragraphLines = new Set<number>();
  /** The table styles of the layout before R2010, by handle, which a table's rows go by. */
  readonly #oldStyles = new Map<number, Rec>();
  /** The further columns of MTEXT before R2018, each read into the first MTEXT that lists it. */
  readonly #columnsTaken = new Set<number>();
  /** The length of an old leader's hook line in each dimension style, by its handle. */
  readonly #hookLengths = new Map<number, number>();
  /**
   * The multileaders kept with names to charge, or block labels keyed by handle until the blocks
   * are read.
   */
  readonly #labelled: { entity: ReadMultileader; target: Target }[] = [];
  /** The tables kept with a style's name to charge, and its cost. */
  readonly #styledTables: { entity: ReadEntity; target: Target; cost: number }[] = [];
  /** The dimensions and leaders kept whose overrides name records by handle, until they are charged. */
  readonly #named: {
    entity: { overrides?: ReadDimensionStyleOverrides };
    named: ReadDimensionStyleOverrides;
    target: Target;
  }[] = [];
  /** The dimension styles as the table holds them, before the blocks their arrowheads name are read. */
  #dimensionStylesRead: DimensionStyleDraft[] = [];
  /** The spaces, by the handle of their block's record. */
  readonly #spaces = new Map<number, Space>();
  #model: Space | undefined;
  #activeView: Omit<ReadView, "layout"> | undefined;
  #blockItems = 0;
  #geometryItems = 0;
  /** The blocks `ReadOptions.blocks` names, and the items they keep in their own room. */
  readonly #ownBlocks: ReadonlySet<string>;
  #ownItems = 0;
  #fieldsPast = 0;
  /** The names that key a dictionary's entries, by the dictionary's handle. */
  readonly #dictionaries = new Map<number, Map<string, number>>();
  readonly #fields = new Map<number, FieldObject>();
  /** Each `MTEXT` kept with an extension dictionary, which may show fields. */
  readonly #fieldMtexts: { readonly entity: ReadMtext; readonly dictionary: number }[] = [];
  /** The characters of saved values and texts of fields left to hold, of `FIELD_CHARS`. */
  #fieldChars = FIELD_CHARS;
  /** Whether a kept `MTEXT` is given its `fieldText`: only when the options ask for it. */
  readonly #fieldText: boolean;
  readonly #olePictures: OlePictures | undefined;
  /** Each insert kept with an extension dictionary, which may hold its clip. */
  readonly #clipped: { insert: { clip?: ReadInsert["clip"] }; dictionary: number }[] = [];
  /** The outline of each spatial filter decoded, or undefined for one that clips nothing. */
  readonly #spatialFilters = new Map<number, Point[] | undefined>();

  readonly #names: Names = {
    layer: (h) => (h === undefined ? "0" : (this.#layerNames.get(h) ?? hex(h))),
    linetype: (h) => (h === undefined ? undefined : (this.#linetypeNames.get(h) ?? hex(h))),
    textStyle: (h) => (h === undefined ? "Standard" : (this.#styleNames.get(h) ?? "Standard")),
    dimensionStyle: (h) =>
      h === undefined ? "Standard" : (this.#dimstyleNames.get(h) ?? "Standard"),
    block: (h) => (h === undefined ? "" : (this.#blockNames.get(h) ?? "")),
    leaderStyle: (h) => (h === undefined ? undefined : this.#leaderStyles.get(h)),
    hookLength: (h) => (h === undefined ? undefined : this.#hookLengths.get(h)) ?? 0.18,
    imagePath: (h) => this.#imageFile(h)?.path,
    underlayPage: (h) => this.#underlayPage(h),
    tableStyle: (h) => (h === undefined ? undefined : this.#tableStyleNames.get(h)),
    colorBook: (h) => this.#colorBook(h),
    mark: (rec) => {
      if ((fieldOf.eed(rec, "eed") ?? []).length === 0) return undefined;
      const items = this.#extended(rec, MARK_APP);

      return items.length === 0 ? undefined : markOf(items.map((x) => x.value));
    },
    overrides: (rec) => {
      if ((fieldOf.eed(rec, "eed") ?? []).length === 0) return undefined;

      return this.#overrides(this.#extended(rec, "ACAD"));
    },
    linetypeNamed: (h) => (h === undefined ? undefined : this.#linetypeNames.get(h)),
  };

  constructor(
    doc: DwgDocument,
    classes: ReadonlyMap<number, ClassInfo>,
    vars: Rec,
    options: ReadOptions,
    limits: DwgReadLimits,
    unread: DwgReader["unreadCounts"],
    budget: DecodeBudget,
    objectReader?: ObjectReader,
    part?: PartKept,
  ) {
    this.#doc = doc;
    this.#budget = budget;
    this.#objectReader = objectReader;
    this.#classes = classes;
    this.#classNames = doc.classNames;
    this.#vars = vars;
    this.#geometry = options.geometry === true;
    this.#fieldText = options.fieldText === true;

    if (this.#geometry && (options.olePictures === true || options.oleObjects === true))
      this.#olePictures = new OlePictures(options);
    this.#part = this.#geometry ? part : undefined;
    this.#limits = limits;
    this.#ownBlocks = ownBlocks(options.blocks);
    this.#unread = unread;
    this.#seen = new Uint8Array(doc.count);
  }

  declare unreadCounts: {
    entities: Record<string, number>;
    objects: Record<string, number>;
    malformed: Record<string, number>;
  };

  /** The DXF name of a record's kind. */
  #kind(i: number): string {
    const type = this.#doc.types[i]!;
    const k = this.#classes.get(type);

    if (k) return k.name.length > LONGEST_NAME ? "a class with a long name" : k.name;

    return FIXED_KINDS[type] ?? `type ${type}`;
  }

  #isEntity(i: number): boolean {
    const type = this.#doc.types[i]!;
    const k = this.#classes.get(type);

    return k ? k.entity : isEntityType(type);
  }

  #place(i: number, place: number): void {
    if (this.#doc.places[i] === PLACE.none || place === PLACE.unread) this.#doc.places[i] = place;
  }

  /** The record of a handle, when the document holds one that may be read. */
  #index(handle: number | undefined): number | undefined {
    if (handle === undefined) return undefined;

    return this.#doc.byHandle.get(handle);
  }

  /**
   * Counts a record the document found broken, under `unread.malformed`, and says whether it did.
   * Such a record is not decoded.
   */
  #flagged(i: number): boolean {
    const flags = this.#doc.flags[i]!;

    const problem =
      (flags & RECORD.broken) !== 0
        ? "an object whose record does not fit where the object map puts it"
        : (flags & RECORD.otherHandle) !== 0
          ? `${this.#kind(i)} whose record holds another handle than its entry`
          : (flags & RECORD.crc) !== 0
            ? `${this.#kind(i)} whose CRC does not match`
            : undefined;

    if (problem === undefined) return false;
    this.#seen[i] = 1;
    add(this.#unread.malformed, problem);
    this.#place(i, PLACE.unread);

    return true;
  }

  /**
   * Decodes a record once, with its layout or `fields`. Undefined for a record decoded before, or
   * one that does not read, which is counted under `unread.malformed` by kind.
   */
  #decode(i: number | undefined, fields?: readonly Field[], whole = true): Rec | undefined {
    return this.#decoded(i, fields, whole)?.rec;
  }

  /** `#decode`, with where the record's streams lie. */
  #decoded(
    i: number | undefined,
    fields?: readonly Field[],
    whole = true,
    common?: readonly Field[],
  ): DecodedObject | undefined {
    if (i === undefined || this.#seen[i]) return undefined;
    this.#seen[i] = 1;
    const doc = this.#doc;
    const kind = this.#kind(i);

    if (this.#flagged(i)) return undefined;

    const raw = readRawObject(
      doc.objects,
      { handle: doc.handles[i]!, offset: doc.offsets[i]! },
      doc.format,
    );

    const decoded = decodeObject(
      raw,
      this.#classNames,
      fields,
      whole,
      this.#budget,
      this.#objectReader,
      common,
    );

    if (decoded.problem !== undefined || !decoded.rec) {
      add(this.#unread.malformed, kind);
      this.#place(i, PLACE.unread);

      return undefined;
    }

    return decoded;
  }

  /** A record's fields read without counting it as read, or undefined where it does not read. */
  #peek(i: number): Rec | undefined {
    if ((this.#doc.flags[i]! & (RECORD.broken | RECORD.otherHandle | RECORD.crc)) !== 0)
      return undefined;
    const doc = this.#doc;

    const raw = readRawObject(
      doc.objects,
      { handle: doc.handles[i]!, offset: doc.offsets[i]! },
      doc.format,
    );

    const decoded = decodeObject(
      raw,
      this.#classNames,
      undefined,
      true,
      this.#budget,
      this.#objectReader,
    );

    return decoded.problem === undefined ? decoded.rec : undefined;
  }

  /** An entity's common fields, for a chain walk that must not depend on its kind's layout. */
  #peekCommon(i: number): Rec | undefined {
    if ((this.#doc.flags[i]! & (RECORD.broken | RECORD.otherHandle | RECORD.crc)) !== 0)
      return undefined;
    const doc = this.#doc;

    const raw = readRawObject(
      doc.objects,
      { handle: doc.handles[i]!, offset: doc.offsets[i]! },
      doc.format,
    );

    const decoded = decodeObject(
      raw,
      this.#classNames,
      ENTITY_COMMON,
      false,
      this.#budget,
      this.#objectReader,
    );

    return decoded.problem === undefined ? decoded.rec : undefined;
  }

  /**
   * The handles of an MTEXT's further columns, which its extended data of `ACAD` lists, where it
   * also holds the columns' settings that `#columnsRestored` reads them by.
   */
  #columnHandles(rec: Rec): number[] {
    const items = this.#extended(rec, "ACAD");
    const columns: number[] = [];

    if (!items.some((x) => x.code === 0 && x.value === "ACAD_MTEXT_COLUMN_INFO_BEGIN"))
      return columns;
    const begin = items.findIndex((x) => x.code === 0 && x.value === "ACAD_MTEXT_COLUMNS_BEGIN");

    for (let c = begin + 1; c > 0 && c < items.length; c++) {
      const item = items[c]!;

      if (item.code === 0) break;

      if (item.code === 5 && isNumber(item.value)) columns.push(item.value);
    }

    return columns;
  }

  #handleOf(name: string): number | undefined {
    const h = fieldOf.handle(this.#vars, name);

    return h && h.value !== 0 ? h.value : undefined;
  }

  /** The control object of a table: the header's, or the first of its type. */
  #control(variable: string, type: number): number | undefined {
    const byHeader = this.#index(this.#handleOf(variable));

    if (byHeader !== undefined && this.#doc.types[byHeader] === type) return byHeader;
    const types = this.#doc.types;

    for (let i = 0; i < this.#doc.count; i++)
      if (types[i] === type && (this.#doc.flags[i]! & RECORD.replaced) === 0) return i;

    return undefined;
  }

  /**
   * Each record a table lists, once: those of the fields `before` names, then its counted records
   * in their order, then those of `after`.
   */
  #entries(
    variable: string,
    controlType: number,
    recordType: number,
    before: readonly string[] = [],
    after: readonly string[] = [],
  ): { i: number; rec: Rec }[] {
    const c = this.#control(variable, controlType);
    const control = this.#decode(c);

    if (c === undefined || !control) return [];
    this.#place(c, PLACE.housekeeping);
    const own = this.#doc.handles[c]!;
    const out: { i: number; rec: Rec }[] = [];

    const fixed = (names: readonly string[]): number[] =>
      names.flatMap((name) => target(control, name, own) ?? []);

    const handles = [...fixed(before), ...targets(control, "entries", own), ...fixed(after)];
    handles.forEach((h, rank) => {
      const i = this.#index(h);

      if (i === undefined || this.#seen[i]) return;

      if (this.#doc.types[i] !== recordType) return;
      this.#doc.ranks[i] = rank;
      const rec = this.#decode(i);

      if (rec) out.push({ i, rec });
    });

    return out;
  }

  /**
   * The items of an application's extended data, its code less 1000 and its value: a text, a short,
   * a double, or for code 5 the key of the handle; 0 for the rest.
   */
  #extended(rec: Rec, app: string): { code: number; value: string | number }[] {
    const out: { code: number; value: string | number }[] = [];

    for (const { app: ref, data } of fieldOf.eed(rec, "eed") ?? []) {
      const name = this.#appNames.get(ref.value);

      if (name === undefined || name.toUpperCase() !== app.toUpperCase()) continue;
      const decode8 = this.#doc.format.decode8;
      let items: { code: number; at: number }[];

      try {
        items = extendedItems(data, decode8 !== undefined, this.#budget);
      } catch (e) {
        if (!(e instanceof Malformed)) throw e;
        continue;
      }

      for (const { code, at } of items) {
        if (code === 0 && decode8) {
          const text = decode8(Uint8Array.from(data.slice(at + 3, at + 3 + data[at]!)));
          out.push({ code, value: text.replace(/\0+$/, "") });
        } else if (code === 0) {
          const length = data[at]! | (data[at + 1]! << 8);
          let s = "";

          for (let k = 0; k < length; k++)
            s += String.fromCharCode(data[at + 2 + 2 * k]! | (data[at + 3 + 2 * k]! << 8));
          // A string may hold the zero that ends it, which its DXF does not.
          out.push({ code, value: s.replace(/\0+$/, "") });
        } else if (code === 70)
          out.push({
            code,
            value: ((data[at]! | (data[at + 1]! << 8)) << 16) >> 16,
          });
        else if (code >= 40 && code <= 42)
          out.push({
            code,
            value: new DataView(Uint8Array.from(data.slice(at, at + 8)).buffer).getFloat64(0, true),
          });
        else if (code === 2) out.push({ code, value: data[at] === 1 ? "}" : "{" });
        else if (code === 5) {
          let v = 0n;

          for (let k = 0; k < 8; k++) v = (v << 8n) | BigInt(data[at + k]!);
          // A handle past the reader's keys reads as "", which no caller takes for a handle, so
          // the items around it keep their places.
          out.push({ code, value: v < LIMIT ? keyOf(v) : "" });
        } else out.push({ code, value: 0 });
      }
    }

    return out;
  }

  /**
   * What a dimension or a leader sets of its dimension style: the pairs of its extended data of
   * `ACAD` between the braces after `DSTYLE`, each a group code in a short and its value in the
   * next item, as `readDXF` reads them. The list ends at its closing brace, even where a code has
   * no value, and at a value of another type than its field's, which leaves the pairs after it in
   * doubt. A value of a code the style's fields do not name is not kept, nor is a code for a field
   * an earlier code named. A handle is read as the name of the record it names, in `named`, and an
   * arrowhead's block of the null handle as `""`.
   */
  #overrides(items: readonly { code: number; value: string | number }[]): Overrides | undefined {
    let i = items.findIndex((x) => x.code === 0 && x.value === "DSTYLE");

    if (i < 0 || items[i + 1]?.code !== 2 || items[i + 1]?.value !== "{") return undefined;
    const values: Record<string, string | number> = {};
    const named: Record<string, string> = {};
    let handles = 0;
    const seen = new Set<string>();

    for (
      i += 2;
      i + 1 < items.length && items[i]!.code === 70 && items[i + 1]!.code !== 2;
      i += 2
    ) {
      const code = items[i]!.value;
      const { code: held, value } = items[i + 1]!;
      const entry = isNumber(code) ? DIMENSION_STYLE_CODES.get(code) : undefined;

      if (entry === undefined) continue;
      const [field, kind] = entry;

      // A value of another type may be a stray item, after which each pair is in doubt.
      if (!OVERRIDE_ITEMS[kind].includes(held)) break;

      if (seen.has(field)) continue;
      seen.add(field);

      if (kind === "number") {
        if (isNumber(value) && Number.isFinite(value)) values[field] = value;
      } else if (kind === "string") {
        if (isString(value)) values[field] = value;
      } else if (isNumber(value)) {
        handles++;

        const name =
          kind === "block"
            ? value === 0
              ? ""
              : this.#blockNames.get(value) || undefined
            : (kind === "linetype" ? this.#linetypeNames : this.#styleNames).get(value);

        if (name !== undefined) named[field] = name;
      }
    }

    return Object.keys(values).length > 0 || handles > 0 ? { values, named } : undefined;
  }

  /**
   * Before R2007, look up the dimension line's linetype in `ACAD_DSTYLE_DIM_LINETYPE` extended
   * data. A short with code 380 precedes the handle. These formats have no `DIMLTYPE`.
   */
  #dimensionLinetype(rec: Rec): number | undefined {
    if (this.#doc.format.version >= R2007 || (fieldOf.eed(rec, "eed") ?? []).length === 0)
      return undefined;
    const items = this.#extended(rec, "ACAD_DSTYLE_DIM_LINETYPE");
    const at = items.findIndex((x) => x.code === 70 && x.value === 380);
    const handle = at < 0 ? undefined : items[at + 1];

    return handle?.code === 5 && isNumber(handle.value) && handle.value !== 0
      ? handle.value
      : undefined;
  }

  /** Whether extended data of `AcadAnnotative` marks the record annotative. */
  #annotative(rec: Rec): boolean {
    const flags = this.#extended(rec, "AcadAnnotative").filter((x) => x.code === 70);

    return flags[1]?.value === 1;
  }

  read(
    sha256: string,
    bytes: number,
    measurement: number | undefined,
    findingWindows = false,
  ): DrawingRead {
    this.#findingWindows = findingWindows;
    this.#tables();
    this.#paragraphCopies();
    this.#blocksAndSpaces();
    this.#dimensionStyles();
    // The names charged after the whole file, in `readDXF`'s order: a table's style, then a
    // multileader's names, then the names an override gives.
    this.#tableStylesCharged();
    this.#blockLabels();
    this.#overridesNamed();
    this.#layoutObjects();
    this.#edits = this.#editRecords();

    this.#insertClips();

    // Before the sweep, which takes every variable it reaches for housekeeping.
    const variables = {
      msltscale: this.#variable("MSLTSCALE"),
      wipeoutFrame: this.#variable("WIPEOUTFRAME"),
      pdfFrame: this.#variable("PDFFRAME"),
    };

    this.#sweep();

    return this.#finish(sha256, bytes, measurement, variables);
  }

  /**
   * Charges each kept table's style name to the budget the table was kept in, as `readDXF` does.
   * A table it does not fit is counted as past the limit and left out.
   */
  #tableStylesCharged(): void {
    const left = new Set<ReadEntity>();
    const targets = new Set<Target>();

    for (const { entity, target: kept, cost } of this.#styledTables) {
      if (this.#fits(kept, cost)) {
        this.#spend(kept, cost);
        continue;
      }

      add(kept.other, "past the limit");
      left.add(entity);
      targets.add(kept);
    }

    for (const kept of targets) kept.entities = kept.entities.filter((e) => !left.has(e));
  }

  /**
   * Charges each kept multileader's names, its style, note style, block and shaft linetype, and
   * keys its block labels by the tags of the definitions they fill, which the blocks read hold, as
   * `readDXF` does. The names and the tags are charged to the budget the leader was kept in, and a
   * leader they do not fit is counted as past the limit and left out.
   */
  #blockLabels(): void {
    if (this.#labelled.length === 0) return;
    const tags = new Map<string, string>();

    for (const block of this.blocks)
      for (const { handle, tag } of block.attributeDefinitions)
        if (handle !== undefined && !tags.has(handle)) tags.set(handle, tag);
    const left = new Set<ReadEntity>();
    const targets = new Set<Target>();

    for (const { entity, target: kept } of this.#labelled) {
      const held = entity.block?.attributes ?? {};
      let attributes: Record<string, string> | undefined;
      let cost = deferredCost(entity);

      for (const definition in held) {
        const tag = tags.get(definition);

        if (tag === undefined || tag.length > LONGEST_NAME || (attributes && tag in attributes))
          continue;
        attributes ??= map<string>();
        attributes[tag] = held[definition]!;
        cost += nameCost(tag) - nameCost(definition);
      }

      if (!this.#fits(kept, cost)) {
        add(kept.other, "past the limit");
        left.add(entity);
        targets.add(kept);
        continue;
      }

      this.#spend(kept, cost);

      if (!entity.block?.attributes) continue;
      const { attributes: _, ...rest } = entity.block;
      const labelled: Mutable<ReadMultileader> = entity;
      labelled.block = {
        ...rest,
        ...(attributes && { attributes }),
      };
    }

    for (const kept of targets) kept.entities = kept.entities.filter((e) => !left.has(e));
  }

  /**
   * Gives each kept dimension and leader the names its overrides name by handle, charged to the
   * budget it was kept in after the whole file, as `readDXF` charges them. One they do not fit is
   * counted as past the limit and left out.
   */
  #overridesNamed(): void {
    const left = new Set<object>();
    const targets = new Set<Target>();

    for (const { entity, named, target: kept } of this.#named) {
      let cost = 0;

      for (const name of Object.values(named)) if (isString(name)) cost += nameCost(name);

      if (!this.#fits(kept, cost)) {
        add(kept.other, "past the limit");
        left.add(entity);
        targets.add(kept);
        continue;
      }

      this.#spend(kept, cost);
      const overrides = { ...entity.overrides, ...named };

      if (Object.keys(overrides).length > 0) entity.overrides = overrides;
      else delete entity.overrides;
    }

    for (const kept of targets) kept.entities = kept.entities.filter((e) => !left.has(e));
  }

  /** The dimension and multileader styles, with the names of the text styles and blocks they name. */
  #dimensionStyles(): void {
    for (const { textStyleHandle, arrowheadHandle, style } of this.#leaderStyleDrafts) {
      const textStyle =
        textStyleHandle === undefined ? undefined : this.#styleNames.get(textStyleHandle);

      const arrowheadBlock =
        arrowheadHandle === undefined ? undefined : this.#blockNames.get(arrowheadHandle);

      this.leaderStyles.push({
        ...style,
        ...(textStyle !== undefined && { textStyle }),
        ...(arrowheadBlock !== undefined && arrowheadBlock !== "" && { arrowheadBlock }),
      });
    }

    const block = (h: number | undefined): string | undefined =>
      (h === undefined ? undefined : this.#blockNames.get(h)) || undefined;

    for (const {
      textStyleHandle,
      arrowheadHandle,
      firstArrowheadHandle,
      secondArrowheadHandle,
      linetypeHandle,
      ...style
    } of this.#dimensionStylesRead) {
      const textStyle =
        textStyleHandle === undefined ? undefined : this.#styleNames.get(textStyleHandle);

      const arrowheadBlock = block(arrowheadHandle);
      const firstArrowheadBlock = block(firstArrowheadHandle);
      const secondArrowheadBlock = block(secondArrowheadHandle);

      const lineLinetype =
        linetypeHandle === undefined ? undefined : this.#linetypeNames.get(linetypeHandle);

      this.dimensionStyles.push({
        ...style,
        ...(textStyle !== undefined && { textStyle }),
        ...(arrowheadBlock !== undefined && { arrowheadBlock }),
        ...(firstArrowheadBlock !== undefined && { firstArrowheadBlock }),
        ...(secondArrowheadBlock !== undefined && { secondArrowheadBlock }),
        ...(lineLinetype !== undefined && { lineLinetype }),
      });
    }
  }

  #tables(): void {
    for (const { i, rec } of this.#entries("appidControl", 0x42, 0x43)) {
      this.#appNames.set(this.#doc.handles[i]!, String(rec.name));
      this.#place(i, PLACE.housekeeping);
    }

    // The dashes with a text or a shape, by the index of their linetype, named once the styles
    // their handles find are read.
    const marked: [
      number,
      { after: number; dash: Rec; style: number | undefined; text: string }[],
    ][] = [];

    for (const { i, rec } of this.#entries("linetypeControl", 0x38, 0x39, ["byBlock", "byLayer"])) {
      const own = this.#doc.handles[i]!;
      const name = String(rec.name);
      this.#linetypeNames.set(own, name);
      this.#place(i, PLACE.model);
      const dashes = fieldOf.records(rec, "dashes") ?? [];
      const description = fieldOf.text(rec, "description");
      const files = fieldOf.handles(rec, "shxFiles") ?? [];
      const area = fieldOf.numbers(rec, "textArea") ?? [];

      // A dash whose length is not finite is missing from the pattern, as readDXF takes one, and a
      // mark is after its dash's place in what is left.
      const lengths = dashes.map((d) => fieldOf.number(d, "length")!);
      let kept = -1;

      const pending = dashes.flatMap((dash, k) => {
        const flags = fieldOf.number(dash, "elementFlags")!;

        if (Number.isFinite(lengths[k])) kept++;

        if ((flags & 6) === 0) return [];
        const after = kept;
        const file = files[k];
        // A text runs from its shape number, in 16-bit units, to a 16-bit 0, and before R2007 in
        // bytes to a 0 byte.
        let text = "";
        const decode8 = this.#doc.format.decode8;

        if ((flags & 2) !== 0 && decode8) {
          const from = fieldOf.number(dash, "glyphNumber")!;

          if (!(from >= 0 && from < area.length))
            add(this.#unread.malformed, "LTYPE whose text is outside its text area");
          let to = Math.max(0, from);

          while (to < area.length && area[to] !== 0) to++;
          text = from >= 0 ? decode8(Uint8Array.from(area.slice(from, to))) : "";
        } else if ((flags & 2) !== 0) {
          for (let b = 2 * fieldOf.number(dash, "glyphNumber")!; b + 1 < area.length; b += 2) {
            const unit = area[b]! | (area[b + 1]! << 8);

            if (unit === 0) break;
            text += String.fromCharCode(unit);
          }
        }

        const style = file === undefined ? undefined : absolute(file.code, file.value, own);

        return Number.isFinite(lengths[k]) ? [{ after, dash, style, text }] : [];
      });

      if (pending.length > 0) marked.push([this.linetypes.length, pending]);
      this.linetypes.push({
        handle: hex(own),
        name,
        ...(description !== undefined && {
          description: heldText(description),
        }),
        pattern: lengths.filter(Number.isFinite),
        complex: dashes.some((d) => fieldOf.number(d, "elementFlags")! !== 0),
      });
    }

    for (const { i, rec } of this.#entries("layerControl", 0x32, 0x33)) {
      const own = this.#doc.handles[i]!;
      const name = String(rec.name);
      this.#layerNames.set(own, name);
      this.#place(i, PLACE.model);
      const values = fieldOf.number(rec, "values")!;
      const color = fieldOf.cmc(rec, "color")!;
      const kind = (color.rgb >>> 24) & 0xff;
      const linetype = target(rec, "linetype", own);
      const lineweight = lineweightOf((values >> 5) & 0x1f);
      this.layers.push({
        handle: hex(own),
        name,
        ...(kind === 0xc3 && { color: color.rgb & 0xff }),
        // A true color with the index the leading CAD app stores beside it in a DXF.
        ...(kind === 0xc2 && {
          color: matchedIndex(rgbOf(color.rgb)),
          trueColor: color.rgb & 0xffffff,
        }),
        ...(linetype !== undefined && {
          linetype: this.#names.linetype(linetype)!,
        }),
        lineweight: lineweight ?? -1,
        on: (values & 2) === 0,
        frozen: (values & 1) !== 0,
        locked: (values & 8) !== 0,
        plot: (values & 16) !== 0,
        xref: (fieldOf.number(rec, "xrefIndexPlus1")! & 0x100) !== 0 || name.includes("|"),
      });
    }

    const styles = new Map<number, { name: string; font: string; height: number }>();

    for (const { i, rec } of this.#entries("styleControl", 0x34, 0x35)) {
      const own = this.#doc.handles[i]!;
      const name = String(rec.name);
      this.#place(i, PLACE.model);
      styles.set(own, {
        name,
        font: String(rec.fontName),
        height: Number(rec.fixedHeight),
      });

      // A complex linetype can use an unnamed shape file style. A referenced style named
      // `SHAPE|REF` also appears unnamed in DXF.
      if ((name === "" || name.toUpperCase() === "SHAPE|REF") && rec.shxFile === 1) continue;
      this.#styleNames.set(own, name);
      const family = this.#extended(rec, "ACAD").find((x) => x.code === 0)?.value;
      const bigFont = fieldOf.text(rec, "bigFontName")!;
      this.textStyles.push({
        handle: hex(own),
        name,
        font: String(rec.fontName),
        ...(bigFont !== "" && { bigFont }),
        ...(isString(family) && family !== "" && { family }),
        ...finite("height", rec.fixedHeight),
        ...finite("widthFactor", rec.widthFactor),
        ...finite("oblique", inDegrees(fieldOf.number(rec, "oblique")!)),
        annotative: this.#annotative(rec),
        glyphFile: rec.shxFile === 1,
      });
    }

    /** What a linetype's text height is multiplied by: a style's fixed height, or 1 for none. */
    const fixed = (height: number): number => (Number.isFinite(height) && height > 0 ? height : 1);

    // As `readDXF` reads them: a mark whose numbers are not finite, or whose style is not
    // found, is left out, and a text's height is the style's fixed height times its own.
    for (const [index, pending] of marked) {
      const marks: ReadLinetypeMark[] = [];

      for (const { after, dash, style: handle, text } of pending) {
        const style = handle === undefined ? undefined : styles.get(handle);

        const [size, x, y] = [
          fieldOf.number(dash, "scale")!,
          fieldOf.number(dash, "offsetX")!,
          fieldOf.number(dash, "offsetY")!,
        ];

        const rotation = inDegrees(fieldOf.number(dash, "rotation")!);

        if (style === undefined || ![size, rotation, x, y].every(Number.isFinite)) continue;
        const flags = fieldOf.number(dash, "elementFlags")!;

        const orient: "absolute" | "upright" | undefined =
          (flags & 1) !== 0 ? "absolute" : (flags & 8) !== 0 ? "upright" : undefined;

        const common = {
          after,
          ...(rotation !== 0 && { rotation }),
          ...(orient !== undefined && { orient }),
          ...((x !== 0 || y !== 0) && { offset: [x!, y!] as const }),
        };

        marks.push(
          (flags & 2) !== 0
            ? {
                ...common,
                text,
                style: style.name,
                height: size! * fixed(style.height),
              }
            : {
                ...common,
                // A shape's number is held as 16 bits, which the read gives signed.
                glyph: (fieldOf.number(dash, "glyphNumber")! + 65536) % 65536,
                file: style.font,
                scale: size!,
              },
        );
      }

      if (marks.length > 0) this.linetypes[index] = { ...this.linetypes[index]!, marks };
    }

    const dimensionStyles: DimensionStyleDraft[] = [];

    for (const { i, rec } of this.#entries("dimstyleControl", 0x44, 0x45)) {
      const own = this.#doc.handles[i]!;
      const name = String(rec.name);
      this.#dimstyleNames.set(own, name);
      this.#place(i, PLACE.model);
      const [size, scale] = [rec.DIMASZ, rec.DIMSCALE];

      if (isNumber(size) && Number.isFinite(size))
        this.#hookLengths.set(
          own,
          size * (isNumber(scale) && Number.isFinite(scale) && scale > 0 ? scale : 1),
        );
      const suffix = fieldOf.text(rec, "DIMPOST")!;
      const textStyle = target(rec, "DIMTXSTY", own);
      const arrowhead = target(rec, "DIMBLK", own);
      const firstArrowhead = target(rec, "DIMBLK1", own);
      const secondArrowhead = target(rec, "DIMBLK2", own);
      const linetype = target(rec, "DIMLTYPE", own) ?? this.#dimensionLinetype(rec);

      const lineColor = dimensionColor(
        cmcColor(fieldOf.cmc(rec, "DIMCLRD"), this.#doc.format.version),
      );

      dimensionStyles.push({
        handle: hex(own),
        name,
        annotative: this.#annotative(rec),
        ...finite("scale", rec.DIMSCALE),
        ...finite("textHeight", rec.DIMTXT),
        ...finite("arrowSize", rec.DIMASZ),
        ...finite("lengthUnits", rec.DIMLUNIT),
        ...finite("precision", rec.DIMDEC),
        ...finite("lengthFactor", rec.DIMLFAC),
        ...(suffix !== "" && { suffix }),
        ...finite("textVertical", rec.DIMTAD),
        ...finite("textInside", rec.DIMTIX),
        ...finite("textMove", rec.DIMTMOVE),
        ...finite("fitOrder", rec.DIMATFIT),
        ...finite("textJustification", rec.DIMJUST),
        ...finite("suppressOutsideLines", Number(rec.DIMSOXD)),
        ...finite("fraction", rec.DIMFRAC),
        ...finite("fractionScale", rec.DIMTFAC),
        ...finite("dimensionLineweight", rec.DIMLWD),
        ...finite("extensionLineweight", rec.DIMLWE),
        ...(Number(rec.DIMTFILL) !== 0 && finite("textFill", rec.DIMTFILL)),
        ...(Number(rec.DIMTFILL) === 2 && {
          textFillColor: maskColor(fieldOf.cmc(rec, "DIMTFILLCLR")?.rgb ?? 0),
        }),
        ...(textStyle !== undefined && { textStyleHandle: textStyle }),
        ...(arrowhead !== undefined && { arrowheadHandle: arrowhead }),
        ...finite("extensionOffset", rec.DIMEXO),
        ...finite("extensionBeyond", rec.DIMEXE),
        ...finite("textGap", rec.DIMGAP),
        ...finite("lineExtension", rec.DIMDLE),
        ...finite("zeros", rec.DIMZIN),
        ...finite("textLevelInside", Number(rec.DIMTIH)),
        ...finite("textLevelOutside", Number(rec.DIMTOH)),
        ...finite("lineInside", Number(rec.DIMTOFL)),
        ...finite("rounding", rec.DIMRND),
        ...finite("alternateUnits", Number(rec.DIMALT)),
        ...finite("tolerances", Number(rec.DIMTOL)),
        ...finite("limits", Number(rec.DIMLIM)),
        ...finite("tickSize", rec.DIMTSZ),
        ...finite("separateArrows", Number(rec.DIMSAH)),
        ...(lineColor !== undefined && { lineColor }),
        ...(firstArrowhead !== undefined && { firstArrowheadHandle: firstArrowhead }),
        ...(secondArrowhead !== undefined && { secondArrowheadHandle: secondArrowhead }),
        ...(linetype !== undefined && { linetypeHandle: linetype }),
      });
    }

    this.#dimensionStylesRead = dimensionStyles;

    for (const { i, rec } of this.#entries("vportControl", 0x40, 0x41)) {
      this.#place(i, PLACE.housekeeping);

      // The first `*Active` record is the view model space opens at.
      if (String(rec.name).toUpperCase() === "*ACTIVE" && this.#activeView === undefined)
        this.#activeView = activeView(rec);
    }

    for (const [variable, control, record] of [
      ["viewControl", 0x3c, 0x3d],
      ["ucsControl", 0x3e, 0x3f],
    ] as const)
      for (const { i } of this.#entries(variable, control, record))
        this.#place(i, PLACE.housekeeping);
    this.#leaderStyleNames();
    this.#tableStyles();
    this.#imageDefinitions();
    this.#underlayDefinitions();
  }

  /** A dictionary's entries, by name, decoded once. */
  #dictionary(handle: number | undefined): Map<string, number> | undefined {
    if (handle === undefined) return undefined;
    const known = this.#dictionaries.get(handle);

    if (known) return known;
    const i = this.#index(handle);

    if (i === undefined) return undefined;
    const kind = this.#kind(i);

    if (kind !== "DICTIONARY" && kind !== "ACDBDICTIONARYWDFLT") return undefined;
    const rec = this.#decode(i);

    if (!rec) return undefined;
    this.#place(i, PLACE.housekeeping);
    const own = this.#doc.handles[i]!;
    const names = fieldOf.texts(rec, "names") ?? [];
    const entries = targets(rec, "entries", own);
    const out = new Map<string, number>();
    names.forEach((name, k) => {
      const h = entries[k];

      if (h !== undefined && name.length <= LONGEST_NAME && !out.has(name)) out.set(name, h);
      const at = this.#index(h);

      if (at !== undefined && this.#doc.ranks[at] === -1) this.#doc.ranks[at] = k;
    });
    this.#dictionaries.set(handle, out);

    return out;
  }

  /**
   * The names of the multileader styles, which the named object dictionary's entry lists, and
   * each one's sizes, with the handles of the text style and the arrowhead's block it names.
   */
  #leaderStyleNames(): void {
    const root = this.#dictionary(this.#handleOf("namedObjectsDictionary"));
    const styles = this.#dictionary(root?.get("ACAD_MLEADERSTYLE"));

    for (const [name, h] of styles ?? []) {
      if (this.#leaderStyles.has(h)) continue;
      this.#leaderStyles.set(h, name);
      const i = this.#index(h);

      if (i === undefined || this.#kind(i) !== "MLEADERSTYLE") continue;
      const rec = this.#decode(i);

      if (!rec) continue;
      this.#place(i, PLACE.housekeeping);
      const own = this.#doc.handles[i]!;

      const at = (field: string, plain: number): number => {
        const v = Number(rec[field]);

        return Number.isFinite(v) ? v : plain;
      };

      this.#leaderStyleDrafts.push({
        textStyleHandle: target(rec, "textStyle", own),
        arrowheadHandle: target(rec, "arrowhead", own),
        style: {
          handle: hex(own),
          name,
          textHeight: at("textHeight", 0.18),
          arrowSize: at("arrowSize", 0.18),
          landing: at("doglegLength", 0.36),
          gap: at("landingGap", 0.09),
          scale: at("scale", 1),
          attachment: at("leftAttachment", 1),
          frame: at("textFrame", 0) !== 0,
          direction: at("attachmentDirection", 0),
          shaft: (["none", "straight", "curved"] as const)[at("leaderType", 1)] ?? "straight",
          dogleg: at("doglegEnabled", 0) === 1,
        },
      });
    }
  }

  /**
   * Read table styles in `ACAD_TABLESTYLE` dictionary order (spec 20.4.101.2). Take margins from
   * the table cell style and find the title, header and data styles by number.
   */
  #tableStyles(): void {
    const root = this.#dictionary(this.#handleOf("namedObjectsDictionary"));

    for (const [name, h] of this.#dictionary(root?.get("ACAD_TABLESTYLE")) ?? []) {
      const i = this.#index(h);

      if (i === undefined || this.#seen[i] || this.#kind(i) !== "TABLESTYLE") continue;
      const rec = this.#decode(i);

      if (!rec) continue;

      if (brokenNumber(rec)) {
        add(this.#unread.malformed, "TABLESTYLE with a number that is not finite");
        this.#place(i, PLACE.unread);
        continue;
      }

      this.#place(i, PLACE.model);
      this.#tableStyleNames.set(h, name);
      const own = this.#doc.handles[i]!;
      const rows = fieldOf.records(rec, "rows");

      if (rows) {
        this.#oldStyles.set(h, rec);
        this.tableStyles.push(this.#oldTableStyle(rec, rows, own, name));
        continue;
      }

      const styles = fieldOf.records(rec, "styles") ?? [];
      const tableRec = fieldOf.record(rec, "table");
      const table = (tableRec && fieldOf.record(tableRec, "style")) ?? {};
      const margins = fieldOf.numbers(table, "margins") ?? [];

      const cellStyle = (id: number): ReadTableCellStyle => {
        const held = styles.find((s) => s.id === id);
        const style = (held && fieldOf.record(held, "style")) ?? {};
        const format = fieldOf.record(style, "format") ?? {};
        const background = fieldOf.cmc(style, "background")?.rgb ?? 0xc8000000;
        const border = (fieldOf.records(style, "borders") ?? [])[0];

        return {
          textStyle: this.#names.textStyle(target(format, "textStyle", own)),
          textHeight: numberAt(format, "textHeight"),
          alignment: numberAt(format, "alignment", 1),
          color: maskColor(fieldOf.cmc(format, "color")?.rgb ?? 0xc1000000),
          ...(background >>> 24 !== 0xc8 && { fill: maskColor(background) }),
          lineweight: border === undefined ? -2 : numberAt(border, "lineweight", -2),
        };
      };

      this.tableStyles.push({
        handle: hex(own),
        name,
        // A style that stores no margins has the leading CAD app's own, as its DXF states them.
        horizontalMargin: margins[1] ?? STANDARD_TABLE_STYLE_SIZES.horizontalMargin!,
        verticalMargin: margins[0] ?? STANDARD_TABLE_STYLE_SIZES.verticalMargin!,
        title: cellStyle(1),
        header: cellStyle(2),
        data: cellStyle(3),
      });
    }
  }

  /**
   * A table style of the formats before R2010 (spec 20.4.101.1), whose row styles are the data's,
   * the title's and the header's.
   */
  #oldTableStyle(rec: Rec, rows: readonly Rec[], own: number, name: string): ReadTableStyle {
    const cellStyle = (row: Rec | undefined): ReadTableCellStyle => {
      const style = row ?? {};
      const border = (fieldOf.records(style, "borders") ?? [])[0];

      return {
        textStyle: this.#names.textStyle(target(style, "textStyle", own)),
        textHeight: numberAt(style, "textHeight"),
        alignment: numberAt(style, "alignment", 1),
        color: maskColor(fieldOf.cmc(style, "textColor")?.rgb ?? 0xc1000000),
        ...(style.filled === 1 && {
          fill: maskColor(fieldOf.cmc(style, "fillColor")?.rgb ?? 0xc1000000),
        }),
        lineweight: border === undefined ? -2 : numberAt(border, "lineweight", -2),
      };
    };

    return {
      handle: hex(own),
      name,
      horizontalMargin: numberAt(rec, "horizontalMargin"),
      verticalMargin: numberAt(rec, "verticalMargin"),
      title: cellStyle(rows[1]),
      header: cellStyle(rows[2]),
      data: cellStyle(rows[0]),
    };
  }

  /** Keep every definition in `ACAD_IMAGE_DICT`, in order and by name, including unused ones. */
  #imageDefinitions(): void {
    const root = this.#dictionary(this.#handleOf("namedObjectsDictionary"));

    for (const [name, h] of this.#dictionary(root?.get("ACAD_IMAGE_DICT")) ?? []) {
      const file = this.#imageFile(h);

      if (file === undefined || file.listed !== undefined) continue;
      const { path, pixels, loaded } = file;
      file.listed = { handle: hex(h), name, path, pixels, loaded, images: 0 };
      this.images.push(file.listed);
    }
  }

  /**
   * An image definition (spec 20.4.81), decoded once. Undefined for a handle that is no IMAGEDEF
   * that reads, or one with a number that is not finite.
   */
  #imageFile(handle: number | undefined): ImageFile | undefined {
    if (handle === undefined) return undefined;
    const known = this.#imageFiles.get(handle);

    if (known) return known;
    const i = this.#index(handle);

    if (i === undefined || this.#seen[i] || this.#kind(i) !== "IMAGEDEF") return undefined;
    const rec = this.#decode(i);

    if (!rec) return undefined;

    if (brokenNumber(rec)) {
      add(this.#unread.malformed, "IMAGEDEF with a number that is not finite");
      this.#place(i, PLACE.unread);

      return undefined;
    }

    this.#place(i, PLACE.model);

    const file: ImageFile = {
      path: String(rec.path),
      pixels: pointAt(rec, "pixels"),
      loaded: rec.loaded === 1,
    };

    this.#imageFiles.set(handle, file);

    return file;
  }

  /**
   * Decode each DBCOLOR once. The CMC holds the true color after 0xC2, with the color book and
   * name. Return undefined for another type or a missing true color.
   */
  #colorBook(handle: number | undefined): ColorBook | undefined {
    if (handle === undefined) return undefined;

    if (this.#colorBooks.has(handle)) return this.#colorBooks.get(handle);
    const i = this.#index(handle);
    let found: ColorBook | undefined;

    if (i !== undefined && this.#kind(i) === "DBCOLOR") {
      const rec = this.#decode(i);
      const color = rec && fieldOf.cmc(rec, "color");

      if (color !== undefined && color.rgb >>> 24 === 0xc2) {
        found = {
          rgb: color.rgb & 0xffffff,
          book: color.book ?? "",
          name: color.name ?? "",
        };
      }

      this.#place(i, found ? PLACE.model : PLACE.unread);
    }

    this.#colorBooks.set(handle, found);

    return found;
  }

  /**
   * The PDF definitions the named object dictionary's `ACAD_PDFDEFINITIONS` lists, in its order,
   * each by its name there, those no underlay uses among them, as `readDXF` lists them.
   */
  #underlayDefinitions(): void {
    const root = this.#dictionary(this.#handleOf("namedObjectsDictionary"));

    for (const [name, h] of this.#dictionary(root?.get("ACAD_PDFDEFINITIONS")) ?? []) {
      const page = this.#underlayPage(h);

      if (page === undefined || page.name !== undefined) continue;
      page.name = name;
      this.#underlaysListed.push(h);
    }
  }

  /**
   * The PDF definitions read: those the dictionary lists in its order, then the others in the
   * order of their handles, each with the count of underlays that name it.
   */
  #underlayList(): ReadUnderlayDefinition[] {
    const rest = [...this.#underlayPages.keys()]
      .filter((h) => this.#underlayPages.get(h)!.name === undefined)
      .sort((a, b) => a - b);

    return [...this.#underlaysListed, ...rest].slice(0, this.#limits.census).map((h) => {
      const { name = "", path, page } = this.#underlayPages.get(h)!;

      return { handle: hex(h), name, path, page, underlays: this.#underlayUses.get(h) ?? 0 };
    });
  }

  /**
   * A PDF definition, decoded once. Undefined for a handle that is no PDFDEFINITION that reads.
   */
  #underlayPage(handle: number | undefined): UnderlayPage | undefined {
    if (handle === undefined) return undefined;
    const known = this.#underlayPages.get(handle);

    if (known) return known;
    const i = this.#index(handle);

    if (i === undefined || this.#seen[i] || this.#kind(i) !== "PDFDEFINITION") return undefined;
    const rec = this.#decode(i);

    if (!rec) return undefined;
    this.#place(i, PLACE.model);
    const page: UnderlayPage = { path: String(rec.path), page: String(rec.page) };
    this.#underlayPages.set(handle, page);

    return page;
  }

  /**
   * The variable dictionary stores numbers as text, including `MSLTSCALE` and `WIPEOUTFRAME`,
   * which controls the visibility of wipeout borders.
   */
  #variable(name: string): number | undefined {
    const root = this.#dictionary(this.#handleOf("namedObjectsDictionary"));
    const variables = this.#dictionary(root?.get("AcDbVariableDictionary"));
    const i = this.#index(variables?.get(name));

    if (i === undefined || this.#kind(i) !== "DICTIONARYVAR") return undefined;
    const rec = this.#decode(i);

    if (!rec) return undefined;
    this.#place(i, PLACE.housekeeping);
    const value = String(rec.value);
    const n = Number(value);

    return value.trim() !== "" && Number.isFinite(n) ? n : undefined;
  }

  /**
   * The sort table of a block record (spec 20.4.93), its extension dictionary's `ACAD_SORTENTS`: the
   * sort handle of each entity it maps, by the entity's key, the first where it maps one twice.
   * Undefined for a record with no table that reads.
   */
  #sortTable(own: number, record: Rec): Map<number, bigint> | undefined {
    const i = this.#index(
      this.#dictionary(target(record, "xDictionary", own))?.get("ACAD_SORTENTS"),
    );

    if (i === undefined || this.#kind(i) !== "SORTENTSTABLE") return undefined;
    const rec = this.#decode(i);

    if (!rec) return undefined;
    this.#place(i, PLACE.housekeeping);
    const entities = targets(rec, "entities", this.#doc.handles[i]!);
    const sorts = fieldOf.handles(rec, "sortHandles") ?? [];
    const out = new Map<number, bigint>();
    entities.forEach((h, k) => {
      const sort = sorts[k];

      if (sort !== undefined && !out.has(h)) out.set(h, handleOf(sort.value));
    });

    return out;
  }

  /**
   * Order each space or block by its sort handles. Use an entity's own handle when it has no
   * entry. Omit the field entirely when there is no sort table.
   */
  #ordered(target: Target | undefined): DrawOrder {
    const sorts = target?.sorts;

    if (target === undefined || sorts === undefined) return {};

    const keyed = target.entities.map((e) => {
      const handle = e.handle ?? "0";
      const own = BigInt(`0x${handle}`);

      return { handle, by: sorts.get(keyOf(own)) ?? own };
    });

    keyed.sort((a, b) => (a.by < b.by ? -1 : a.by > b.by ? 1 : 0));

    return { drawOrder: keyed.map((e) => e.handle) };
  }

  /** Handles already reached by an R2000 ownership chain. An entity has one owner. */
  #chainSeen = new Set<number>();

  /**
   * The chain from `first` to `last`, whose entities either name their next or, when `noLinks` is
   * set, are taken to have the next handle. The walk reads only the common entity fields, so one
   * whose own layout does not decode does not hide the rest of the chain.
   */
  #chain(first: number | undefined, last: number | undefined): number[] {
    if (first === undefined) return [];
    const out: number[] = [];
    let h: number | undefined = first;

    while (h !== undefined && !this.#chainSeen.has(h) && out.length < this.#doc.count) {
      this.#chainSeen.add(h);
      out.push(h);

      if (h === last) break;
      const i = this.#index(h);
      const entity = i === undefined ? undefined : this.#peekCommon(i);

      if (entity === undefined) break;
      let next = target(entity, "nextEntity", h);

      if (next === undefined && num(entity, "noLinks") === 1) next = shifted(h, 1);

      if (next === undefined) break;
      h = next;
    }

    return out;
  }

  /**
   * The entities a block record owns. From R2004 its record lists them; in R2000 it names the
   * first and last of a chain.
   */
  #ownedEntities(rec: Rec, own: number): number[] {
    if (this.#doc.format.version >= R2004) return targets(rec, "ownedEntities", own);

    return this.#chain(target(rec, "firstEntity", own), target(rec, "lastEntity", own));
  }

  /** The entities of an R2000 child chain, or the handles a newer record lists. */
  #ownedChain(rec: Rec, own: number, listed: string, first: string, last: string): number[] {
    return this.#doc.format.version >= R2004
      ? targets(rec, listed, own)
      : this.#chain(target(rec, first, own), target(rec, last, own));
  }

  /** Each block record, in its table's order, and what each holds. */
  #blocksAndSpaces(): void {
    const records = this.#entries("blockControl", 0x30, 0x31, [], ["modelSpace", "paperSpace"]);

    // Every name first, for the inserts that name a block later in the table.
    const named = records.map(({ i, rec }) => {
      const own = this.#doc.handles[i]!;
      const blockEntity = this.#index(target(rec, "blockEntity", own));

      const entity =
        blockEntity !== undefined && this.#kind(blockEntity) === "BLOCK"
          ? this.#decode(blockEntity)
          : undefined;

      if (blockEntity !== undefined) this.#place(blockEntity, PLACE.housekeeping);
      const endBlock = this.#index(target(rec, "endBlock", own));

      if (endBlock !== undefined && this.#kind(endBlock) === "ENDBLK") {
        this.#decode(endBlock);
        this.#place(endBlock, PLACE.housekeeping);
      }

      // The record of an anonymous block holds only `*` and its letter, and its BLOCK the whole name.
      const name = isString(entity?.name) && entity.name !== "" ? entity.name : String(rec.name);

      this.#blockNames.set(own, name);

      return { i, rec, own, name };
    });

    for (const { i, rec, own, name } of named) {
      // A dimension's picture, which a read without geometry leaves out, is housekeeping there.
      const left =
        name.length > LONGEST_NAME
          ? PLACE.unread
          : !this.#geometry && /^\*D\d*$/i.test(name) && rec.isXref !== 1
            ? PLACE.housekeeping
            : PLACE.model;

      this.#place(i, left);
      const upper = name.toUpperCase();
      const owned = this.#ownedEntities(rec, own);
      const sorts = this.#sortTable(own, rec);

      if (name.length > LONGEST_NAME) {
        add(this.#unread.malformed, `BLOCK with a name longer than ${LONGEST_NAME} characters`);
        this.#unreadOwned(owned);
      } else if (upper === MODEL || upper.startsWith("*PAPER_SPACE")) {
        const space = this.#spaceOf(own);

        if (upper === MODEL) this.#model ??= space;

        if (sorts !== undefined) space.sorts ??= sorts;
        this.#walk(own, owned, space, undefined);
      } else if (rec.isXref === 1) {
        this.xrefs.push({
          handle: hex(own),
          name,
          path: String(rec.xrefPath),
          overlay: rec.isOverlaidXref === 1,
        });
        this.#unreadOwned(owned);
      } else if (!this.#geometry && /^\*D\d*$/i.test(name)) {
        this.#unreadOwned(owned);
      } else {
        // A dynamic block's state names the dynamic block in its `AcDbBlockRepBTag` data.
        const state = this.#extended(rec, "AcDbBlockRepBTag").find((x) => x.code === 5)?.value;

        const block: BlockDraft = {
          handle: hex(own),
          name,
          base: pointAt(rec, "basePoint"),
          anonymous: rec.anonymous === 1 || name.startsWith("*"),
          ...(isNumber(state) && state !== 0 && { stateOf: hex(state) }),
          attributeDefinitions: [],
          entities: [],
          other: map(),
          block: true,
          ...(this.#ownBlocks.has(hex(own)) && { ownRoom: true }),
          ...(sorts !== undefined && { sorts }),
        };

        this.blocks.push(block);
        this.#walk(own, owned, undefined, block);
      }
    }
  }

  #spaceOf(handle: number): Space {
    let space = this.#spaces.get(handle);

    if (!space) {
      space = {
        handle,
        census: new Census(this.#limits.census),
        viewports: [],
        own: undefined,
        inserts: [],
        unread: [],
        entities: [],
        other: map(),
        block: false,
      };
      this.#spaces.set(handle, space);
    }

    return space;
  }

  /** The entities of a block the model keeps nothing of: those of a kind it does not read are counted. */
  #unreadOwned(owned: readonly number[]): void {
    for (const [rank, h] of owned.entries()) {
      const i = this.#index(h);

      if (i === undefined || this.#seen[i]) continue;
      this.#doc.ranks[i] = rank;

      if (this.#flagged(i)) continue;
      const kind = this.#kind(i);
      this.#seen[i] = 1;

      if (READ_ENTITIES.has(kind)) this.#place(i, PLACE.housekeeping);
      else {
        add(this.#unread.entities, kind);
        this.#place(i, PLACE.unread);
      }
    }
  }

  /** Where the entity read now is kept: its block, or its space when the read keeps geometry. */
  #target(space: Space | undefined, block: BlockDraft | undefined): Target | undefined {
    return block ?? (this.#geometry && this.#keepsSpace(space) ? space : undefined);
  }

  /** False for a paper space a read with `only` does not keep. */
  #keepsSpace(space: Space | undefined): boolean {
    return (
      !this.#part ||
      space === undefined ||
      space === this.#model ||
      this.#part.papers.has(space.handle)
    );
  }

  /** True when a read with `only` leaves an entity of model space out. */
  #outside(target: Target, entity: ReadEntity): boolean {
    return this.#part !== undefined && target === this.#model && !this.#part.filter.keeps(entity);
  }

  #room(target: Target): number {
    if (!target.block) return this.#limits.geometryItems - this.#geometryItems;
    const running = this.#limits.blockItems - this.#blockItems;

    // A block named apart may take what either room has left, until its entity's cost is known.
    return target.ownRoom ? Math.max(running, this.#limits.blockItems - this.#ownItems) : running;
  }

  /**
   * Whether an entity of `cost` fits the room its target keeps it in. One of a block named apart
   * that its own room cannot take still spends the running total where it would without the
   * option, so every other block is kept as it would be.
   */
  #fits(target: Target, cost: number): boolean {
    if (!target.ownRoom) return cost <= this.#room(target);

    if (cost <= this.#limits.blockItems - this.#ownItems) return true;

    if (cost <= this.#limits.blockItems - this.#blockItems) this.#blockItems += cost;

    return false;
  }

  /** Spends `cost` items of the room `target` keeps them in. */
  #spend(target: Target, cost: number): void {
    if (!target.block) this.#geometryItems += cost;
    else {
      // A block named apart spends the running total as it would without the option, so every
      // other block is kept as it would be.
      if (target.ownRoom) this.#ownItems += cost;

      if (!target.ownRoom || cost <= this.#limits.blockItems - this.#blockItems)
        this.#blockItems += cost;
    }
  }

  /**
   * An entity of a kind the reader does not read, listed in its space within the limit, as
   * `readDXF` lists one.
   */
  #unreadEntity(space: Space, kind: string, own: number, layer: string): void {
    const cost = 3 + nameCost(kind) + nameCost(layer);

    if (cost > this.#room(space)) {
      add(space.other, "past the limit");

      return;
    }

    this.#geometryItems += cost;
    add(space.other, kind);
    space.unread.push({ handle: hex(own), kind, layer });
  }

  #kept(target: Target, entity: ReadEntity, cost = costOf(entity)): boolean {
    if (this.#outside(target, entity)) {
      add(target.other, OUTSIDE_THE_READ);

      return false;
    }

    if (!this.#fits(target, cost)) {
      add(target.other, "past the limit");

      return false;
    }

    this.#spend(target, cost);
    target.entities.push(entity);

    return true;
  }

  /** The entities a block's record lists, in its order, into a space or a block. */
  #walk(
    owner: number,
    owned: readonly number[],
    space: Space | undefined,
    block: BlockDraft | undefined,
  ): void {
    let unreadable = false;
    owned.forEach((h, rank) => {
      const i = this.#index(h);

      if (i === undefined || this.#seen[i]) {
        // A paper space's first entity that is not there may have been its own viewport.
        if (space && space !== this.#model && space.own === undefined) unreadable = true;

        return;
      }

      this.#doc.ranks[i] = rank;

      // A record whose frame does not read names no owner of its own: the list it is in does.
      if (this.#doc.owners[i] === 0) this.#doc.owners[i] = owner;

      // A paper space's own viewport is its first, where nothing unreadable comes before it.
      if (space && space !== this.#model && space.own === undefined) {
        if ((this.#doc.flags[i]! & RECORD.broken) !== 0) unreadable = true;
        else if (this.#kind(i) === "VIEWPORT")
          space.own = unreadable ? null : hex(this.#doc.handles[i]!);
      }

      this.#entity(i, space, block);
    });
  }

  #findingWindows = false;

  /** One entity of a space or a block. */
  #entity(i: number, space: Space | undefined, block: BlockDraft | undefined): void {
    const kind = this.#kind(i);
    const type = this.#doc.types[i]!;
    const own = this.#doc.handles[i]!;

    // A partial read first needs the viewports, the blocks an insert may show and the text
    // fields. Plain linework in a space contributes to none of these. The final pass still
    // decodes and checks every record, even one outside every window.
    if (this.#findingWindows && space && LINEWORK.has(kind)) {
      this.#seen[i] = 1;

      return;
    }

    if (!this.#isEntity(i)) {
      this.#seen[i] = 1;
      add(this.#unread.malformed, `${kind} among a block's entities`);
      this.#place(i, PLACE.unread);

      return;
    }

    if (this.#paragraphLines.has(i)) {
      this.#seen[i] = 1;
      this.#place(i, PLACE.housekeeping);

      return;
    }

    if (kind === "ATTRIB" || kind === "VERTEX" || kind === "SEQEND") {
      this.#seen[i] = 1;
      add(this.#unread.malformed, kind);
      this.#place(i, PLACE.unread);

      return;
    }

    // A solid's modeler data is read without its wireframe. The object after a frame's corners
    // is read only on request, once we know the frame is kept.
    const modeler = kind === "3DSOLID" || kind === "REGION" || kind === "BODY";
    const ole = type === EXTRA_TYPE.OLE2FRAME;

    const fields = modeler
      ? MODELER_START
      : ole
        ? OLE2FRAME_PLACE
        : (schemaFor(type, this.#classNames.get(type)) ??
          (kind === "DIMENSION" ? DIMENSION_START : ENTITY_COMMON));

    const whole = fields !== ENTITY_COMMON && fields !== DIMENSION_START && !modeler && !ole;
    const target_ = this.#target(space, block);
    const common = !target_ && LINEWORK.has(kind) ? ENTITY_COMMON : undefined;
    const decoded = this.#decoded(i, fields, whole, common);

    if (!decoded?.rec) return;
    const rec = this.#restored(decoded.rec, kind, own);
    // A frame CAD programs refuse or cannot place stays unread, so it may still be erased.
    const corners = ole ? oleCorners(decoded) : undefined;

    if (corners) rec.corners = corners;

    const known =
      (kind === "AECC_POINT" || kind === "AECC_COGO_POINT" || READ_ENTITIES.has(kind)) &&
      (!ole || corners !== undefined);

    const start = modeler || corners !== undefined;

    this.#place(i, known ? PLACE.model : PLACE.unread);

    // A definition counts each image that names it, whether the read keeps the image or not.
    if (kind === "IMAGE") {
      const listed = this.#imageFile(target(rec, "definition", own))?.listed;

      if (listed) listed.images++;
    }

    // And each underlay a page's definition, as `readDXF` counts them.
    if (kind === "PDFUNDERLAY" || kind === "PDFREFERENCE") {
      const definition = target(rec, "definition", own);
      const uses = definition === undefined ? undefined : this.#underlayUses.get(definition);

      if (uses !== undefined) this.#underlayUses.set(definition!, uses + 1);
      else if (definition !== undefined && this.#underlayUses.size < this.#limits.census)
        this.#underlayUses.set(definition, 1);
    }

    const layer = this.#names.layer(target(rec, "layer", own));

    if (layer.length > LONGEST_NAME) {
      add(this.#unread.malformed, `${kind} on a layer longer than ${LONGEST_NAME} characters`);
      this.#place(i, PLACE.unread);

      return;
    }

    if (!known) add(this.#unread.entities, kind);

    if (space) this.#count(space, rec, kind, own, layer);

    switch (kind) {
      case "INSERT":
        return this.#insert(rec, own, space, block, target_);
      case "ATTDEF":
        // A space keeps no attribute definition, but counts one that does not show.
        if (!block && target_ && hidden(rec)) return add(target_.other, "invisible");

        return this.#attributeDefinition(rec, own, block);
      case "VIEWPORT": {
        if (!space) {
          if (block) add(block.other, "VIEWPORT");

          return;
        }

        const read = viewportOf(rec, own, this.#names);

        if (read === undefined)
          add(this.#unread.malformed, "VIEWPORT with a number past the doubles");
        else if (space.viewports.length < this.#limits.census) space.viewports.push(read);
        else space.census.capped = true;

        return;
      }

      case "MTEXT":
        this.#mtext(rec, own, layer, space, block);
        break;
      case "POLYLINE":
        if (target_ && (type === EXTRA_TYPE.POLYLINE_2D || type === EXTRA_TYPE.POLYLINE_3D))
          return this.#polyline(i, rec, own, type, target_);
        break;
    }

    if (!target_) return;

    if (hidden(rec)) return add(target_.other, "invisible");

    // With no block, what is read goes to the space, which `target_` is.
    if (!known && !block && space) return this.#unreadEntity(space, kind, own, layer);

    if (!whole && !start && kind !== "AECC_POINT" && kind !== "AECC_COGO_POINT") {
      add(target_.other, unreadKind(kind));

      return;
    }

    const customEnd = decoded.layout
      ? decoded.layout.textStart >= 0
        ? decoded.layout.textStart
        : decoded.layout.flagBit
      : -1;

    let reading: Reading | undefined;

    if (kind === "AECC_POINT") {
      reading = aeccPointOf(
        rec,
        own,
        this.#names,
        decoded.raw.reader.data,
        decoded.layout?.dataEnd ?? -1,
        customEnd,
        this.#budget,
      );
    } else if (kind === "AECC_COGO_POINT") reading = cogoPointOf(rec, own, this.#names);
    else reading = readingOf(rec, kind, type, own, this.#names, this.#doc.format.version);

    if (reading === undefined) add(target_.other, kind);
    // A table whose count passes the room left is refused, spending nothing, as `readDXF` refuses
    // it while it reads the table's groups.
    else if ("entity" in reading && (reading.counted ?? 0) > this.#room(target_))
      add(target_.other, "past the limit");
    else if ("entity" in reading) {
      const entity = reading.entity;
      const deferred = deferredCost(entity);
      const kept = this.#kept(target_, entity, costOf(entity) - deferred);

      if (
        kept &&
        entity.kind === "ole-frame" &&
        this.#olePictures &&
        decoded.layout &&
        isNumber(decoded.rec.dataLength)
      ) {
        // oleCorners already checked the end against the record. The data need not start on a byte.
        const object = this.#olePictures.allocate(decoded.rec.dataLength - OLE_HEAD);

        if (object) {
          const start = decoded.layout.dataEnd + 8 * OLE_HEAD;
          const bits = new BitReader(decoded.raw.reader.data, start, start + 8 * object.length);

          for (let k = 0; k < object.length; k++) object[k] = bits.rc();
          this.#olePictures.attach(entity, object);
        }
      }

      if (kept && entity.kind === "table" && deferred > 0)
        this.#styledTables.push({ entity, target: target_, cost: deferred });

      if (kept && entity.kind === "multileader" && (entity.block?.attributes || deferred > 0))
        this.#labelled.push({ entity, target: target_ });

      if (kept && "named" in reading && reading.named) {
        // SAFETY: only a dimension's or a leader's reading has `named`, and its kinds have `overrides`.
        const overridden = entity as { overrides?: ReadDimensionStyleOverrides };
        this.#named.push({ entity: overridden, named: reading.named, target: target_ });
      }

      if (kept && entity.kind === "mtext" && this.#fieldText) {
        const dictionary = target(rec, "xDictionary", own);

        if (dictionary !== undefined) this.#fieldMtexts.push({ entity, dictionary });
      }
    } else if ("other" in reading) add(target_.other, reading.other);
    else {
      add(this.#unread.malformed, reading.malformed);
      this.#place(i, PLACE.unread);
    }
  }

  /** What a space's census counts and lists of an entity. */
  #count(space: Space, rec: Rec, kind: string, own: number, layer: string): void {
    const { index, trueColor } = colorOf(fieldOf.enc(rec, "color"));
    const linetype = linetypeOf(rec, own, this.#names);
    space.census.count(kind, layer, {
      color: index !== 256 || trueColor !== undefined,
      linetype: linetype !== undefined && linetype.trim().toUpperCase() !== "BYLAYER",
      ...(lineweightOf(fieldOf.number(rec, "lineweight") ?? 29) !== undefined && {
        lineweight: lineweightOf(fieldOf.number(rec, "lineweight")!)!,
      }),
    });
    const handle = hex(own);

    switch (kind) {
      case "TEXT": {
        const face = textFacing(rec);
        const [x, y] = pointAt(rec, "insertion");
        const at: Point = face === -1 ? [-x, y] : [x, y];
        space.census.list(space.census.texts, "texts", () => ({
          handle,
          kind: "TEXT" as const,
          layer,
          style: this.#names.textStyle(target(rec, "style", own)),
          at,
          height: numberAt(rec, "height"),
        }));

        return;
      }

      case "MTEXT": {
        const height = numberAt(rec, "textHeight");
        const text = String(rec.text);
        const heights = text.includes("\\H") ? inlineHeights(text, height) : [];
        space.census.list(space.census.texts, "texts", () => ({
          handle,
          kind: "MTEXT" as const,
          layer,
          style: this.#names.textStyle(target(rec, "style", own)),
          at: pointAt(rec, "insertion"),
          height,
          ...(heights.length > 0 && { inlineHeights: heights }),
        }));

        return;
      }

      case "DIMENSION":
      case "LARGE_RADIAL_DIMENSION":
      case "ARC_DIMENSION": {
        const face = facing(fieldOf.numbers(rec, "extrusion"));
        const [x, y] = pointAt(rec, "textMidpoint");
        const at: Point = face === -1 ? [-x, y] : [x, y];

        const overrides = this.#extended(rec, "ACAD").some(
          (item) => item.code === 0 && item.value === "DSTYLE",
        );

        space.census.list(space.census.dimensions, "dimensions", () => ({
          handle,
          layer,
          style: this.#names.dimensionStyle(target(rec, "style", own)),
          at,
          overrides,
        }));

        return;
      }
    }
  }

  /**
   * A heavy polyline with the vertices it owns, in their order. Once its points reach what its
   * target may still keep, it decodes no more of them and is counted.
   */
  #polyline(i: number, rec: Rec, own: number, type: number, target_: Target): void {
    if (hidden(rec)) return add(target_.other, "invisible");
    const three = type === EXTRA_TYPE.POLYLINE_3D;
    // What a 2D one is comes before what it costs, as in `readDXF`; a 3D one's vertices decide.
    const kind = three ? undefined : polylineKind(rec);

    if (kind !== undefined) {
      if ("other" in kind) return add(target_.other, kind.other);
      add(this.#unread.malformed, kind.malformed);

      return this.#place(i, PLACE.unread);
    }

    const vertices: Rec[] = [];
    let points = 0;
    let over = false;
    let broken = false;
    const room = this.#room(target_);

    for (const [rank, h] of this.#ownedChain(
      rec,
      own,
      "vertices",
      "firstVertex",
      "lastVertex",
    ).entries()) {
      const at = this.#index(h);

      if (at === undefined || this.#seen[at]) continue;
      this.#doc.ranks[at] = rank;

      if (points >= room) {
        over = true;
        break;
      }

      if (this.#doc.types[at] !== (three ? EXTRA_TYPE.VERTEX_3D : EXTRA_TYPE.VERTEX_2D)) {
        this.#seen[at] = 1;
        add(this.#unread.malformed, `${this.#kind(at)} among a polyline's vertices`);
        this.#place(at, PLACE.unread);
        continue;
      }

      const vertex = this.#decode(at);

      if (!vertex) broken = true;
      else {
        this.#place(at, PLACE.model);
        vertices.push(vertex);

        // A spline's frame point is not one of its points, and costs nothing.
        if ((numberAt(vertex, "flags") & 16) === 0) points++;
      }
    }

    const end = this.#index(target(rec, "sequenceEnd", own));

    if (end !== undefined && this.#kind(end) === "SEQEND" && !this.#seen[end]) {
      this.#decode(end, undefined, false);
      this.#place(end, PLACE.housekeeping);
    }

    if (over) return add(target_.other, "past the limit");

    if (broken) {
      add(this.#unread.malformed, "POLYLINE with a vertex that does not read");

      return this.#place(i, PLACE.unread);
    }

    const base = baseOf(rec, own, this.#names);
    const reading = three ? polyline3DOf(rec, vertices, base) : polylineOf(rec, vertices, base);

    if ("entity" in reading) this.#kept(target_, reading.entity);
    else if ("other" in reading) add(target_.other, reading.other);
    else {
      add(this.#unread.malformed, reading.malformed);
      this.#place(i, PLACE.unread);
    }
  }

  /** An insert, with its attributes, which follow it in the file. */
  #insert(
    rec: Rec,
    own: number,
    space: Space | undefined,
    block: BlockDraft | undefined,
    target_: Target | undefined,
  ): void {
    const { insert: plain, face } = insertOf(rec, baseOf(rec, own, this.#names), this.#names, own);

    const insert: ReadInsert & { tags: Record<string, boolean> } = {
      ...plain,
      tags: map<boolean>(),
    };

    // A space lists an insert in any plane, as its census does; a block keeps it flat.
    const place = face !== 0 || !block;
    let keep = target_ !== undefined;

    if (target_ && hidden(rec)) {
      add(target_.other, "invisible");
      keep = false;
    } else if (target_ && face === 0) {
      add(target_.other, "INSERT in 3D");
      keep = false;
    } else if (target_ && brokenNumber(rec)) {
      add(this.#unread.malformed, "INSERT with a number that is not finite");
      keep = false;
    } else if (target_ && pastDoubles(insert)) {
      add(this.#unread.malformed, "INSERT with a number past the doubles");
      keep = false;
    }

    const attributes: ReadAttribute[] | undefined = keep && this.#geometry ? [] : undefined;
    let cost = costOf(insert);
    let over = false;
    let tags = 0;
    this.#ownedChain(rec, own, "attributes", "firstAttribute", "lastAttribute").forEach(
      (h, rank) => {
        const at = this.#index(h);

        if (at === undefined || this.#seen[at]) return;
        this.#doc.ranks[at] = rank;

        if (this.#kind(at) !== "ATTRIB") {
          this.#seen[at] = 1;
          add(this.#unread.malformed, `${this.#kind(at)} among an insert's attributes`);
          this.#place(at, PLACE.unread);

          return;
        }

        if (at !== undefined && this.#paragraphLines.has(at) && !this.#seen[at]) {
          this.#seen[at] = 1;
          this.#place(at, PLACE.housekeeping);

          return;
        }

        const stored = this.#decode(at);

        if (!stored) return;
        const attribute = this.#restored(stored, "ATTRIB", h);
        this.#place(at, PLACE.model);
        const tag = heldText(String(attribute.tag));

        if (tag.length > LONGEST_NAME) {
          add(this.#unread.malformed, `ATTRIB with a tag longer than ${LONGEST_NAME} characters`);

          return;
        }

        if (tag in insert.tags || tags < MAX_TAGS) {
          if (!(tag in insert.tags)) {
            tags++;
            cost += 1 + Math.floor(tag.length / 32);
          }

          const paragraph = fieldOf.record(attribute, "paragraph");
          const text: unknown = (paragraph ?? attribute).text;
          insert.tags[tag] = text !== undefined && String(text) !== "";
        }

        if (!attributes || over || !target_) return;

        if (attributes.length >= MAX_TAGS) {
          add(target_.other, "past the limit");

          return;
        }

        const read = attributeOf(attribute, h, this.#names);

        if ("malformed" in read) add(this.#unread.malformed, read.malformed);
        else if ("other" in read) add(target_.other, read.other);
        else {
          cost += attributeCost(read);

          if (cost > this.#room(target_)) over = true;
          else attributes.push(read);
        }
      },
    );
    const end = this.#index(target(rec, "sequenceEnd", own));

    if (end !== undefined && this.#kind(end) === "SEQEND" && !this.#seen[end]) {
      // Allow 13 unused bits after the handles of a model space insert's SEQEND.
      this.#decode(end, undefined, false);
      this.#place(end, PLACE.housekeeping);
    }

    if (keep && target_) {
      const kept = attributes ? { ...insert, attributes } : insert;

      if (over)
        add(target_.other, this.#outside(target_, insert) ? OUTSIDE_THE_READ : "past the limit");
      else if (this.#kept(target_, kept)) {
        const dictionary = target(rec, "xDictionary", own);

        if (dictionary !== undefined && this.#clipped.length < this.#limits.census)
          this.#clipped.push({ insert: kept, dictionary });
      }
    }

    if (!space || !place || block) return;
    space.census.list(space.census.inserts, "inserts", () => ({
      handle: insert.handle,
      layer: insert.layer,
      block: insert.block,
      at: insert.at,
      scale: insert.scale,
    }));

    if (
      space !== this.#model &&
      space.inserts.length < this.#limits.census &&
      !pastDoubles(insert)
    ) {
      // Without geometry a read keeps no text, a color book's names among it.
      const { colorBook: _book, ...kept } = insert;
      space.inserts.push(this.#geometry ? insert : kept);
    }
  }

  #attributeDefinition(rec: Rec, own: number, block: BlockDraft | undefined): void {
    if (!block) return;

    if (textFacing(rec) === 0) {
      add(block.other, "ATTDEF in 3D");

      return;
    }

    if (brokenNumber(rec)) {
      add(this.#unread.malformed, "ATTDEF with a number that is not finite");

      return;
    }

    const paragraph = paragraphOfAttribute(rec, own, this.#names);

    if (paragraph === null) {
      add(block.other, "ATTDEF of paragraph text in 3D");

      return;
    }

    const value = paragraph ? paragraph.value : heldText(String(rec.text));
    const tag = heldText(String(rec.tag));
    const prompt = heldText(String(rec.prompt));

    const cost =
      4 +
      (paragraph ? 2 + nameCost(paragraph.paragraph.style) : 0) +
      Math.floor((tag.length + value.length + prompt.length) / 32);

    if (!this.#fits(block, cost)) {
      add(block.other, "past the limit");

      return;
    }

    const flags = fieldOf.number(rec, "flags")!;

    const definition: ReadAttributeDefinition = {
      handle: hex(own),
      ...placementOf(rec, own, this.#names),
      tag,
      prompt,
      default: value,
      layer: this.#names.layer(target(rec, "layer", own)),
      invisible: (flags & 1) !== 0 || hidden(rec),
      constant: (flags & 2) !== 0,
      ...(paragraph && { paragraph: paragraph.paragraph }),
    };

    if (pastDoubles(definition)) {
      add(this.#unread.malformed, "ATTDEF with a number past the doubles");

      return;
    }

    this.#spend(block, cost);
    block.attributeDefinitions.push(definition);
  }

  /** An MTEXT whose extension dictionary may lead to fields. */
  #mtext(
    rec: Rec,
    own: number,
    layer: string,
    space: Space | undefined,
    block: BlockDraft | undefined,
  ): void {
    const dictionary = target(rec, "xDictionary", own);

    if (dictionary === undefined) return;

    // An annotative MTEXT has a dictionary too, so the list stops at the limit.
    if (this.mtexts.length >= this.#limits.census) {
      this.#fieldsPast++;

      return;
    }

    this.mtexts.push({
      handle: hex(own),
      dictionary,
      at: pointAt(rec, "insertion"),
      height: numberAt(rec, "textHeight"),
      width: numberAt(rec, "rectWidth"),
      layer,
      space: space?.handle,
      block: block?.name,
    });
  }

  /** The layouts, in the order of the file. */
  #layoutObjects(): void {
    for (let i = 0; i < this.#doc.count; i++) {
      if (
        this.#seen[i] ||
        this.#kind(i) !== "LAYOUT" ||
        (this.#doc.flags[i]! & RECORD.replaced) !== 0
      )
        continue;
      const rec = this.#decode(i);

      if (!rec) continue;
      this.#place(i, PLACE.model);
      const own = this.#doc.handles[i]!;
      const media = fieldOf.text(rec, "paperSize")!;
      const table = fieldOf.text(rec, "styleSheet")!;
      this.layouts.push({
        index: i,
        handle: hex(own),
        name: String(rec.name),
        tab: fieldOf.number(rec, "tabOrder")!,
        blockRecord: target(rec, "blockRecord", own),
        media,
        plotter: String(rec.printer),
        ...(Number.isFinite(rec.paperWidth) &&
          Number.isFinite(rec.paperHeight) && {
            paperSize: [
              fieldOf.number(rec, "paperWidth")!,
              fieldOf.number(rec, "paperHeight")!,
            ] as const,
          }),
        paperUnits: fieldOf.number(rec, "paperUnits")!,
        ...plotScaleOf(fieldOf.number(rec, "realWorldUnits"), fieldOf.number(rec, "drawingUnits")),
        ...(table !== "" && { plotStyleTable: table }),
        plotRotation: fieldOf.number(rec, "plotRotation")!,
      });
    }
  }

  /**
   * Each kept insert's clip: its extension dictionary's `ACAD_FILTER`, a dictionary, and that
   * one's `SPATIAL`, a spatial filter. Two lookups, each decoded once, so a dictionary that names
   * itself ends the chain.
   */
  #insertClips(): void {
    for (const { insert, dictionary } of this.#clipped) {
      const filters = this.#dictionary(dictionary)?.get("ACAD_FILTER");
      const spatial = this.#dictionary(filters)?.get("SPATIAL");
      const outline = this.#spatialFilter(spatial);

      if (outline) insert.clip = { outline };
    }
  }

  /** A spatial filter's outline, decoded once and kept for housekeeping. */
  #spatialFilter(handle: number | undefined): Point[] | undefined {
    if (handle === undefined) return undefined;

    if (this.#spatialFilters.has(handle)) return this.#spatialFilters.get(handle);
    const i = this.#index(handle);

    if (i === undefined || this.#kind(i) !== "SPATIAL_FILTER") return undefined;
    const rec = this.#decode(i);
    const outline = rec && spatialOutline(rec);

    if (rec) this.#place(i, PLACE.housekeeping);
    this.#spatialFilters.set(handle, outline);

    return outline;
  }

  /** Every record no walk reached: counted by kind, or taken as housekeeping. */
  #sweep(): void {
    const doc = this.#doc;

    // The fields of every MTEXT first, so that a field nothing reaches is told from one that is.
    for (let i = 0; i < doc.count; i++) {
      if ((doc.flags[i]! & RECORD.replaced) !== 0) {
        add(this.#unread.malformed, "an object whose handle the object map names again");
        this.#place(i, PLACE.unread);
        this.#seen[i] = 1;
      }
    }

    for (let i = 0; i < doc.count; i++) {
      if (this.#seen[i] || this.#flagged(i)) continue;
      const kind = this.#kind(i);

      if (this.#isEntity(i)) {
        this.#seen[i] = 1;
        // An entity another one owns, such as a vertex of a polyline the model counts but does
        // not read, is kept with it.
        const owner = this.#index(doc.owners[i]);

        if (owner !== undefined && this.#seen[owner] && this.#isEntity(owner))
          this.#place(i, PLACE.housekeeping);
        else {
          add(this.#unread.malformed, `${kind} that no block holds`);
          this.#place(i, PLACE.unread);
        }
      } else if (kind === "FIELD") {
        // Decoded when the fields are walked.
      } else if (kind === "DICTIONARY" || kind === "ACDBDICTIONARYWDFLT") {
        this.#dictionary(doc.handles[i]);

        if (!this.#seen[i]) {
          this.#seen[i] = 1;
          this.#place(i, PLACE.housekeeping);
        }
      } else if (kind === "PDFDEFINITION") {
        // Listed as `readDXF` lists every definition, those nothing names among them.
        if (this.#underlayPage(doc.handles[i]) === undefined && !this.#seen[i]) {
          this.#seen[i] = 1;
          add(this.#unread.objects, kind);
          this.#place(i, PLACE.unread);
        }
      } else if (
        TABLE_HOUSEKEEPING.has(kind) ||
        HOUSEKEEPING.has(kind) ||
        // A 2004 file keeps a DATATABLE for each table, which the CAD app drops on opening it.
        (kind === "DATATABLE" && doc.format.version < R2010)
      ) {
        this.#seen[i] = 1;
        this.#place(i, PLACE.housekeeping);
      } else if (["LAYER", "LTYPE", "STYLE", "DIMSTYLE", "BLOCK_RECORD", "LAYOUT"].includes(kind)) {
        this.#seen[i] = 1;
        add(this.#unread.malformed, `${kind} that its table does not list`);
        this.#place(i, PLACE.unread);
      } else {
        this.#seen[i] = 1;
        add(this.#unread.objects, kind);
        this.#place(i, PLACE.unread);
      }
    }
  }

  /**
   * The record of each edit of tsdraft's, from the dictionary `TSDRAFT` of the named object
   * dictionary: an `XRECORD` for each edit's name, of the mark's format and then each id and the
   * handle it was written with, as groups 1 and 2.
   */
  #editRecords(): ReadEditRecord[] {
    const root = this.#dictionary(this.#handleOf("namedObjectsDictionary"));
    const out: ReadEditRecord[] = [];
    const edits = this.#dictionary(root?.get(MARK_APP));

    for (const [name, h] of edits ?? []) {
      const groups = this.#xrecord(h);

      if (groups === undefined || out.length >= CENSUS_LIMIT) continue;
      out.push({ name, handle: hex(h), additions: recordAdditions(groups) });
    }

    return out;
  }

  /**
   * The groups of an XRECORD, decoded once and kept for housekeeping. Undefined for a handle that
   * is no XRECORD, or one whose data does not parse.
   */
  #xrecord(handle: number | undefined): XrecordGroup[] | undefined {
    const i = this.#index(handle);

    if (i === undefined || this.#kind(i) !== "XRECORD") return undefined;
    const known = this.#xrecords.get(i);

    if (known) return known;
    const rec = this.#decode(i, XRECORD_START, false);

    if (!rec) return undefined;
    let groups: XrecordGroup[];

    try {
      groups = xrecordGroups(fieldOf.numbers(rec, "data")!, this.#doc.format.decode8, this.#budget);
    } catch (e) {
      if (!(e instanceof Malformed)) throw e;
      add(this.#unread.malformed, "XRECORD");
      this.#place(i, PLACE.unread);

      return undefined;
    }

    this.#place(i, PLACE.housekeeping);
    this.#xrecords.set(i, groups);

    return groups;
  }

  /**
   * The groups of an XRECORD of round-trip data for the one record it restores: undefined for the
   * next record that names it, so that what it restores is read once whatever names it.
   */
  #claim(handle: number | undefined): XrecordGroup[] | undefined {
    const i = this.#index(handle);

    if (i === undefined || this.#claimed.has(i)) return undefined;
    const groups = this.#xrecord(handle);

    if (groups) this.#claimed.add(i);

    return groups;
  }

  /** The texts of an XRECORD's groups 3 and then 1, or undefined past `MOST_RESTORED_TEXT`. */
  #joined(groups: readonly XrecordGroup[]): string | undefined {
    let text = "";

    for (const g of groups)
      if ((g.code === 3 || g.code === 1) && isString(g.value)) {
        if (text.length + g.value.length > MOST_RESTORED_TEXT) {
          add(this.#unread.malformed, `round-trip text past ${MOST_RESTORED_TEXT} characters`);

          return undefined;
        }

        text += g.value;
      }

    return text;
  }

  /** The handle of a text style by its name, without regard to case. */
  #styleNamed(name: string): number | undefined {
    if (!this.#stylesByName) {
      this.#stylesByName = new Map();

      for (const [h, n] of this.#styleNames)
        if (!this.#stylesByName.has(n.toUpperCase())) this.#stylesByName.set(n.toUpperCase(), h);
    }

    return this.#stylesByName.get(name.toUpperCase());
  }

  /**
   * What a record's round-trip data holds, by part: a format before R2018 keeps there what a newer
   * format holds in the record itself, in an XRECORD of the record's extension dictionary named
   * `ACAD_XREC_ROUNDTRIP`, each part led by a group 102 of its name.
   */
  #roundTrip(rec: Rec, own: number): Map<string, XrecordGroup[]> {
    const parts = new Map<string, XrecordGroup[]>();
    const dictionary = this.#dictionary(target(rec, "xDictionary", own));
    let part: XrecordGroup[] | undefined;

    for (const group of this.#claim(dictionary?.get("ACAD_XREC_ROUNDTRIP")) ?? []) {
      if (group.code === 102 && isString(group.value) && !parts.has(group.value))
        parts.set(group.value, (part = []));
      else part?.push(group);
    }

    return parts;
  }

  /**
   * Older records can keep round-trip data for an inverted image or wipeout clip and for paragraph
   * text in attributes and their definitions. Restore these forms when reading.
   */
  #restored(rec: Rec, kind: string, own: number): Rec {
    if (this.#doc.format.version >= R2018) return rec;

    if (kind === "ACAD_TABLE" && this.#doc.format.version < R2010) return this.#oldTable(rec, own);

    if (kind === "MTEXT") return this.#columnsRestored(this.#mtextRestored(rec, own), own);

    if (rec.noXDictionary !== 0) return rec;

    if (kind === "ATTRIB" || kind === "ATTDEF") return this.#paragraphRestored(rec, own) ?? rec;

    if (kind === "IMAGE" || kind === "WIPEOUT") return this.#clipRestored(rec, own);

    if (kind === "MULTILEADER") return this.#leaderRestored(rec, own);

    return rec;
  }

  /**
   * A table of the layout before R2010 (spec 20.4.96.1) as R2010's holds it, which the reading of
   * a table takes: its rows, a title first unless the table or its style suppresses it and a
   * header next unless the style does; its columns; its merged ranges; and each cell's content
   * with what it overrides.
   */
  #oldTable(rec: Rec, own: number): Rec {
    const style = this.#oldStyles.get(target(rec, "tableStyle", own) ?? -1) ?? {};
    const overrides = numberAt(rec, "tableOverrides", 0);
    const noTitle = (overrides & 1) !== 0 ? rec.suppressTitle === 1 : style.suppressTitle === 1;
    // Bit 2 of the table's overrides suppresses its header and holds nothing.
    const noHeader = (overrides & 2) !== 0 || style.suppressHeader === 1;
    const columns = fieldOf.numbers(rec, "columnWidths") ?? [];
    const cells = fieldOf.records(rec, "cells") ?? [];
    const merged: Rec[] = [];

    const rows = (fieldOf.numbers(rec, "rowHeights") ?? []).map((height, r) => ({
      height,
      styleId: !noTitle && r === 0 ? 1 : !noHeader && r === (noTitle ? 0 : 1) ? 2 : 3,
      cells: columns.map((_, c) => {
        const cell = cells[r * columns.length + c] ?? {};
        const [wide, tall] = [numberAt(cell, "mergedWidth", 1), numberAt(cell, "mergedHeight", 1)];

        if (cell.merged !== 1 && (wide > 1 || tall > 1))
          merged.push({ top: r, left: c, bottom: r + tall - 1, right: c + wide - 1 });
        const bits = numberAt(cell, "overrides", 0);

        const format: Rec = {
          overrides:
            ((bits & 0x1) !== 0 ? 0x10 : 0) |
            ((bits & 0x8) !== 0 ? 0x20 : 0) |
            ((bits & 0x20) !== 0 ? 0x80 : 0) |
            (cell.autoFit === 1 ? 0x100 : 0),
          propertyFlags: cell.autoFit === 1 ? 0x100 : 0,
          ...(cell.alignment !== undefined && { alignment: cell.alignment }),
          ...(cell.color !== undefined && { color: cell.color }),
          ...(cell.textHeight !== undefined && { textHeight: cell.textHeight }),
          ...(cell.blockScale !== undefined && { blockScale: cell.blockScale }),
        };

        const filled = (bits & 0x4) !== 0 && !((bits & 0x2) !== 0 && cell.noFill === 1);

        const content =
          cell.type === 2
            ? { type: 4, ...(cell.content !== undefined && { block: cell.content }), format }
            : {
                type: 1,
                // From R2007 the cell's value holds its text.
                value: cell.value ?? { flags: 0, dataType: 0, valueString: cell.text ?? "" },
                format,
              };

        return {
          contents: [content],
          style: {
            overrides: filled ? 0x200 : 0,
            ...(filled && { background: cell.fillColor }),
          },
        };
      }),
    }));

    return {
      ...rec,
      content: {
        rows,
        columns: columns.map((width) => ({ width })),
        merged,
        ...(rec.tableStyle !== undefined && { tableStyle: rec.tableStyle }),
      },
    };
  }

  /** A multileader before R2018 with what its round-trip data restores (`leaderRestored`). */
  #leaderRestored(rec: Rec, own: number): Rec {
    return leaderRestored(rec, this.#roundTrip(rec, own), this.#doc.format.version);
  }

  /**
   * Recover paragraph formatting and strike-through from the extension dictionary. Read groups 3
   * then 1 of `ACAD_MTEXT_2008_RT`. From R2007 prefer `ACAD_MTEXT_2013_RT`, which omits the
   * strike-through lines. Ignore that newer entry in earlier formats even when present.
   */
  #mtextRestored(rec: Rec, own: number): Rec {
    if (rec.noXDictionary !== 0) return rec;
    const dictionary = this.#dictionary(target(rec, "xDictionary", own));

    const names =
      this.#doc.format.version < R2007
        ? ["ACAD_MTEXT_2008_RT"]
        : ["ACAD_MTEXT_2013_RT", "ACAD_MTEXT_2008_RT"];

    const name = names.find((n) => dictionary?.has(n));
    const groups = this.#claim(name === undefined ? undefined : dictionary?.get(name));
    const text = groups && this.#joined(groups);

    return text ? { ...rec, text } : rec;
  }

  /**
   * Before R2018, column settings use DXF groups between `ACAD_MTEXT_COLUMN_INFO_BEGIN` and its
   * end marker. `ACAD_MTEXT_COLUMNS_BEGIN` and its end marker enclose handles of subsequent
   * columns. Read the column texts in order as one MTEXT.
   */
  #columnsRestored(rec: Rec, own: number): Rec {
    const items = this.#extended(rec, "ACAD");

    const begin = items.findIndex(
      (x) => x.code === 0 && x.value === "ACAD_MTEXT_COLUMN_INFO_BEGIN",
    );

    if (begin < 0) return rec;
    const info = new Map<number, number>();
    const heights: number[] = [];
    let k = begin + 1;

    for (; k + 1 < items.length && items[k]!.code === 70; k += 2) {
      // SAFETY: `xrecordGroups` decodes the value of a group 70 as a number.
      const code = items[k]!.value as number;
      const value = items[k + 1]!.value;

      if (!isNumber(value)) break;
      info.set(code, value);

      if (code === 50) {
        for (let h = 0; h < value && k + 2 < items.length && items[k + 2]!.code === 40; h++, k++)
          // SAFETY: `xrecordGroups` decodes the value of a group 40 as a number.
          heights.push(items[k + 2]!.value as number);
      }
    }

    const defined = items.findIndex(
      (x) => x.code === 0 && x.value === "ACAD_MTEXT_DEFINED_HEIGHT_BEGIN",
    );

    const height = items[defined + 2];
    let text = String(rec.text ?? "");

    // `#paragraphCopies` has hidden each column from the walk, whichever comes first.
    for (const handle of this.#columnHandles(rec)) {
      const i = this.#index(handle);

      if (i === undefined || handle === own || this.#kind(i) !== "MTEXT") continue;

      if (this.#columnsTaken.has(i)) continue;
      this.#columnsTaken.add(i);
      const stored = this.#peek(i);
      this.#seen[i] = 1;

      if (stored) this.#place(i, PLACE.housekeeping);
      else if (this.#doc.places[i] !== PLACE.unread && !this.#flagged(i)) {
        add(this.#unread.malformed, "MTEXT");
        this.#place(i, PLACE.unread);
      }

      if (!stored) continue;
      const more = String(this.#mtextRestored(stored, handle).text ?? "");

      if (text.length + more.length > MOST_RESTORED_TEXT) {
        add(this.#unread.malformed, `round-trip text past ${MOST_RESTORED_TEXT} characters`);

        return rec;
      }

      text += more;
    }

    return {
      ...rec,
      text,
      columnType: info.get(75) ?? 0,
      autoHeight: info.get(79) ?? 1,
      columnHeightCount: info.get(76) ?? 0,
      flowReversed: info.get(78) ?? 0,
      columnWidth: info.get(48) ?? 0,
      gutter: info.get(49) ?? 0,
      columnHeights: heights,
      ...(defined >= 0 && isNumber(height?.value) && { rectHeight: height.value }),
    };
  }

  /**
   * An image's or a wipeout's inverted clip in a format before R2010, which the record holds as a
   * polygon around it, and its round-trip data as the clip and the polygon it compares with.
   */
  #clipRestored(rec: Rec, own: number): Rec {
    const parts = this.#roundTrip(rec, own);

    const points = (name: string): number[][] =>
      (parts.get(name) ?? []).flatMap((g) =>
        g.code === 10 && Array.isArray(g.value) ? [g.value.slice(0, 2)] : [],
      );

    const clip = points("ACAD_INVERTEDCLIP_ROUNDTRIP");
    const compare = points("ACAD_INVERTEDCLIP_ROUNDTRIP_COMPARE");
    const held = fieldOf.points(rec, "clipPoints") ?? [];

    const closed = (ring: readonly number[][]): boolean =>
      ring.length > 0 && ring[0]![0] === ring.at(-1)![0] && ring[0]![1] === ring.at(-1)![1];

    // Each closes on its first point, which the record leaves out of the polygon it compares with.
    const same =
      compare.length === held.length + 1 &&
      closed(compare) &&
      held.every((p, k) => p[0] === compare[k]![0] && p[1] === compare[k]![1]);

    if (clip.length < 4 || !closed(clip) || !same) return rec;
    const ring = clip.slice(0, -1);

    return {
      ...rec,
      clipType: 2,
      clipCount: ring.length,
      clipPoints: ring,
      clipMode: 1,
    };
  }

  /**
   * In a format before R2018, the records that draw for an older program the further lines of each
   * paragraph attribute, which its `ACAD_MLATT` lists by handle, and from R2007 the lines of an
   * MTEXT's strike-through, which its `ACAD_MTEXT_STRIKE_RT` lists, so that the spaces and blocks
   * leave them out wherever they come in their order.
   */
  #paragraphCopies(): void {
    if (this.#doc.format.version >= R2018) return;
    // Each XRECORD once, however many dictionaries name it.
    const done = new Set<number>();
    // The extension dictionary of each record that holds round-trip data, by its index, 0 for none.
    const extensions = new Map<number, number>();

    const lines = (handle: number | undefined, by: number, kinds: readonly string[]) => {
      const at = this.#index(handle);

      if (at === undefined || done.has(at)) return [];

      if (!kinds.includes(this.#kind(by))) return [];
      done.add(at);

      return this.#xrecord(handle) ?? [];
    };

    for (let i = 0; i < this.#doc.count; i++) {
      if (this.#kind(i) === "MTEXT") {
        // Only an MTEXT that reads whole, as the walk reads it, takes its columns.
        const whole = this.#peek(i);

        for (const handle of whole ? this.#columnHandles(whole) : []) {
          const column = this.#index(handle);

          this.#leaveOut(column, i, ["MTEXT"]);
        }

        continue;
      }

      if (this.#kind(i) !== "DICTIONARY" || this.#flagged(i)) continue;
      const by = this.#index(this.#doc.owners[i]);

      // Only the extension dictionary of the record it names its owner, read once however many
      // dictionaries name that owner.
      if (by === undefined || !ROUND_TRIP_OWNERS.has(this.#kind(by))) continue;
      let extension = extensions.get(by);

      if (extension === undefined) {
        const own = this.#peek(by);
        extension = (own && target(own, "xDictionary", this.#doc.handles[by]!)) ?? 0;
        extensions.set(by, extension);
      }

      if (extension === 0 || extension !== this.#doc.handles[i]) continue;
      const dictionary = this.#dictionary(this.#doc.handles[i]);

      if (!dictionary) continue;
      // Only the lines of a paragraph attribute whose XRECORD the read takes the paragraph from.
      const attribute = lines(dictionary.get("ACAD_MLATT"), by, ["ATTRIB", "ATTDEF"]);
      const start = attribute.findIndex((g) => g.code === 1 && g.value === "Embedded Object");
      const type = attribute[0]?.code === 70 ? attribute[0].value : undefined;
      const head = attribute.slice(0, Math.max(start, 0));

      const restores =
        start >= 0 && (type === 2 || type === 4) && isString(head.find((g) => g.code === 2)?.value);

      const strikes =
        this.#doc.format.version >= R2007
          ? lines(dictionary.get("ACAD_MTEXT_STRIKE_RT"), by, ["MTEXT"])
          : [];

      if (restores) this.#leaveOutNamed(head, by, PARAGRAPH_LINES);
      this.#leaveOutNamed(strikes, by, ["LINE"]);
    }
  }

  /**
   * Leaves out the record `line` of the round-trip data of record `by` where it is of a kind such
   * data names and has `by`'s owner: a handle in a file's data can name any record.
   */
  #leaveOut(line: number | undefined, by: number, kinds: readonly string[]): void {
    const owners = this.#doc.owners;

    if (
      line !== undefined &&
      line !== by &&
      kinds.includes(this.#kind(line)) &&
      owners[line] !== 0 &&
      owners[line] === owners[by]
    )
      this.#paragraphLines.add(line);
  }

  /** `#leaveOut` of each record round-trip data names by a group 340. */
  #leaveOutNamed(groups: readonly XrecordGroup[], by: number, kinds: readonly string[]): void {
    for (const g of groups)
      if (g.code === 340 && isNumber(g.value)) this.#leaveOut(this.#index(g.value), by, kinds);
  }

  /**
   * An attribute or a definition of paragraph text in a format before R2018, which holds it as one
   * of a single line under a tag of its own, and the paragraph in an XRECORD of its extension
   * dictionary named `ACAD_MLATT`: its type, its tag, then the multiline text's DXF groups after a
   * group 1 of "Embedded Object". The CAD app reads it as R2018 holds it: the tag and the
   * paragraph from the XRECORD, the definition aligned at the paragraph's point by its
   * attachment, and the text led by `\W` of the single line's width factor where that is not 1 and
   * the text sets none first.
   */
  #paragraphRestored(rec: Rec, own: number): Rec | undefined {
    const dictionary = this.#dictionary(target(rec, "xDictionary", own));
    const groups = this.#claim(dictionary?.get("ACAD_MLATT"));

    if (!groups) return undefined;
    const start = groups.findIndex((g) => g.code === 1 && g.value === "Embedded Object");
    const type = groups[0]?.code === 70 ? groups[0].value : undefined;
    const head = groups.slice(0, Math.max(start, 0));
    const tag = head.find((g) => g.code === 2)?.value;

    if (start < 0 || (type !== 2 && type !== 4) || !isString(tag)) return undefined;

    // The further lines, each a single line of its own in the block or the insert, which the
    // CAD app leaves out when it reads the paragraph.
    const by = this.#index(own);

    if (by !== undefined) this.#leaveOutNamed(head, by, PARAGRAPH_LINES);

    const mtext = groups.slice(start + 1);

    const value = (code: number): XrecordGroup["value"] | undefined =>
      mtext.find((g) => g.code === code)?.value;

    const number = (code: number, otherwise: number): number => {
      const v = value(code);

      return isNumber(v) && Number.isFinite(v) ? v : otherwise;
    };

    const point = (code: number, otherwise: readonly number[]): number[] => {
      const v = value(code);

      return Array.isArray(v) && v.length === 3 ? [...v] : [...otherwise];
    };

    const text = this.#joined(mtext);

    if (text === undefined) return undefined;
    const styleName = value(7);
    const style = isString(styleName) ? this.#styleNamed(styleName) : undefined;
    const widthFactor = isNumber(rec.widthFactor) ? rec.widthFactor : 1;
    const insertion = point(10, [0, 0, 0]);
    const attachment = number(71, 1);

    const paragraph: Rec = {
      insertion,
      extrusion: point(210, [0, 0, 1]),
      xAxis: point(11, [1, 0, 0]),
      rectWidth: number(41, 0),
      rectHeight: number(46, 0),
      textHeight: number(40, 0),
      attachment,
      drawingDirection: number(72, 1),
      text:
        (widthFactor !== 1 && !text.startsWith("\\W") ? `\\W${widthFactor.toFixed(4)};` : "") +
        text,
      style: style !== undefined ? { code: 5, value: style } : fieldOf.handle(rec, "style")!,
      lineSpacingStyle: number(73, 1),
      lineSpacingFactor: number(44, 1),
    };

    const column = (attachment - 1) % 3;
    const row = Math.floor((attachment - 1) / 3);

    return {
      ...rec,
      tag,
      attributeType: type,
      paragraph,
      dataFlags: fieldOf.number(rec, "dataFlags")! & ~0xc2,
      // The single line's points are in its own plane, which a mirrored one turns over.
      alignmentX: textFacing(rec) === -1 ? -insertion[0]! : insertion[0]!,
      alignmentY: insertion[1]!,
      horizontalAlignment: column >= 0 && column <= 2 ? column : 0,
      verticalAlignment: row >= 0 && row <= 2 ? 3 - row : 0,
    };
  }

  /** A field object, decoded once. */
  #field(handle: number): FieldObject | undefined {
    const known = this.#fields.get(handle);

    if (known) return known;
    const i = this.#index(handle);

    if (i === undefined || this.#kind(i) !== "FIELD") return undefined;
    const rec = this.#decode(i, FIELD_HELD_FIELDS);

    if (!rec) return undefined;
    this.#place(i, PLACE.model);

    const evaluation = rec.evaluationOptions;
    // A code within `FIELD_STRING` is held for the census whatever the budget, as the census
    // holds it in a read that gives no text of fields.

    const code: string | typeof TOO_LONG =
      isString(rec.code) && rec.code.length <= FIELD_STRING ? rec.code : TOO_LONG;

    const field: FieldObject = {
      evaluator: String(rec.evaluator),
      code,
      // Whether a picture may work it out, decided once for each field.
      worked: isString(code) && isNumber(evaluation) && workedKind(code, evaluation),
      // A read that gives no text of fields holds no saved value.
      value: this.#fieldText ? this.#fieldValue(rec.valueString) : TOO_LONG,
      ...(isNumber(evaluation) &&
        Number.isSafeInteger(evaluation) &&
        evaluation >= 0 && { evaluation }),
      children: targets(rec, "children", handle),
    };

    for (const [rank, child] of field.children.entries()) {
      const at = this.#index(child);

      if (at !== undefined && this.#doc.ranks[at] === -1) this.#doc.ranks[at] = rank;
    }

    this.#fields.set(handle, field);

    return field;
  }

  /**
   * A field's saved value as the reader holds it: as decoded, within `FIELD_STRING`,
   * which the decoder passes a longer one over within, and within the read's `FIELD_CHARS`.
   */
  #fieldValue(value: Value | undefined): FieldString {
    // A text of 4,097 bytes with no 0 at its end reads one past the limit.
    if (!isString(value) || value.length > FIELD_STRING) return TOO_LONG;

    if (value.length > this.#fieldChars) {
      this.#fieldChars = 0;

      return SPENT;
    }

    this.#fieldChars -= value.length;

    return heldText(value);
  }

  /**
   * The text of the fields an `MTEXT` of `value` shows, from its extension dictionary: none where
   * it shows none, `"not kept"` where they are not what `fieldText` holds or the work left,
   * `left`, ran out, and the work it took. `spent` is true where `FIELD_CHARS` ran out first.
   */
  #fieldTextOf(value: string, dictionary: number, left: number): FieldTextFound {
    if (left < 2) return { text: "not kept", work: 0 };
    const fields = this.#dictionary(dictionary)?.get("ACAD_FIELD");

    if (fields === undefined) return { text: undefined, work: 1 };
    const top = this.#dictionary(fields)?.get("TEXT");
    const root = top === undefined ? undefined : this.#field(top);
    const count = root?.children.length ?? 0;

    if (root === undefined || root.evaluator !== "_text" || count < 1 || count > FIELD_PARTS)
      return { text: "not kept", work: 2 };

    if (left < 2 + count) return { text: "not kept", work: left };
    let spent = false;
    const parts: FieldText["parts"][number][] = [];

    for (const handle of root.children) {
      const child = this.#field(handle);

      if (child === undefined) continue;
      spent ||= child.value === SPENT;

      if (
        child.children.length === 0 &&
        isString(child.code) &&
        isString(child.value) &&
        child.evaluation !== undefined
      )
        parts.push({ code: child.code, value: child.value, evaluation: child.evaluation });
    }

    const work = 2 + count;

    if (spent) return { text: "not kept", work, spent };

    if (parts.length !== count || !isString(root.code)) return { text: "not kept", work };
    // Each text a field is given to is charged for it, before its template is compared.
    let cost = root.code.length;

    for (const p of parts) cost += p.code.length + p.value.length;

    if (cost > this.#fieldChars) {
      this.#fieldChars = 0;

      return { text: "not kept", work, spent: true };
    }

    this.#fieldChars -= cost;

    const template = heldText(root.code);

    return placedParts(template, parts, value) !== undefined
      ? { text: { template, parts }, work }
      : { text: "not kept", work };
  }

  /**
   * The `MTEXT`s the census lists whose fields a picture may work out, judged on the fields alone,
   * each with how many, by `handleKey`: a first pass keeps no text of a space. Within `FIELD_WORK`
   * fields looked at.
   */
  fieldReach(): ReadonlyMap<string, number> {
    const reach = new Map<string, number>();
    let work = FIELD_WORK;

    for (const { handle, dictionary } of this.mtexts) {
      const fields = this.#dictionary(dictionary)?.get("ACAD_FIELD");
      const top = this.#dictionary(fields)?.get("TEXT");
      const root = top === undefined ? undefined : this.#field(top);
      // A handle as the core keys one: its hexadecimal digits in capitals, as `hex` writes them.
      const key = handle;

      if (key === undefined || root === undefined || root.children.length > FIELD_PARTS) continue;
      work -= 1 + root.children.length;

      if (work < 0) break;
      let n = 0;

      for (const child of root.children) {
        if (this.#field(child)?.worked === true) n++;
      }

      if (n > 0) reach.set(key, n);
    }

    return reach;
  }

  #finish(
    sha256: string,
    bytes: number,
    measurement: number | undefined,
    variables: {
      msltscale: number | undefined;
      wipeoutFrame: number | undefined;
      pdfFrame: number | undefined;
    },
  ): DrawingRead {
    const v = this.#vars;
    const header: Mutable<ReadHeader> = {};

    const number = (name: string): number | undefined =>
      isNumber(v[name]) && Number.isFinite(v[name]) ? v[name] : undefined;

    const insunits = number("INSUNITS");

    if (insunits !== undefined) header.insunits = insunits;
    const seed = handleValue(v["HANDSEED"]);

    if (seed !== undefined) header.handseed = seed;

    if (measurement !== undefined) header.measurement = measurement;
    const ltscale = number("LTSCALE");

    if (ltscale !== undefined) header.ltscale = ltscale;
    const psltscale = number("PSLTSCALE");

    if (psltscale !== undefined) header.psltscale = psltscale;
    const { msltscale, wipeoutFrame } = variables;

    if (msltscale !== undefined) header.msltscale = msltscale;

    if (wipeoutFrame !== undefined) header.wipeoutFrame = wipeoutFrame;
    const dimscale = number("DIMSCALE");

    if (dimscale !== undefined) header.dimscale = dimscale;
    const pdmode = number("PDMODE");

    if (pdmode !== undefined) header.pdmode = pdmode;
    const pdsize = number("PDSIZE");

    if (pdsize !== undefined) header.pdsize = pdsize;
    const dimstyle = this.#handleOf("DIMSTYLE");

    if (dimstyle !== undefined && this.#dimstyleNames.has(dimstyle))
      header.dimstyle = this.#dimstyleNames.get(dimstyle)!;
    const textstyle = this.#handleOf("TEXTSTYLE");

    if (textstyle !== undefined && this.#styleNames.has(textstyle))
      header.textstyle = this.#styleNames.get(textstyle)!;
    const clayer = this.#handleOf("CLAYER");

    if (clayer !== undefined && this.#layerNames.has(clayer))
      header.clayer = this.#layerNames.get(clayer)!;

    const paperSpace = this.#handleOf("paperSpaceBlock");
    const layouts: ReadLayout[] = [];
    const spaceOfLayout = new Map<number, string>();

    for (const draft of this.layouts.toSorted((a, b) => a.tab - b.tab)) {
      // A paper space is one layout's: another that names it as well gets none of what it holds,
      // so no list of the file is given out twice.
      const shared = draft.blockRecord !== undefined && spaceOfLayout.has(draft.blockRecord);

      if (shared) add(this.#unread.malformed, "a layout whose paper space another layout has");

      const space =
        draft.blockRecord === undefined || shared ? undefined : this.#spaces.get(draft.blockRecord);

      if (draft.blockRecord !== undefined && !shared) {
        spaceOfLayout.set(draft.blockRecord, draft.name);

        if (!this.layoutSpaces.has(draft.name))
          this.layoutSpaces.set(draft.name, draft.blockRecord);
      }

      // The model tab's layout is model space's, which the read holds as `model`.
      if (space === this.#model || draft.name.toUpperCase() === "MODEL") {
        this.#doc.places[draft.index] = PLACE.housekeeping;
        continue;
      }

      const { index: _index, handle, name, tab, blockRecord: _, ...rest } = draft;
      layouts.push({
        handle,
        name,
        tab,
        ...rest,
        // The first viewport of a paper space is its layout's own view of its paper, and where that
        // cannot be told every viewport is kept.
        viewports: (space?.viewports ?? []).filter((v) => v.handle !== space?.own),
        inserts: space?.inserts ?? [],
        census: (space?.census ?? new Census(0)).done(),
        ...(this.#geometry &&
          (space === undefined || this.#keepsSpace(space)) && {
            entities: space?.entities ?? [],
            ...this.#ordered(space),
            other: space?.other ?? map<number>(),
            ...(space && space.unread.length > 0 && { unread: space.unread }),
          }),
      });
    }

    // A CAD program can assign a layout to an otherwise empty paper space when opening a drawing
    // saved without layouts.
    for (const space of this.#spaces.values())
      if (space.own === null)
        add(this.#unread.malformed, "a paper space whose own viewport cannot be told");

    for (const space of this.#spaces.values())
      if (
        space !== this.#model &&
        !spaceOfLayout.has(space.handle) &&
        Object.keys(space.census.layers).length > 0
      )
        add(this.#unread.malformed, "paper space with no layout");

    const opensAt = this.#opensAt(paperSpace, spaceOfLayout);
    const { fields, otherFields } = this.#readFields(spaceOfLayout);

    return {
      format: READ_FORMAT,
      sha256,
      bytes,
      version: VERSION_CODES[this.#doc.format.version] ?? "AC1032",
      // Before R2007, code page 30 denotes ANSI_1252.
      ...(this.#doc.format.decode8
        ? {
            ...(this.#doc.format.codePage === 30 && { codepage: "ANSI_1252" }),
            encoding: "windows-1252",
          }
        : { encoding: "utf-16le" }),
      fileFormat: "dwg",
      header,
      layers: this.layers,
      linetypes: this.linetypes,
      textStyles: this.textStyles,
      dimensionStyles: this.dimensionStyles,
      leaderStyles: this.leaderStyles,
      tableStyles: this.tableStyles,
      edits: this.#edits,
      blocks: this.blocks.map((draft): ReadBlock => {
        const { block: _, sorts: _sorts, ownRoom: _own, ...block } = draft;

        return { ...block, ...this.#ordered(draft) };
      }),
      xrefs: this.xrefs,
      images: this.images,
      underlays: this.#underlayList(),
      ...(variables.pdfFrame === 0 && { underlayFrame: false as const }),
      ...(variables.pdfFrame === 2 && { underlayFrame: "screen" as const }),
      model: {
        census: (this.#model?.census ?? new Census(0)).done(),
        ...(this.#geometry && {
          entities: this.#model?.entities ?? [],
          ...this.#ordered(this.#model),
          other: this.#model?.other ?? map<number>(),
          ...(this.#model && this.#model.unread.length > 0 && { unread: this.#model.unread }),
        }),
      },
      layouts,
      fields,
      otherFields,
      unread: this.#unread,
      ...(opensAt !== undefined && { opensAt }),
      ...(this.#part && { only: this.#part.filter.part }),
      ...(this.#ownBlocks.size > 0 && { blocksAsked: [...this.#ownBlocks] }),
    };
  }

  /**
   * The view the file opens at: model space's `*Active` view when `TILEMODE` is 1, and otherwise
   * the view of its paper the header's paper space keeps in its first viewport.
   */
  #opensAt(
    paperSpace: number | undefined,
    layoutOf: ReadonlyMap<number, string>,
  ): ReadView | undefined {
    if (this.#vars.TILEMODE !== 0) return this.#activeView;
    const name = paperSpace === undefined ? undefined : layoutOf.get(paperSpace);
    const space = paperSpace === undefined ? undefined : this.#spaces.get(paperSpace);
    const sheet = space?.viewports.find((v) => v.handle === space.own);

    if (name === undefined || sheet === undefined) return undefined;
    const width = sheet.height > 0 ? (sheet.viewHeight * sheet.width) / sheet.height : 0;

    if (!Number.isFinite(width)) return undefined;

    return {
      layout: name,
      center: sheet.viewCenter,
      height: sheet.viewHeight,
      width,
    };
  }

  /** The fields each MTEXT shows, walked from its dictionary, as `readDXF` walks them. */
  #readFields(layoutOf: ReadonlyMap<number, string>): FieldsRead {
    const fields: ReadField[] = [];
    const otherFields: Record<string, number> = map();
    const reached = new Set<number>();
    let work = FIELD_WORK;
    let exhausted = false;

    for (const mtext of this.mtexts) {
      const fieldDictionary = this.#dictionary(mtext.dictionary)?.get("ACAD_FIELD");
      const top = this.#dictionary(fieldDictionary)?.get("TEXT");

      if (top === undefined) continue;

      if (work <= 0) {
        this.#fieldsPast++;
        exhausted = true;
        continue;
      }

      const seen = new Set<number>();
      const stack = [top];
      let cut = false;

      while (stack.length > 0 && work > 0) {
        const handle = stack.pop()!;

        if (seen.has(handle) || reached.has(handle)) continue;
        work--;
        seen.add(handle);
        reached.add(handle);
        const field = this.#field(handle);

        if (!field) continue;

        if (!isString(field.code)) {
          if (field.evaluator !== "_text") add(otherFields, "other");
        } else if (field.evaluator !== "_text") {
          const kind = fieldKind(field.code);

          if (kind === undefined) add(otherFields, field.code === "" ? "empty" : "other");
          else if (!keptField(field.code)) add(otherFields, kind);
          else if (fields.length >= this.#limits.census) this.#fieldsPast++;
          else {
            const layout =
              mtext.space === undefined || this.#spaces.get(mtext.space) === this.#model
                ? undefined
                : layoutOf.get(mtext.space);

            fields.push({
              handle: hex(handle),
              code: field.code,
              text: {
                handle: mtext.handle,
                at: mtext.at,
                height: mtext.height,
                width: mtext.width,
                layer: mtext.layer,
                ...(layout !== undefined && { layout }),
                ...(mtext.block !== undefined && { block: mtext.block }),
              },
            });
          }
        }

        if (field.children.length > 0 && field.children.length >= work) cut = true;
        work -= field.children.length;

        for (let k = field.children.length - 1; k >= 0 && work > 0; k--)
          stack.push(field.children[k]!);
      }

      if (stack.length > 0 || cut) {
        this.#fieldsPast++;
        exhausted = true;
      }
    }

    // A field of a TEXT or an attribute, or one nothing reaches, is counted, not read.
    const doc = this.#doc;

    for (let i = 0; i < doc.count; i++) {
      if (this.#kind(i) !== "FIELD" || (doc.flags[i]! & RECORD.replaced) !== 0) continue;
      const handle = doc.handles[i]!;

      if (reached.has(handle)) continue;
      const field = this.#field(handle);

      if (field && field.evaluator !== "_text")
        add(otherFields, exhausted ? "past the limit" : "not on an MTEXT");
    }

    // Each MTEXT kept is given the text of its fields, within the budget the census left.
    let past = 0;

    for (const { entity, dictionary } of this.#fieldMtexts) {
      const found = this.#fieldTextOf(entity.value, dictionary, work);
      work -= found.work;

      if (found.text === undefined) continue;

      if (found.spent) past++;
      setFieldText(entity, found.text);
    }

    if (past > 0) add(otherFields, "field text past the limit", past);

    if (this.#fieldsPast > 0) add(otherFields, "past the limit", this.#fieldsPast);

    return { fields, otherFields };
  }
}

/** A true color's three channels, from its 0xRRGGBB. */
const rgbOf = (c: number): [number, number, number] => [(c >> 16) & 255, (c >> 8) & 255, c & 255];

/** The view of a `*Active` record of the viewport table, from its center, target and twist. */
function activeView(rec: Rec): Omit<ReadView, "layout"> | undefined {
  const height = fieldOf.number(rec, "viewHeight")!;
  const width = fieldOf.number(rec, "viewWidth")!;
  const twist = inDegrees(fieldOf.number(rec, "viewTwist")!);
  const [cx = 0, cy = 0] = fieldOf.numbers(rec, "viewCenter")!;
  const [tx = 0, ty = 0] = fieldOf.numbers(rec, "viewTarget")!;
  const t = (-twist * Math.PI) / 180;

  const center: Point = [
    tx + cx * Math.cos(t) - cy * Math.sin(t),
    ty + cx * Math.sin(t) + cy * Math.cos(t),
  ];

  return [...center, width, height].every(Number.isFinite) ? { center, height, width } : undefined;
}
