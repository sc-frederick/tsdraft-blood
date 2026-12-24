import { originalFaces } from "./paragraph-faces.mjs";
import { metadata } from "./sections.mjs";
import { DEFAULT_PAGE_SIZE } from "../src/write/dwg/container.ts";
import { fieldBatch } from "./fields.mjs";
import { writeDwg } from "../src/write/dwg/writer.ts";
import { isString } from "../src/guards.ts";
import { fromJSON } from "../src/json.ts";
import { DrawingError } from "../src/lint.ts";
import { lintDWG } from "../src/write/dwg/to-dwg.ts";
import { drawingBytes, drawingLimit } from "./dwg-snapshot.mjs";

const limit = 2_000_000_000;

// An all-literal stream is the longest the compressor writes.
function streamCapacity(n) {
  return n + 4 + Math.ceil(Math.max(0, n - 18) / 255);
}

// Two 20-byte headers around the stream and up to 31 bytes of padding.
function mapCapacity(n) {
  return streamCapacity(n) + 71;
}

// Blood writes the default file header, page size and compression. It takes a
// little-endian u32 count, then a number, name length and data length per
// section followed by the name and the data.
export function buildContainer(sections, call) {
  let size = 4;
  let pages = 0;

  for (const { name, data, pageSize, compressed } of sections) {
    if (pageSize !== DEFAULT_PAGE_SIZE || !compressed) {
      throw new RangeError("Expected compressed DWG sections with the default page size");
    }

    size += 12 + name.length + data.length;
    pages += Math.ceil(data.length / pageSize);
  }

  if (size > limit) throw new RangeError("DWG sections exceed the file size limit");
  const input = new Uint8Array(size);
  const view = new DataView(input.buffer);
  view.setUint32(0, sections.length, true);
  let at = 4;

  for (const { id, name, data } of sections) {
    view.setUint32(at, id, true);
    view.setUint32(at + 4, name.length, true);
    view.setUint32(at + 8, data.length, true);
    at += 12;

    // Section names are ASCII.
    for (let i = 0; i < name.length; i++) input[at++] = name.charCodeAt(i);
    input.set(data, at);
    at += data.length;
  }

  const capacity =
    0x100 +
    pages * (streamCapacity(DEFAULT_PAGE_SIZE) + 63) +
    mapCapacity(20 + sections.length * 96 + pages * 16) +
    mapCapacity((pages + 2) * 8) +
    0x6c;

  return call("tsdraft_container", input, Math.min(limit, capacity));
}

// The whole file from a drawing's JSON, or nothing where Blood leaves the drawing to the
// standard writer: one that fails a check, or that it cannot check or write.
export function nativeDWG(json, call) {
  if (json.length > drawingLimit || !originalFaces()) return;
  const capacity = Math.min(limit, 4 * json.length + 1_048_576);
  const file = call("tsdraft_dwg", json, capacity, true);

  if (file?.length !== 8) return file;

  // Eight bytes are the size it needs.
  const size = new DataView(file.buffer, file.byteOffset, 8).getUint32(0, true);
  const larger = size > capacity && size <= limit && call("tsdraft_dwg", json, size, true);

  return larger && larger.length !== 8 ? larger : undefined;
}

function standardDWG(drawing, call) {
  return writeDwg(drawing, {
    frameObjects: (emit) => fieldBatch(emit, call),
    metadata: (db) => metadata(db, call),
    buildContainer: (sections) => buildContainer(sections, call),
  });
}

export function toDWG(drawing, call) {
  const stats = {};
  const json = drawingBytes(drawing, { omitUndefined: true, checkSharedSplines: true, stats });

  // Blood is not told of undefined fields, so TypeScript's checks look at the drawing as it is.
  if (json && stats.omitted > 0 && originalFaces()) {
    const refused = lintDWG(drawing);

    if (refused.length > 0) throw new DrawingError(refused);
  }

  return (json && nativeDWG(json, call)) ?? standardDWG(drawing, call);
}

/** The DWG of a drawing's JSON text, with the errors of `fromJSON` and `toDWG`. */
export function dwgJSON(json, call) {
  if (!isString(json)) throw new TypeError("Expected a drawing as a JSON string");

  const text =
    json.length <= drawingLimit && json.isWellFormed() ? new TextEncoder().encode(json) : undefined;

  return (text && nativeDWG(text, call)) ?? standardDWG(fromJSON(json), call);
}
