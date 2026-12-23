import { metadata } from "./sections.mjs";
import { DEFAULT_PAGE_SIZE } from "../src/write/dwg/container.ts";
import { objectBatch } from "./objects.mjs";
import { writeDwg } from "../src/write/dwg/writer.ts";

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

export function toDWG(drawing, call) {
  return writeDwg(drawing, {
    frameObjects: (emit) => objectBatch(emit, call),
    metadata: (db) => metadata(db, call),
    buildContainer: (sections) => buildContainer(sections, call),
  });
}
