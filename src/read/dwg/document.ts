// Index every AcDb:AcDbObjects record in typed arrays, even for an unknown type. Keep the handle,
// owner, type, byte range and references together so the reader can follow links by handle.
import { handleText } from "../model.ts";
import type { Eed, Field, Rec } from "./schema.ts";
import { f, fieldOf, isHandle, countOf, graphicsCount, equalTo, R2010, R2013 } from "./schema.ts";
import { BitReader, Malformed } from "./bits.ts";
import { GROWTH_WORDS, RECORD_WORDS, type DecodeBudget } from "./decode.ts";
import type { Container } from "./container.ts";
import { handleOf, keyOf, LIMIT, shifted } from "./handles.ts";
import { decodeObject, readObjectMap, readRawObject, type ObjectReader } from "./objects.ts";
import { SECTIONS_2018, type SectionFormat } from "./sections.ts";

/** What the document knows of a record, as bits of `flags`. */
export const RECORD = {
  /** Its frame does not fit the section, or another record holds its bytes. */
  broken: 1,
  /** Its CRC does not match. */
  crc: 2,
  /** A later entry of the map names its handle again, and takes its place. */
  replaced: 4,
  /** Its references do not all parse, so it is taken to refer to anything. */
  anything: 8,
  /** Its own handle is not the one its entry gives. */
  otherHandle: 16,
} as const;

/** Where a reference is held. */
export const HELD = { handles: 0, data: 1, extendedData: 2 } as const;

/** What the reader did with each record, which the model's test holds to the document. */
export const PLACE = { none: 0, model: 1, housekeeping: 2, unread: 3 } as const;

export interface DwgDocument {
  /** The file's bytes. */
  readonly file: Uint8Array;
  /** Its sections, with their stored pages and their data. */
  readonly container: Container;
  /** The format its records are in. */
  readonly format: SectionFormat;
  /** The data of `AcDb:AcDbObjects`. */
  readonly objects: Uint8Array;
  /** How many records there are: one for each entry of the object map, in the order of offsets. */
  readonly count: number;
  /** Each record's handle, as its entry gives it, as a key (`./handles.ts`). */
  readonly handles: Float64Array;
  /** Where each record starts in `objects`, and how many bytes it holds, its CRC included. */
  readonly offsets: Float64Array;
  readonly lengths: Uint32Array;
  /** Each record's type number; a number of 500 and more names a class of `classNames`. */
  readonly types: Uint16Array;
  /**
   * Each record's owner, or 0 for none or not known. A record whose frame does not read gets the
   * owner whose list names it from `readDWG`'s walk, so it is known once the read has run.
   */
  readonly owners: Float64Array;
  /**
   * Each record's place in its owner's list, or -1 where the owner keeps none or the reader reads
   * none of it, such as the vertices of a polyline of a kind it does not read.
   */
  readonly ranks: Int32Array;
  /** Bits of `RECORD`. */
  readonly flags: Uint8Array;
  /** What the reader did with each record, from `PLACE`. */
  readonly places: Uint8Array;
  /** The references of record `i` are `refStarts[i]` up to `refStarts[i + 1]`. */
  readonly refStarts: Uint32Array;
  readonly refHandles: Float64Array;
  /**
   * Each reference's code (spec 2.13): 2 soft owner, 3 hard owner, 4 soft pointer and 5 hard
   * pointer, and 6, 8, 0xA and 0xC for a handle stored against the record's own. A reference held
   * in data has the code its group code gives it.
   */
  readonly refCodes: Uint8Array;
  /** Where each reference is held, from `HELD`. */
  readonly refHeld: Uint8Array;
  /**
   * The DXF group code of each reference held in data, such as 320 or 330 in an XRECORD's and 1005
   * in extended data, which says what an edit keeps of it, and 0 for one in the handle stream.
   */
  readonly refGroups: Uint16Array;
  /** The handles the header holds. */
  readonly headerRefs: Float64Array;
  /** The DXF name of each class, by its number. */
  readonly classNames: ReadonlyMap<number, string>;
  /** The record that holds a handle: the last entry of the map that names it. */
  readonly byHandle: ReadonlyMap<number, number>;
  /** How many records hold references past the most the document lists. */
  readonly referencesPast: number;
  /** How many parts of the object map have a CRC that does not match. */
  readonly mapCrcBad: number;
}

