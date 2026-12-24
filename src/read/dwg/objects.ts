// Reads the object map and the frame of each object (ODA spec 20.1, 20.2 and chapter 23), each
// held to the bytes of its section.
import { crc16 } from "./checksum.ts";
import type { Field, Rec } from "./schema.ts";
import { BitReader, Malformed, modularChar, modularHandle, modularShort } from "./bits.ts";
import { keyOf } from "./handles.ts";
import { decodeFields, noteFinite, RECORD_WORDS, type DecodeBudget } from "./decode.ts";
import { schemaFor } from "./schemas.ts";
import { R2010 } from "./schema.ts";
import {
  FORMAT_2018,
  finishLayout,
  openStreams,
  type StreamLayout,
  type TextFormat,
} from "./sections.ts";

export interface MapEntry {
  /** The handle's key (`./handles.ts`). */
  handle: number;
  offset: number;
}

export interface MapSection {
  size: number;
  crcOk: boolean;
  entries: number;
}

/** The object map's entries, and its sections. */
export interface ObjectMap {
  entries: MapEntry[];
  sections: MapSection[];
}

/** Optional per-read decoder. A refused part is read here for its precise diagnostic.
 * Frames are requested in offset order, skipping those inside an earlier record.
 * An undefined frame is broken. */
export interface FieldsRead {
  rec: Rec;
  layout: StreamLayout;
  /** What the fields charge a budget. */
  words: number;
  /** True where every number the record holds was read and is finite. */
  finite?: boolean;
}

/** The start of a record, with each reference its handle stream lists. */
export interface StartRead extends FieldsRead {
  references?: readonly { code: number; handle: number }[];
}

export interface ObjectReader {
  /** The file's SHA-256, in lowercase hex. */
  sha256?(file: Uint8Array): string;
  /** A complete result with its charge, or undefined to retry with field diagnostics. */
  decode?(
    raw: RawObject,
    fields: readonly Field[],
    remaining: number,
    /** The fields that start `fields`, where the caller needs only those. */
    common?: readonly Field[],
  ): FieldsRead | undefined;
  /**
   * The start of a record as `decode` reads it, with the references of its handle stream where
   * they all read. `takes` says which types start with `fields`.
   */
  start?(
    raw: RawObject,
    fields: readonly Field[],
    remaining: number,
    takes: (type: number) => boolean,
  ): StartRead | undefined;
  mapPart(data: Uint8Array, remaining: number): { entries: MapEntry[]; crcOk: boolean } | undefined;
  frames(
    data: Uint8Array,
    entries: readonly MapEntry[],
    order: readonly number[],
    format: TextFormat,
  ): (index: number) => RawObject | undefined;
}

/**
 * The entries of the object map, in the order of the map. Throws `Malformed` for a part whose
 * size or pairs run past the section, for a map with no empty part to end it, and for one of more
 * than `most` entries.
 */
export function readObjectMap(
  data: Uint8Array,
  most = Number.POSITIVE_INFINITY,
  reader?: ObjectReader,
): ObjectMap {
  const entries: MapEntry[] = [];
  const sections: MapSection[] = [];
  let at = 0;

  for (;;) {
    if (at + 2 > data.length) throw new Malformed("the object map has no empty part to end it");
    const size = (data[at]! << 8) | data[at + 1]!;
    const end = at + size;

    if (size < 2 || end + 2 > data.length)
      throw new Malformed(`a part of the object map at ${at} runs past the map`);
    const first = entries.length;
    const part = reader?.mapPart(data.subarray(at, end + 2), most - first);
    let crcOk: boolean;

    if (part && part.entries.length <= Math.ceil(most - first)) {
      crcOk = part.crcOk;

      for (const entry of part.entries) entries.push(entry);
    } else {
      const crc = (data[end]! << 8) | data[end + 1]!;
      crcOk = crc16(0xc0c1, data, at, end) === crc;
      let handle = 0n;
      let offset = 0;
      let p = at + 2;

      while (p < end) {
        let dh: bigint;
        let dl: number;
        [dh, p] = modularHandle(data, p, end);
        [dl, p] = modularChar(data, p, true, end);
        handle += dh;
        offset += dl;

        if (entries.length >= most)
          throw new Malformed(`the object map lists more than ${most} objects`);
        entries.push({ handle: keyOf(handle), offset });
      }
    }

    sections.push({ size, crcOk, entries: entries.length - first });
    at = end + 2;

    if (size === 2) return { entries, sections };
  }
}

export interface RawObject {
  handle: number;
  offset: number;
  /** Size in bytes from the MS, CRC excluded. */
  size: number;
  /** Byte offset in the section of the first data byte, after MS and MC. */
  dataStart: number;
  handleStreamBits: number;
  type: number;
  crcOk: boolean;
  /** The whole record: MS, MC, data and CRC. */
  bytes: Uint8Array;
  /** Reader positioned after the object type, and before R2010 after the data's size. */
  reader: BitReader;
  format: TextFormat;
}

/**
 * The frame of the record an entry points at. Throws `Malformed` for a record whose sizes run
 * past the section or past each other. From R2010 the record states the size of its handle stream
 * and its type as an `OT`; before, the type is a bitshort and a raw long after it states the bits
 * before the handle stream (spec 20.1).
 */
