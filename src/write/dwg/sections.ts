// Encoders for the contents of each data section other than the objects themselves. Layouts follow
// the ODA spec chapter named at each function, with the corrections the comments give.
import { BitWriter, modularChar } from "./bits.ts";
import { crc16 } from "../../read/dwg/checksum.ts";
import { CLASS_FIELDS, CLASSES_HEAD_FIELDS } from "../../read/dwg/class-schema.ts";
import { encodeFields, newStreams } from "./encode-fields.ts";
import { HEADER_FIELDS } from "../../read/dwg/header-schema.ts";
import { CRC16_SEED, joinStreams } from "./object-frame.ts";
import { num, type Rec } from "../../read/dwg/schema.ts";

/** Sentinel that opens AcDb:Header (spec chapter 9). The closing one is its complement. */
const HEADER_SENTINEL = [
  0xcf, 0x7b, 0x1f, 0x23, 0xfd, 0xde, 0x38, 0xa9, 0x5f, 0x7c, 0x68, 0xb8, 0x4e, 0x6d, 0x33, 0x5f,
];

/** Sentinel that opens AcDb:Classes (spec 10.2). The closing one is its complement. */
const CLASSES_SENTINEL = [
  0x8d, 0xa1, 0xc4, 0xb8, 0xc4, 0xa9, 0xf8, 0xc5, 0xc0, 0xdc, 0xf4, 0x5f, 0xe7, 0xcf, 0xb6, 0x8a,
];

/**
 * Wraps bit-coded data the way AcDb:Header and AcDb:Classes are wrapped: sentinel, a 64-bit
 * byte count, the data, a CRC-16 over count and data, and the complemented sentinel.
 */
function sentinelSection(
  sentinel: readonly number[],
  data: Uint8Array,
  trailingZeros: number,
): Uint8Array {
  const out = new Uint8Array(16 + 8 + data.length + 2 + 16 + trailingZeros);
  const dv = new DataView(out.buffer);
  out.set(sentinel, 0);
  dv.setUint32(16, data.length, true);
  dv.setUint32(20, 0, true); // high half of the size
  out.set(data, 24);
  const end = 24 + data.length;
  dv.setUint16(end, crc16(CRC16_SEED, out, 16, end), true);

  for (let i = 0; i < 16; i++) out[end + 2 + i] = ~sentinel[i]! & 0xff;

  return out;
}

/**
 * Lays out a record that starts with its own size in bits: a raw long that counts every bit
 * from its own first bit up to the handle stream.
 */
function sizedRecord(
  encode: (s: ReturnType<typeof newStreams>) => void,
  padBit: 0 | 1,
  afterHandles?: (w: BitWriter) => void,
): Uint8Array {
  const s = newStreams();
  s.data.rl(0); // patched below
  encode(s);

  if (afterHandles) afterHandles(s.handles);
  const { bytes, handleStart } = joinStreams(s, padBit);
  new DataView(bytes.buffer).setUint32(0, handleStart, true);

  return bytes;
}

/**
 * AcDb:Header (spec chapter 9). After the handle stream the leading CAD app writes four bitshorts
 * that differ on every save, and then the bits 10101. `unknownShorts` are those four values.
 */
export function encodeHeaderSection(
  vars: Rec,
  unknownShorts: readonly number[] = [0, 0, 0, 0],
): Uint8Array {
  return sentinelSection(HEADER_SENTINEL, headerPayload(vars, unknownShorts), 0);
}

/** The data between the size and CRC, for alternate section writers. */
export function headerPayload(
  vars: Rec,
  unknownShorts: readonly number[] = [0, 0, 0, 0],
): Uint8Array {
  return sizedRecord(
    (s) => encodeFields(HEADER_FIELDS, vars, s),
    0,
    (w) => {
      for (const v of unknownShorts) w.bs(v);
      w.bits(0b10101, 5);
    },
  );
}

/** AcDb:Classes (spec 10.2). The section ends with eight zero bytes after the sentinel. */
export function encodeClassesSection(classes: readonly Rec[]): Uint8Array {
  return sentinelSection(CLASSES_SENTINEL, classesPayload(classes), 8);
}

export function classesPayload(classes: readonly Rec[]): Uint8Array {
  return sizedRecord((s) => {
    const max = classes.reduce((m, c) => Math.max(m, num(c, "classNumber")), 499);
    encodeFields(CLASSES_HEAD_FIELDS, { maxClassNumber: max, zero1: 0, zero2: 0, trueBit: 1 }, s);

    for (const c of classes) encodeFields(CLASS_FIELDS, c, s);
  }, 1);
}

export interface MapEntry {
  handle: number;
  /** Offset of the object in AcDb:AcDbObjects. */
  offset: number;
}

/** A part of the object map is closed once it has reached this many bytes (spec 23.1). */
const MAP_PART_SIZE = 2032;

/** A handle's difference as a modular char, exact past 2^53, where a double is not. */
function handleDelta(delta: bigint): number[] {
  if (delta < 2n ** 53n) return modularChar(Number(delta));
  const out: number[] = [];
  let v = delta;

  while (v >= 0x80n) {
    out.push(Number(v & 0x7fn) | 0x80);
    v >>= 7n;
  }

  out.push(Number(v));

  return out;
}

/**
 * AcDb:Handles, the object map (spec chapter 23): parts of at most about 2,032 bytes. Each
 * part is a big-endian size, pairs of handle and offset as differences from the pair before,
 * and a big-endian CRC-16. Differences start again from zero in each part. An empty part
 * ends the map. Entries must be in ascending handle order.
 */