/**
 * At the limit, the reference arrays occupy about 330 MB. Treat each additional record as
 * potentially referring to any object and count it in `referencesPast`.
 */
export const MOST_REFERENCES = 1 << 25;

/** Cap object map entries below the 2^24 keys at which V8's Map throws a RangeError. */
export const MOST_OBJECTS = 1 << 22;

/** An entity's start, as far as the owner it stores (spec 20.2). */
const ENTITY_START: readonly Field[] = [
  f("handle", "XH"),
  f("eed", "EED"),
  f("hasGraphics", "B"),
  f("graphicsSize", "BLL", { from: R2010, when: equalTo("hasGraphics", 1) }),
  f("graphicsSize", "RL", { before: R2010, when: equalTo("hasGraphics", 1) }),
  f("graphics", "RC", {
    when: equalTo("hasGraphics", 1),
    count: graphicsCount,
  }),
  f("entityMode", "BB"),
];

/** An object's start, as far as its extended data (spec 20.1). */
const OBJECT_START: readonly Field[] = [f("handle", "XH"), f("eed", "EED")];

/** The fixed types that are entities (spec 20.3). */
export function isEntityType(type: number): boolean {
  return (
    (type >= 1 && type <= 0x2f && type !== 0x2a) ||
    type === 0x4a ||
    type === 0x4d ||
    type === 0x4e ||
    type === 0x1f2
  );
}

/** The type of the XRECORD, which a file may also give as a class. */
const XRECORD = 0x4f;

/** Grows a typed array to hold at least `n` items. */
function grown<T extends Float64Array | Uint8Array | Uint16Array>(array: T, n: number): T {
  if (n <= array.length) return array;
  // SAFETY: the constructor of a typed array makes one of the same type.
  const next = new (array.constructor as new (n: number) => T)(Math.max(n, array.length * 2));
  next.set(array);

  return next;
}

/** A reference past the most a document lists. */
class PastMost extends Malformed {}

class References {
  readonly most: number;
  constructor(most: number) {
    this.most = most;
  }
  handles = new Float64Array(1024);
  codes = new Uint8Array(1024);
  held = new Uint8Array(1024);
  groups = new Uint16Array(1024);
  count = 0;
  add(handle: number, code: number, held: number, group = 0): void {
    if (handle === 0) return;

    if (this.count >= this.most) throw new PastMost("too many references");
    this.handles = grown(this.handles, this.count + 1);
    this.codes = grown(this.codes, this.count + 1);
    this.held = grown(this.held, this.count + 1);
    this.groups = grown(this.groups, this.count + 1);
    this.handles[this.count] = handle;
    this.codes[this.count] = code;
    this.held[this.count] = held;
    this.groups[this.count] = group;
    this.count++;
  }
}

/**
 * The key of a reference's handle, from its code and the key of the record that holds it (spec
 * 2.13), or undefined for a code that is not a reference's.
 */
export function absolute(code: number, value: number, own: number): number | undefined {
  switch (code) {
    case 2:
    case 3:
    case 4:
    case 5:
      return value;
    case 6:
      return shifted(own, 1);
    case 8:
      return shifted(own, -1);
    // The offset is read as a handle is, so a key: its own value, exact past 2^53 too.
    case 0xa:
      return shifted(own, handleOf(value));
    case 0xc:
      return shifted(own, -handleOf(value));
    default:
      return undefined;
  }
}

/**
 * Read handle references up to the padding. The last partial byte can hold any bits. Longer
 * padding must be all ones, as after the SEQEND of an insert in model space. Throw `Malformed` for
 * any other remainder or an invalid reference code. Charge each reference to `budget` when given.
 */
