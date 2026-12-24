import { originalFaces } from "./paragraph-faces.mjs";
import { DEFAULT_PAGE_SIZE } from "../src/write/dwg/container.ts";
import { writeDwg } from "../src/write/dwg/writer.ts";
import { isString } from "../src/guards.ts";
import { fromJSON } from "../src/json.ts";
import { DrawingError } from "../src/lint.ts";
import { lintDWG } from "../src/write/dwg/to-dwg.ts";
import { drawingBytes, drawingLimit } from "./dwg-snapshot.mjs";

const limit = 2_000_000_000;

// An all-literal stream is the longest the compressor writes.
const longest = DEFAULT_PAGE_SIZE + 4 + Math.ceil((DEFAULT_PAGE_SIZE - 18) / 255);

export function compressPage(page, call) {
  if (!(page instanceof Uint8Array) || page.length < 4 || page.length > DEFAULT_PAGE_SIZE) {
    throw new RangeError("Expected a DWG data page of 4 to 29,696 bytes");
  }

  return call("tsdraft_compress_page", page, longest);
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
  return writeDwg(drawing, { compressPage: (page) => compressPage(page, call) });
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