export function readRawObject(
  data: Uint8Array,
  entry: MapEntry,
  format: TextFormat = FORMAT_2018,
): RawObject {
  if (!(Number.isInteger(entry.offset) && entry.offset >= 0 && entry.offset < data.length))
    throw new Malformed(`an object at ${entry.offset}, outside the section`);
  let p = entry.offset;
  let size: number;
  let hsBits = 0;
  [size, p] = modularShort(data, p);

  if (format.version >= R2010) [hsBits, p] = modularChar(data, p, false);
  const dataStart = p;
  const end = dataStart + size;

  if (end + 2 > data.length)
    throw new Malformed(`the object at ${entry.offset} runs past the section`);
  const reader = new BitReader(data, dataStart * 8, end * 8);
  let type: number;

  if (format.version >= R2010) type = reader.ot();
  else {
    type = reader.bs();
    hsBits = size * 8 - reader.rl();

    if (hsBits < 0) throw new Malformed(`the object at ${entry.offset} has data past it`);
  }

  if (hsBits > size * 8 || dataStart * 8 + size * 8 - hsBits < reader.pos)
    throw new Malformed(`the object at ${entry.offset} has a handle stream past it`);
  // The checksum after the frame holds, so that a record that does not costs no pass over it.
  const crc = data[end]! | (data[end + 1]! << 8);
  const crcOk = crc16(0xc0c1, data, entry.offset, end) === crc;

  return {
    handle: entry.handle,
    offset: entry.offset,
    size,
    dataStart,
    handleStreamBits: hsBits,
    type,
    crcOk,
    bytes: data.subarray(entry.offset, end + 2),
    reader,
    format,
  };
}

export interface DecodedObject {
  raw: RawObject;
  /** DXF class name for class-based types. */
  className: string | undefined;
  rec: Rec | undefined;
  layout: StreamLayout | undefined;
  /** Why the object could not be decoded cleanly, if it could not. */
  problem: string | undefined;
}

export { schemaFor };

/**
 * Decodes one object with `fields`, its type's layout by default. With `whole`, the default, the
 * layout must read its data, string and handle streams to their ends; without it, a layout of
 * the object's start reads just that. What it builds is charged to `budget` where one is given.
 * With `common`, the fields the layout starts with, the record may leave out those after them.
 */
export function decodeObject(
  raw: RawObject,
  classNames: ReadonlyMap<number, string>,
  fields: readonly Field[] | undefined = undefined,
  whole = true,
  budget?: DecodeBudget,
  reader?: ObjectReader,
  common?: readonly Field[],
): DecodedObject {
  const className = classNames.get(raw.type);
  const layout = fields ?? schemaFor(raw.type, className);

  if (!layout) return { raw, className, rec: undefined, layout: undefined, problem: "no schema" };
  const result = reader?.decode?.(raw, layout, budget?.left ?? Number.POSITIVE_INFINITY, common);

  if (result) {
    budget?.take(result.words, "");

    if (result.finite) noteFinite(result.rec);

    return {
      raw,
      className,
      rec: result.rec,
      layout: result.layout,
      problem: whole ? leftOver(result.layout) : undefined,
    };
  }

  const end = (raw.dataStart + raw.size) * 8;
  let rec: Rec | undefined;
  let streams: StreamLayout | undefined;
  let problem: string | undefined;

  try {
    const { s, layout: opened } = openStreams(
      raw.reader.data,
      raw.reader.pos,
      end - raw.handleStreamBits,
      end,
      raw.format,
    );

    streams = opened;
    s.budget = budget;
    budget?.take(RECORD_WORDS, "");
    rec = decodeFields(layout, s);
    finishLayout(s, opened);
    problem = whole ? leftOver(opened) : undefined;
  } catch (e) {
    if (!(e instanceof Malformed || e instanceof TypeError || e instanceof RangeError)) throw e;
    problem = e.message;
    rec = undefined;
  }

  return { raw, className, rec, layout: streams, problem };
}

/**
 * Why a record whose data is read to `dataEnd` is not read to the end of each of its streams, or
 * undefined when it is: what a whole decode refuses.
 */
export function leftOver(l: StreamLayout, dataEnd = l.dataEnd): string | undefined {
  const dataStop = l.textStart >= 0 ? l.textStart : l.flagBit;

  if (dataEnd !== dataStop)
    return `data read to ${dataEnd - l.dataStart}, stream is ${dataStop - l.dataStart} bits`;

  if (l.textStart >= 0 && l.textRead !== l.textEnd)
    return `text read to ${l.textRead}, ends ${l.textEnd}`;

  if (l.end - l.handleEnd >= 8) return `${l.end - l.handleEnd} bits left in the handle stream`;

  return undefined;
}

/**
 * The bit a decoded record's last byte is padded with after its handles: 1, as the leading CAD
 * app writes it, or 0, as some files of the 2018 format hold it. A record with no padding, or one
 * padded with both, gives 1.
 */
export function paddingOf(d: DecodedObject): 0 | 1 {
  const layout = d.layout;

  if (!layout || layout.handleEnd >= layout.end) return 1;
  const data = d.raw.reader.data;
  let ones = 0;

  for (let bit = layout.handleEnd; bit < layout.end; bit++)
    ones += (data[bit >> 3]! >> (7 - (bit & 7))) & 1;

  return ones === 0 ? 0 : 1;
}