function streamReferences(
  r: BitReader,
  own: number,
  refs: References,
  budget?: DecodeBudget,
): number | undefined {
  let first: number | undefined;
  let n = 0;

  while (r.left >= 8) {
    const start = r.pos;

    if (r.bits(8) === 0xff) {
      // Padding: every bit left is a one.
      while (r.left > 0)
        if (r.bit() !== 1) throw new Malformed("the handle stream's padding holds a zero");
      break;
    }

    r.pos = start;
    const { code, value } = r.handle();
    const handle = absolute(code, value, own);

    if (handle === undefined)
      throw new Malformed(`a reference of code ${code} in the handle stream`);

    budget?.take(RECORD_WORDS, "references");

    if (n++ === 0) first = handle;
    refs.add(handle, code, HELD.handles);
  }

  return first;
}

/** An eight-byte handle is little-endian in XRECORD data and big-endian in extended data. */
function eightBytes(bytes: ArrayLike<number>, at: number, highFirst: boolean): number {
  if (at + 8 > bytes.length) throw new Malformed("a handle runs past its data");
  let v = 0n;

  for (let i = 0; i < 8; i++) v = (v << 8n) | BigInt(bytes[highFirst ? at + i : at + 7 - i]!);

  return keyOf(v);
}

type GroupKind =
  | "text"
  | "point"
  | "double"
  | "short"
  | "long"
  | "huge"
  | "bit"
  | "byte"
  | "binary"
  | "handle";

/** The kind of value of a DXF group code (DXF Reference, "Group Code Value Types"). */
function kindOf(c: number): GroupKind {
  if ((c >= 0 && c <= 9) || c === 100 || c === 102 || c === 105) return "text";

  if ((c >= 300 && c <= 309) || (c >= 410 && c <= 419) || (c >= 430 && c <= 439)) return "text";

  if ((c >= 470 && c <= 479) || c === 999 || (c >= 1000 && c <= 1009)) return "text";

  if ((c >= 10 && c <= 39) || (c >= 110 && c <= 139) || (c >= 210 && c <= 239)) return "point";

  if (c >= 1010 && c <= 1039) return "point";

  if ((c >= 40 && c <= 59) || (c >= 140 && c <= 149) || (c >= 460 && c <= 469)) return "double";

  if (c >= 1040 && c <= 1059) return "double";

  if ((c >= 60 && c <= 79) || (c >= 170 && c <= 179) || (c >= 270 && c <= 279)) return "short";

  // Groups 280 through 289 occupy one byte each in an XRECORD.
  if (c >= 280 && c <= 289) return "byte";

  if ((c >= 370 && c <= 389) || (c >= 400 && c <= 409) || (c >= 1060 && c <= 1070)) return "short";

  if ((c >= 90 && c <= 99) || (c >= 420 && c <= 429) || (c >= 440 && c <= 459) || c === 1071)
    return "long";

  if (c >= 160 && c <= 169) return "huge";

  if (c >= 290 && c <= 299) return "bit";

  if (c >= 310 && c <= 319) return "binary";

  if (isHandleCode(c)) return "handle";
  throw new Malformed(`group code ${c} in an XRECORD`);
}

const SIZES: Readonly<Record<GroupKind, number>> = {
  text: 0,
  point: 24,
  double: 8,
  short: 2,
  long: 4,
  huge: 8,
  bit: 1,
  byte: 1,
  binary: 0,
  handle: 8,
};

/**
 * The size of a value of a DXF group code, as an XRECORD's data holds it. A string is a short count
 * and that many UTF-16 units from R2007, and before it a short count, a byte of the code page and
 * that many bytes (spec 20.4.104); `eightBit` is for the formats before R2007.
 */