export function encodeObjectMap(
  entries: readonly { readonly handle: number | bigint; readonly offset: number }[],
): Uint8Array {
  const out: number[] = [];

  const close = (part: number[]): void => {
    const size = part.length + 2;
    const bytes = Uint8Array.from([size >> 8, size & 0xff, ...part]);
    const crc = crc16(CRC16_SEED, bytes);

    for (const b of bytes) out.push(b);
    out.push(crc >> 8, crc & 0xff);
  };

  let part: number[] = [];
  let lastHandle = 0n;
  let lastOffset = 0;

  for (const e of entries) {
    const handle = BigInt(e.handle);

    if (handle <= lastHandle && part.length > 0)
      throw new RangeError("object map entries must ascend by handle");

    for (const b of handleDelta(handle - lastHandle)) part.push(b);

    for (const b of modularChar(e.offset - lastOffset, true)) part.push(b);
    lastHandle = handle;
    lastOffset = e.offset;

    if (part.length + 2 >= MAP_PART_SIZE) {
      close(part);
      part = [];
      lastHandle = 0n;
      lastOffset = 0;
    }
  }

  if (part.length > 0) close(part);
  close([]);

  return Uint8Array.from(out);
}

/**
 * AcDb:Template (spec chapter 22): the template description and MEASUREMENT. The leading CAD app
 * writes three shorts: 1, 0 and MEASUREMENT. That reads as a description one 16-bit character long,
 * the terminator alone, where the spec has a byte string with length 0.
 */
export function encodeTemplate(measurement: number): Uint8Array {
  const out = new Uint8Array(6);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, 1, true); // description length in characters
  dv.setUint16(2, 0, true); // the description: its terminator
  dv.setUint16(4, measurement, true);

  return out;
}

/** AcDb:RevHistory (spec chapter 18). The leading CAD app writes the longs 0, 0, 1, 0. */
export function encodeRevHistory(): Uint8Array {
  const out = new Uint8Array(16);
  new DataView(out.buffer).setUint32(8, 1, true);

  return out;
}

/** A date as the leading CAD app stores it: Julian day number and milliseconds into the day. */
export interface JulianDate {
  day: number;
  ms: number;
}

/**
 * AcDb:ObjFreeSpace (spec chapter 21). In AC1032 every field the spec gives as 32 bits is
 * 64 bits wide, and there is no offset field.
 */
export function encodeObjFreeSpace(objectCount: number, updated: JulianDate): Uint8Array {
  const out = new Uint8Array(89);
  const dv = new DataView(out.buffer);
  dv.setBigUint64(0, 0n, true);
  dv.setBigUint64(8, BigInt(objectCount), true);
  dv.setUint32(16, updated.day, true);
  dv.setUint32(20, updated.ms, true);
  out[24] = 4; // number of pairs that follow
  // The four pairs the spec lists, each value 64 bits wide.
  const pairs = [0x32n, 0n, 0x64n, 0n, 0x200n, 0n, 0xffffffffn, 0n];
  pairs.forEach((v, i) => dv.setBigUint64(25 + i * 8, v, true));

  return out;
}

export interface AuxHeaderFields {
  /** 33 for AC1032. */
  versionCode: number;
  maintenanceVersion: number;
  saveCount: number;
  created: JulianDate;
  updated: JulianDate;
  handSeed: number;
  /**
   * The fourth and fifth of five longs the spec gives as zero. The leading CAD app writes other
   * values.
   */
  unknownLong4?: number;
  unknownLong5?: number;
}

/**
 * AcDb:AuxHeader (spec chapter 27). The maintenance version is a long in AC1032, not the
 * short the spec gives, and the section ends where the spec's R2018 shorts would start.
 */
export function encodeAuxHeader(a: AuxHeaderFields): Uint8Array {
  const w = new BitWriter(129);
  w.rc(0xff);
  w.rc(0x77);
  w.rc(0x01);
  w.rs(a.versionCode);
  w.rl(a.maintenanceVersion);
  w.rl(a.saveCount);
  w.rl(0xffffffff);
  w.rs(a.saveCount); // saves, part 1
  w.rs(0); // saves, part 2
  w.rl(0);
  w.rs(a.versionCode);
  w.rl(a.maintenanceVersion);
  w.rs(a.versionCode);
  w.rl(a.maintenanceVersion);

  // The spec gives 5, 0x893, 5, 0x893, 0, 1 here. The leading CAD app writes 0, 0, 0, 0, 0, 1.
  for (const v of [0, 0, 0, 0, 0, 1]) w.rs(v);

  for (const v of [0, 0, 0, a.unknownLong4 ?? 0, a.unknownLong5 ?? 0]) w.rl(v);
  w.rl(a.created.day);
  w.rl(a.created.ms);
  w.rl(a.updated.day);
  w.rl(a.updated.ms);
  // The long holds the low 32 bits of a seed that is wider, as the leading CAD app writes it.
  w.rl(a.handSeed % 2 ** 32);
  w.rl(0); // educational plot stamp
  w.rs(0);
  w.rs(a.saveCount);
  w.rl(0);
  w.rl(0);
  w.rl(0);
  w.rl(a.saveCount);

  for (let i = 0; i < 4; i++) w.rl(0);

  return w.toBytes();
}
