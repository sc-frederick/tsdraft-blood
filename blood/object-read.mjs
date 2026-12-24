import { directories, Directory, fieldReader } from "./object-read-fields.mjs";
import { BitReader } from "../src/read/dwg/bits.ts";
import { R2010 } from "../src/read/dwg/schema.ts";

const symbol = "tsdraft_object_read";
const decoder = new TextDecoder();
const windowSize = 32 * 1024;
const batch = 1024;

// A record starting at the window's last byte can still need four size
// words, eight handle length bytes and three bytes holding the type.
const lookahead = 18;
const stride = 16;
const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

export function objectReader(call) {
  function mapPart(data, remaining) {
    // The size and checksum cost four bytes. Each pair needs at least two.
    const pairs = Math.min(Math.floor((data.length - 4) / 2), Math.max(0, Math.ceil(remaining)));

    if (!Number.isFinite(pairs)) return undefined;

    const input = new Uint8Array(data.length + 1);
    input.set(data, 1);
    const bytes = call(symbol, input, 1 + stride * pairs, true);

    // Let the reference reader distinguish bad encodings from a full budget.
    if (!bytes) return undefined;
    const view = viewOf(bytes);
    const entries = [];

    for (let p = 1; p < bytes.length; p += stride)
      entries.push({ handle: view.getFloat64(p, true), offset: view.getFloat64(p + 8, true) });

    return { entries, crcOk: bytes[0] === 1 };
  }

  // Each read owns a single sliding window. Its directory of offsets and
  // the returned frames fit alongside it in the engine's 64 KiB scratch.
  function frames(data, entries, order, format) {
    const input = new Uint8Array(9 + 4 * batch + windowSize + lookahead);
    const view = viewOf(input);
    const entryAt = (i) => entries[order[i]];
    let first = 0;
    let next = 0;
    let stop = 0;
    let records;
    const directory = new Directory();
    directories.set(data, directory);

    const typeAt = (p) =>
      format.version >= R2010 ? records.getUint16(p + 12, true) : records.getInt16(p + 12, true);

    function fill(i, base) {
      first = i;
      next = i;
      const limit = Math.min(data.length, base + windowSize);
      stop = Math.min(data.length, limit + lookahead);

      while (next < order.length && next - first < batch && entryAt(next).offset < limit) {
        view.setUint32(9 + 4 * (next - first), entryAt(next).offset - base, true);
        next++;
      }

      const count = next - first;
      const start = 9 + 4 * count;
      input[0] = format.version >= R2010 ? 2 : 1;
      view.setUint32(1, data.length - base, true);
      view.setUint32(5, count, true);
      input.set(data.subarray(base, stop), start);
      records = viewOf(call(symbol, input.subarray(0, start + stop - base), stride * count));

      for (let k = 0; k < count; k++) {
        const p = stride * k;
        const header = records.getUint8(p + 14);
        const { offset } = entryAt(first + k);
        const end = offset + header + records.getUint32(p, true) + 2;

        if (header && end <= data.length) directory.add(offset, end, typeAt(p));
      }
    }

    function checkLarge(start, end) {
      let crc = 0xc0c1;
      input[0] = 3;

      for (let at = start; at < end; at += windowSize) {
        const piece = data.subarray(at, Math.min(at + windowSize, end));
        view.setUint16(1, crc, true);
        input.set(piece, 3);
        crc = viewOf(call(symbol, input.subarray(0, 3 + piece.length), 2)).getUint16(0, true);
      }

      return crc === (data[end] | (data[end + 1] << 8));
    }

    return (i) => {
      const { handle, offset } = entryAt(i);

      if (!(Number.isInteger(offset) && offset >= 0 && offset < data.length)) return undefined;

      if (i >= next) fill(i, offset);

      const p = stride * (i - first);
      const header = records.getUint8(p + 14);

      if (!header) return undefined;

      const size = records.getUint32(p, true);
      const dataStart = offset + header;
      const end = dataStart + size;
      const flags = records.getUint8(p + 15);

      return {
        handle,
        offset,
        size,
        dataStart,
        handleStreamBits: Number(records.getBigUint64(p + 4, true)),
        type: typeAt(p),
        crcOk: end + 2 <= stop ? flags < 128 : checkLarge(offset, end),
        bytes: data.subarray(offset, end + 2),
        reader: new BitReader(data, dataStart * 8 + (flags & 127), end * 8),
        format,
      };
    };
  }

  const sha256 = (file) => decoder.decode(call("tsdraft_sha256", file, 64));

  return { mapPart, frames, sha256, ...fieldReader(call) };
}