function valueSize(kind: GroupKind, bytes: Uint8Array, at: number, eightBit: boolean): number {
  if (kind === "text") {
    if (at + 2 > bytes.length) throw new Malformed("a string's length runs past its data");
    const n = bytes[at]! | (bytes[at + 1]! << 8);

    return eightBit ? 3 + n : 2 + 2 * n;
  }

  if (kind === "binary") {
    if (at >= bytes.length) throw new Malformed("a binary chunk's length runs past its data");

    return 1 + bytes[at]!;
  }

  return SIZES[kind];
}

/** The DXF group codes of handles (DXF Reference, "Group Code Value Types"). */
function isHandleCode(c: number): boolean {
  return (c >= 320 && c <= 369) || (c >= 390 && c <= 399) || c === 480 || c === 481;
}

/** The spec 2.13 code of a handle a group code holds: owners for 350 to 369, else pointers. */
const codeOf = (c: number): number =>
  c >= 350 && c <= 359
    ? 2
    : c >= 360 && c <= 369
      ? 3
      : (c >= 340 && c <= 349) || (c >= 390 && c <= 399)
        ? 5
        : 4;

/** Each group of an XRECORD's data: its code and where its value starts. */
function xrecordItems(
  bytes: Uint8Array,
  eightBit: boolean,
  budget?: DecodeBudget,
): { code: number; kind: GroupKind; at: number; size: number }[] {
  const items: { code: number; kind: GroupKind; at: number; size: number }[] = [];

  for (let at = 0; at < bytes.length;) {
    const start = at;

    try {
      if (at + 2 > bytes.length) throw new Malformed("an XRECORD's data ends inside a code");
      const code = ((bytes[at]! | (bytes[at + 1]! << 8)) << 16) >> 16;
      at += 2;
      const kind = kindOf(code);
      const size = valueSize(kind, bytes, at, eightBit);

      if (at + size > bytes.length) throw new Malformed("an XRECORD's value runs past its data");
      budget?.take(RECORD_WORDS + GROWTH_WORDS, "data");
      items.push({ code, kind, at, size });
      at += size;
    } catch (e) {
      if (!(e instanceof Malformed)) throw e;
      throw new Malformed(`${e.message}, at byte ${start} of ${bytes.length}`);
    }
  }

  return items;
}

/**
 * An XRECORD's data, and whether the file's data storage holds it (spec 20.4.104). Throws
 * `Malformed` for a record whose fields do not read.
 */
function xrecordData(
  raw: ReturnType<typeof readRawObject>,
  budget?: DecodeBudget,
  reader?: ObjectReader,
) {
  const d = decodeObject(raw, new Map(), XRECORD_START, false, budget, reader);

  if (d.problem !== undefined || !d.rec) throw new Malformed(d.problem ?? "no XRECORD");
  const data = fieldOf.numbers(d.rec, "data")!;
  budget?.take(RECORD_WORDS + Math.ceil(data.length / 8), "data");

  return {
    bytes: Uint8Array.from(data),
    stored: d.rec.hasDataStoreData === 1,
  };
}

/**
 * An XRECORD stores pairs of a raw short group code and a value (spec 20.4.104). Handles take
 * eight bytes, least significant first, in the data stream only. Group 1005 can also name a handle
 * in text, as in DXF.
 */
function xrecordReferences(
  bytes: Uint8Array,
  eightBit: boolean,
  refs: References,
  budget?: DecodeBudget,
): void {
  for (const { code, at } of xrecordItems(bytes, eightBit, budget))
    if (isHandleCode(code)) refs.add(eightBytes(bytes, at, false), codeOf(code), HELD.data, code);
    else if (code === 1005) {
      const handle = handleText(textAt(bytes, at, eightBit), LIMIT);

      if (handle !== undefined) refs.add(keyOf(BigInt(`0x${handle}`)), 4, HELD.data, code);
    }
}

