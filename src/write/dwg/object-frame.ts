// Wraps a record in the framing every object has (ODA spec 20.1): size, handle stream size,
// type, the three bit streams and the CRC.
import { modularChar, modularShort } from "./bits.ts";
import { crc16 } from "../../read/dwg/checksum.ts";
import { encodeFields, newStreams, type Streams } from "./encode-fields.ts";
import type { Field, Rec } from "../../read/dwg/schema.ts";

/** Seed of every CRC-16 in the object data and the object map (spec 2.14.1). */
export const CRC16_SEED = 0xc0c1;

/** A batch belongs to one full write. Emit each framed object in the order it was added. */
export type ObjectFramer = (emit: (handle: number, bytes: Uint8Array) => void) => {
  flush(): void;
} & (
  | { add(handle: number, type: number, streams: Streams): void }
  | { record(handle: number, type: number, fields: readonly Field[], rec: Rec): void }
);

/** A record's streams joined, and the bit where its handle stream starts. */
export interface JoinedStreams {
  bytes: Uint8Array;
  handleStart: number;
}

/**
 * Joins the three streams of a record: the data, the text with its size and the flag that
 * says text is present, then the handles. `padBit` fills the last byte. Returns the bytes and
 * the bit position where the handle stream starts.
 */
export function joinStreams(s: Streams, padBit: 0 | 1): JoinedStreams {
  const out = s.data;
  const textBits = s.text.bitLength;

  if (textBits > 0) {
    out.append(s.text);

    // The size of the text in bits follows it. A size of 0x8000 or more takes two shorts,
    // the high part first, because the reader works backwards from the end.
    if (textBits >= 0x8000) {
      out.rs(textBits >>> 15);
      out.rs((textBits & 0x7fff) | 0x8000);
    } else out.rs(textBits);
    out.bit(1);
  } else out.bit(0);
  const handleStart = out.bitLength;
  out.append(s.handles);

  while (out.bitLength & 7) out.bit(padBit);

  return { bytes: out.toBytes(), handleStart };
}

/**
 * Encodes one object: everything from its size to its CRC. `padBit` fills the last byte: the
 * leading CAD app writes ones, and some files of the 2018 format hold zeros there.
 */
export function encodeObject(
  type: number,
  fields: readonly Field[],
  rec: Rec,
  padBit: 0 | 1 = 1,
): Uint8Array {
  const s = newStreams();
  s.data.ot(type);
  encodeFields(fields, rec, s);
  const { bytes, handleStart } = joinStreams(s, padBit);
  const handleBits = bytes.length * 8 - handleStart;
  const head = [...modularShort(bytes.length), ...modularChar(handleBits)];
  const out = new Uint8Array(head.length + bytes.length + 2);
  out.set(head);
  out.set(bytes, head.length);
  const crc = crc16(CRC16_SEED, out, 0, out.length - 2);
  out[out.length - 2] = crc & 0xff;
  out[out.length - 1] = crc >>> 8;

  return out;
}