/** The text of a value of a text group at `at`, which `xrecordItems` has held to the data. */
function textAt(bytes: Uint8Array, at: number, eightBit: boolean): string {
  const n = bytes[at]! | (bytes[at + 1]! << 8);
  const units = eightBit ? bytes.subarray(at + 3, at + 3 + n) : new Uint16Array(n);

  if (!eightBit)
    for (let k = 0; k < n; k++) units[k] = bytes[at + 2 + 2 * k]! | (bytes[at + 3 + 2 * k]! << 8);
  let s = "";

  for (let k = 0; k < n; k += 4096) s += String.fromCharCode(...units.subarray(k, k + 4096));

  return s;
}

/** A group of an XRECORD: a text, a number, a point, a handle's key, or a binary chunk's bytes. */
export interface XrecordGroup {
  readonly code: number;
  readonly value: string | number | readonly number[];
}

/**
 * The groups of an XRECORD's data, each value as its group code's kind holds it. `decode8` is the
 * code page of a format before R2007. Throws `Malformed` for data that does not parse. What it
 * builds is charged to `budget`.
 */
export function xrecordGroups(
  data: readonly number[],
  decode8: ((bytes: Uint8Array) => string) | undefined,
  budget?: DecodeBudget,
): XrecordGroup[] {
  budget?.take(RECORD_WORDS + Math.ceil(data.length / 8), "data");
  const bytes = Uint8Array.from(data);
  const dv = new DataView(bytes.buffer);

  return xrecordItems(bytes, decode8 !== undefined, budget).map(({ code, kind, at, size }) => {
    budget?.take(RECORD_WORDS + GROWTH_WORDS + valueWords(kind, size), "data");

    switch (kind) {
      case "handle":
        return { code, value: eightBytes(bytes, at, false) };
      case "binary":
        return { code, value: [...bytes.subarray(at + 1, at + size)] };
      case "point":
        return { code, value: [0, 8, 16].map((k) => dv.getFloat64(at + k, true)) };
      case "double":
        return { code, value: dv.getFloat64(at, true) };
      case "huge":
        return { code, value: Number(dv.getBigInt64(at, true)) };
      case "long":
        return { code, value: dv.getInt32(at, true) };
      case "short":
        return { code, value: dv.getInt16(at, true) };
      case "bit":
      case "byte":
        return { code, value: bytes[at]! };
      case "text": {
        const n = dv.getUint16(at, true);

        if (decode8) return { code, value: decode8(bytes.subarray(at + 3, at + 3 + n)) };

        return { code, value: textAt(bytes, at, false) };
      }
    }
  });
}

/** About what the value of a group of `size` bytes builds, past the group's own object. */
function valueWords(kind: GroupKind, size: number): number {
  switch (kind) {
    case "text":
      return 4 + Math.ceil(size / 4);
    case "binary":
      return 6 + size;
    case "point":
      return 9;
    case "double":
    case "huge":
      return 2;
    default:
      return 0;
  }
}

export const XRECORD_START: readonly Field[] = [
  f("handle", "XH"),
  f("eed", "EED"),
  f("reactorCount", "BL"),
  f("noXDictionary", "B"),
  f("hasDataStoreData", "B", { from: R2013 }),
  f("size", "BL"),
  f("data", "RC", { count: countOf("size") }),
];

/** The size of the value of an extended data item of a code (spec chapter 28, R2007 and later). */
function itemSize(code: number, data: readonly number[], at: number, bytes: boolean): number {
  switch (code) {
    case 0: {
      // Before R2007 a byte count, a short of the code page and the bytes (spec chapter 28).
      if (bytes) {
        if (at >= data.length) throw new Malformed("an extended string's length runs past it");

        return 3 + data[at]!;
      }

      if (at + 2 > data.length) throw new Malformed("an extended string's length runs past it");

      return 2 + 2 * (data[at]! | (data[at + 1]! << 8));
    }

    case 2:
      return 1;
    case 3:
    case 5:
      return 8;
    case 4:
      if (at >= data.length) throw new Malformed("an extended binary chunk's length runs past it");

      return 1 + data[at]!;
    case 70:
      return 2;
    case 71:
      return 4;
    default:
      if (code >= 10 && code <= 13) return 24;

      if (code >= 40 && code <= 42) return 8;
      throw new Malformed(`extended data code ${code}`);
  }
}

/**
 * Each item of an application's extended data: its code, less 1000, and where its value starts.
 * `bytes` is for the formats before R2007, which hold a string in bytes.
 */
export function extendedItems(
  data: readonly number[],
  bytes = false,
  budget?: DecodeBudget,
): { code: number; at: number }[] {
  const items: { code: number; at: number }[] = [];

  for (let at = 0; at < data.length;) {
    const code = data[at++]!;
    const size = itemSize(code, data, at, bytes);

    if (at + size > data.length) throw new Malformed("an extended value runs past its data");
    budget?.take(RECORD_WORDS + GROWTH_WORDS, "eed");
    items.push({ code, at });
    at += size;
  }

  return items;
}

/** The layer and entity handles extended data holds, its codes 3 and 5 (spec chapter 28). */
function extendedReferences(
  eed: readonly Eed[],
  own: number,
  refs: References,
  eightBit: boolean,
  budget?: DecodeBudget,
): void {
  for (const { app, data } of eed) {
    // Each application's data names its APPID by a reference of code 5 (spec chapter 28).
    const appid = absolute(app.code, app.value, own);

    if (appid === undefined) throw new Malformed(`an application of code ${app.code}`);
    refs.add(appid, app.code, HELD.extendedData);

    for (const { code, at } of extendedItems(data, eightBit, budget))
      if (code === 3 || code === 5)
        refs.add(eightBytes(data, at, true), code === 3 ? 5 : 4, HELD.extendedData, 1000 + code);
  }
}

/** The class number's DXF name and whether it is an entity's, from `AcDb:Classes`. */
export interface ClassInfo {
  readonly name: string;
  readonly entity: boolean;
}

/** The header's handles a document needs: every one it references, and the two spaces. */
export interface DocumentHeader {
  refs: readonly number[];
  paperSpace: number;
  modelSpace: number;
}

/** An entity's owner: the space its mode names, or else the first handle its stream gives. */
function ownerOf(
  mode: number | undefined,
  header: DocumentHeader,
  first: number | undefined,
): number {
  switch (mode) {
    case 1:
      return header.paperSpace;
    case 2:
      return header.modelSpace;
    default:
      return first ?? 0;
  }
}

/**
 * Builds the document from the sections: each entry of the object map in the order of offsets,
 * its frame, its owner and its references. `paperSpace` and `modelSpace` are the header's, the
 * owners of entities that store none. What it decodes is charged to `budget`.
 */
export function buildDocument(
  file: Uint8Array,
  container: Container,
  objects: Uint8Array,
  map: Uint8Array,
  classes: ReadonlyMap<number, ClassInfo>,
  header: DocumentHeader,
  mostObjects = MOST_OBJECTS,
  mostReferences = MOST_REFERENCES,
  format: SectionFormat = SECTIONS_2018,
  budget?: DecodeBudget,
  reader?: ObjectReader,
): DwgDocument {
  const { entries: listed, sections: mapParts } = readObjectMap(map, mostObjects, reader);
  // The last entry of a handle takes its place (spec 20.2).
  const last = new Map<number, number>();
  listed.forEach((e, i) => last.set(e.handle, i));
  // In the order of offsets, and of two entries at one offset the one that takes its handle's
  // place first, so that it reads the record and the other is the one left out.
  const replaced = (i: number): number => (last.get(listed[i]!.handle) === i ? 0 : 1);

  const order = listed
    .map((_, i) => i)
    .sort((a, b) => listed[a]!.offset - listed[b]!.offset || replaced(a) - replaced(b) || a - b);

  const frame = reader?.frames(objects, listed, order, format);
  const count = order.length;
  const handles = new Float64Array(count);
  const offsets = new Float64Array(count);
  const lengths = new Uint32Array(count);
  const types = new Uint16Array(count);
  const owners = new Float64Array(count);
  const ranks = new Int32Array(count).fill(-1);
  const flags = new Uint8Array(count);
  const refStarts = new Uint32Array(count + 1);
  const refs = new References(mostReferences);
  const byHandle = new Map<number, number>();
  const classNames = new Map<number, string>();

  for (const [n, c] of classes) classNames.set(n, c.name);
  const isEntity = (type: number): boolean => classes.get(type)?.entity ?? isEntityType(type);
  const isObject = (type: number): boolean => !isEntity(type);
  const room = (): number => budget?.left ?? Number.POSITIVE_INFINITY;
  /** Where the record before ends, so that one inside it is not read. */
  let reached = 0;
  let past = 0;

  for (let i = 0; i < count; i++) {
    const at = order[i]!;
    const entry = listed[at]!;
    handles[i] = entry.handle;
    offsets[i] = entry.offset;
    refStarts[i] = refs.count;

    if (last.get(entry.handle) !== at) flags[i]! |= RECORD.replaced;
    else byHandle.set(entry.handle, i);

    if (entry.offset < reached) {
      flags[i]! |= RECORD.broken;
      continue;
    }

    let raw: ReturnType<typeof readRawObject> | undefined;

    try {
      raw = frame ? frame(i) : readRawObject(objects, entry, format);
    } catch (e) {
      if (!(e instanceof Malformed)) throw e;
    }

    if (!raw) {
      flags[i]! |= RECORD.broken;
      continue;
    }

    lengths[i] = raw.bytes.length;
    reached = entry.offset + raw.bytes.length;
    types[i] = raw.type;

    if (!raw.crcOk) flags[i]! |= RECORD.crc;
    const kind = classes.get(raw.type);
    const entity = isEntity(raw.type);
    const fields = entity ? ENTITY_START : OBJECT_START;
    const known = reader?.start?.(raw, fields, room(), entity ? isEntity : isObject);

    if (known) budget?.take(known.words, "");

    const start: { rec: Rec | undefined; problem?: string | undefined } =
      known ?? decodeObject(raw, classNames, fields, false, budget);

    if (start.problem !== undefined || !start.rec) {
      flags[i]! |= RECORD.broken | RECORD.anything;
      continue;
    }

    const own = fieldOf.handle(start.rec, "handle")!.value;

    if (own !== entry.handle) flags[i]! |= RECORD.otherHandle;
    const mode = entity ? fieldOf.number(start.rec, "entityMode") : 0;

    try {
      let first: number | undefined;
      const listed = known?.references;

      if (listed && listed.length * RECORD_WORDS <= room()) {
        first = listed[0]?.handle;

        for (const { code, handle } of listed) {
          budget?.take(RECORD_WORDS, "references");
          refs.add(handle, code, HELD.handles);
        }
      } else {
        const end = (raw.dataStart + raw.size) * 8;
        const stream = new BitReader(objects, end - raw.handleStreamBits, end);
        first = streamReferences(stream, own, refs, budget);
      }

      owners[i] = ownerOf(mode, header, first);
      const eightBit = format.decode8 !== undefined;
      extendedReferences(fieldOf.eed(start.rec, "eed")!, own, refs, eightBit, budget);

      if (raw.type === XRECORD || kind?.name === "XRECORD")
        xrecordReferences(xrecordData(raw, budget, reader).bytes, eightBit, refs, budget);
    } catch (e) {
      if (!(e instanceof Malformed)) throw e;
      flags[i]! |= RECORD.anything;

      if (refs.count >= mostReferences) past++;
    }
  }

  refStarts[count] = refs.count;

  return {
    file,
    container,
    format,
    objects,
    count,
    handles,
    offsets,
    lengths,
    types,
    owners,
    ranks,
    flags,
    places: new Uint8Array(count),
    refStarts,
    refHandles: refs.handles.subarray(0, refs.count),
    refCodes: refs.codes.subarray(0, refs.count),
    refHeld: refs.held.subarray(0, refs.count),
    refGroups: refs.groups.subarray(0, refs.count),
    headerRefs: Float64Array.from(header.refs.filter((h) => h !== 0)),
    classNames,
    byHandle,
    referencesPast: past,
    mapCrcBad: mapParts.filter((part) => !part.crcOk).length,
  };
}

/** Why the references of a record the document takes to refer to anything do not all read. */
export interface Unread {
  readonly why: string;
  /**
   * The data of an XRECORD that is all that does not read: its handle stream and extended data
   * read whole, the document lists every reference of both, and the file's data storage holds none
   * of its data. A handle in it is the value of a handle's group code, 8 bytes lowest first.
   */
  readonly data?: Uint8Array;
}

/**
 * Why the references of record `i` do not all read, read again as `buildDocument` reads them,
 * with its start an entity's where `entity` is true, up to as many as the document lists of it.
 * What it decodes is charged to `budget` where one is given.
 */
export function unreadOf(
  doc: DwgDocument,
  i: number,
  entity: boolean,
  budget?: DecodeBudget,
): Unread {
  let raw: ReturnType<typeof readRawObject>;

  try {
    raw = readRawObject(
      doc.objects,
      { handle: doc.handles[i]!, offset: doc.offsets[i]! },
      doc.format,
    );
  } catch (e) {
    if (!(e instanceof Malformed)) throw e;

    return { why: `its frame does not read: ${e.message}` };
  }

  const start = decodeObject(
    raw,
    doc.classNames,
    entity ? ENTITY_START : OBJECT_START,
    false,
    budget,
  );

  if (start.problem !== undefined || !start.rec)
    return { why: `its start does not read: ${start.problem ?? "no record"}` };
  const own = fieldOf.handle(start.rec, "handle")!.value;
  const eightBit = doc.format.decode8 !== undefined;
  const refs = new References(doc.refStarts[i + 1]! - doc.refStarts[i]!);
  let part = "handle stream";
  let data: Uint8Array | undefined;

  try {
    const end = (raw.dataStart + raw.size) * 8;
    streamReferences(
      new BitReader(doc.objects, end - raw.handleStreamBits, end),
      own,
      refs,
      budget,
    );
    part = "extended data";
    extendedReferences(fieldOf.eed(start.rec, "eed")!, own, refs, eightBit, budget);

    if (raw.type === XRECORD || doc.classNames.get(raw.type) === "XRECORD") {
      part = "data";
      const { bytes, stored } = xrecordData(raw, budget);

      if (!stored && listed(doc, i, refs)) data = bytes;
      xrecordReferences(bytes, eightBit, refs, budget);
    }
  } catch (e) {
    if (e instanceof PastMost) return { why: "it holds references past the most a read lists" };

    if (!(e instanceof Malformed)) throw e;

    return { why: `its ${part} does not read: ${e.message}`, ...(data && { data }) };
  }

  return { why: "it holds references past the most a read lists" };
}

/** True when the document lists for record `i` the references `refs` holds, and no others. */
function listed(doc: DwgDocument, i: number, refs: References): boolean {
  const from = doc.refStarts[i]!;

  if (doc.refStarts[i + 1]! - from !== refs.count) return false;

  for (let k = 0; k < refs.count; k++)
    if (
      doc.refHandles[from + k] !== refs.handles[k] ||
      doc.refCodes[from + k] !== refs.codes[k] ||
      doc.refHeld[from + k] !== refs.held[k] ||
      doc.refGroups[from + k] !== refs.groups[k]
    )
      return false;

  return true;
}

/** The header's handles: every field of the header that is one. */
export function headerReferences(vars: Rec): number[] {
  const out: number[] = [];

  for (const value of Object.values(vars)) {
    if (isHandle(value) && value.code >= 2 && value.code <= 5) out.push(value.value);
  }

  return out;
}
