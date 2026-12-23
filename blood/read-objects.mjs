// The snapshot is the file reader. Restore only the parts of a live
// DrawingRead which cannot survive serialization (notably shared points).
import { isBoolean, isPlainRecord, isString } from "../src/guards.ts";
import { readDWGBytes } from "../src/read/dwg/reader.ts";
import { ReadError } from "../src/read/groups.ts";
import { canonicalHandle } from "../src/read/model.ts";
import { isProxy } from "./dwg-snapshot.mjs";
import { readOptionsSnapshot, readSnapshot } from "./read-model.mjs";

const utf8 = new TextEncoder();
const mb = 1024 * 1024;
const bufferPrototype = globalThis.Buffer?.prototype;

function bytesOf(input, dwg) {
  const limit = (dwg ? 64 : 16) * mb;

  if (isString(input) && !dwg) {
    if (input.length > limit || !input.isWellFormed()) return;
    const file = utf8.encode(input);

    if (file.length <= limit) return file;

    return;
  }

  if (isProxy?.(input) || !(input instanceof Uint8Array)) return;
  const prototype = Object.getPrototypeOf(input);

  if (prototype !== Uint8Array.prototype && prototype !== bufferPrototype) return;

  for (const key of ["buffer", "byteLength", "byteOffset", "length", "subarray"]) {
    if (Object.hasOwn(input, key)) return;
  }

  if (!(input.buffer instanceof ArrayBuffer) || input.byteLength > limit || input.byteLength === 0)
    return;

  return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
}

function dictionary(value) {
  if (value) Object.setPrototypeOf(value, null);
}

function handles(rows) {
  if (!rows) return;

  for (let i = 0; i < rows.length; i++) {
    if (!Object.hasOwn(rows[i], "handle")) rows[i] = { handle: undefined, ...rows[i] };
  }
}

function placement(text) {
  if (text.startFrom === "file") text.at = text.stored;
  else if (text.startFrom === "alignment") text.at = text.alignAt;
}

function leader(e) {
  const first = e.roots[0];

  if (e.block) {
    dictionary(e.block.attributes);

    if (!e.text && samePoint(e.block.at, e.textAt)) e.textAt = e.block.at;
  }

  if (first) {
    e.at = first.at;
    e.direction = first.direction;
    e.shafts = first.shafts;
  } else e.at = e.textAt;
}

function samePoint(a, b) {
  return Object.is(a[0], b[0]) && Object.is(a[1], b[1]);
}

function sameInsert(a, b) {
  return (
    a.handle === b.handle &&
    a.layer === b.layer &&
    a.block === b.block &&
    samePoint(a.at, b.at) &&
    samePoint(a.scale, b.scale)
  );
}

// The census contains even hidden inserts. Geometry is an ordered subset.
// A paper's insert list and its geometry share all the insert's nested
// objects except attributes, which only the geometry has.
function space(s, dwg) {
  dictionary(s.other);
  const census = s.census;

  if (census) {
    dictionary(census.layers);

    for (const row of Object.values(census.layers)) {
      dictionary(row.kinds);
      dictionary(row.lineweights);
    }

    if (!dwg) {
      handles(census.texts);
      handles(census.dimensions);
      handles(census.inserts);
      handles(s.viewports);
      handles(s.inserts);
    }

    if (s.inserts) {
      if (s.inserts.length !== census.inserts.length) return false;

      for (let i = 0; i < s.inserts.length; i++) {
        const insert = s.inserts[i],
          row = census.inserts[i];

        if (!sameInsert(row, insert)) return false;
        dictionary(insert.tags);
        row.at = insert.at;
        row.scale = insert.scale;
      }
    }
  }

  if (!dwg) {
    handles(s.entities);
    handles(s.attributeDefinitions);
  }

  for (const def of s.attributeDefinitions ?? []) placement(def);
  let next = 0;

  for (const e of s.entities ?? []) {
    switch (e.kind) {
      case "text":
        placement(e);
        break;
      case "multileader":
        leader(e);
        break;
      case "insert": {
        dictionary(e.tags);

        if (!dwg) handles(e.attributes);

        for (const a of e.attributes ?? []) placement(a);

        if (!census) break;

        while (next < census.inserts.length && !sameInsert(e, census.inserts[next])) next++;

        if (next === census.inserts.length) return false;
        const row = census.inserts[next];
        e.at = row.at;
        e.scale = row.scale;
        const paper = s.inserts?.[next];
        next++;

        if (paper)
          for (const key of ["array", "tags", "colorBook", "mark"])
            if (paper[key]) e[key] = paper[key];
        break;
      }
    }
  }

  return true;
}

function fields(read, dwg) {
  if (!read.fields.length) return true;
  const points = new Map();

  if (!dwg)
    for (const s of [read.model, ...read.layouts]) {
      for (const t of s.census.texts)
        if (t.kind === "MTEXT" && t.handle) points.set(t.handle, t.at);
    }

  for (const { text } of read.fields) {
    if (!text.handle) return false;
    const at = points.get(text.handle);

    if (at) {
      if (!samePoint(at, text.at)) return false;
      text.at = at;
    } else points.set(text.handle, text.at);
  }

  return true;
}

function restore(read, dwg) {
  dictionary(read.otherFields);
  dictionary(read.unread.entities);
  dictionary(read.unread.objects);
  dictionary(read.unread.malformed);

  if (!dwg) {
    // Different dictionary entries can name the same XRECORD. Each
    // keeps its own spelling of the handle, but shares the additions.
    const records = new Map();

    for (const edit of read.edits) {
      const key = canonicalHandle(edit.handle);
      const held = records.get(key);

      if (held) edit.additions = held;
      else records.set(key, edit.additions);
    }

    for (const list of [
      read.layers,
      read.linetypes,
      read.textStyles,
      read.dimensionStyles,
      read.blocks,
      read.xrefs,
      read.layouts,
    ])
      handles(list);
  }

  if (!space(read.model, dwg)) return;

  for (const block of read.blocks) if (!space(block, dwg)) return;

  for (const layout of read.layouts) if (!space(layout, dwg)) return;

  if (fields(read, dwg)) return read;
}

// A geometry read can later be used as the basis of an edit. Keep Blood's
// immutable text privately by identity until the editor takes it. Rebuild
// the original aliases and undefined handles only if an edit needs them.
const dxfSources = new WeakMap();
const parse = JSON.parse;

function identify(read, stream) {
  read.sha256 = stream.sha256;
  read.bytes = stream.bytes;
  read.encoding = stream.encoding;

  for (const key of ["version", "codepage"]) {
    if (Object.hasOwn(stream, key)) read[key] = stream[key];
    else delete read[key];
  }
}

export function finishDXF(read, stream) {
  identify(read, stream);
  const source = dxfSources.get(read);

  // Retain only the stream's primitive fields, never the stream or a
  // reference to the public read. Its bytes can differ from decoded text.
  if (source) {
    source.stream = Object.create(null);
    identify(source.stream, stream);
  }

  return read;
}

export function takeDXFSource(read) {
  const source = dxfSources.get(read);

  if (!source) return;
  dxfSources.delete(read);

  return () => {
    const original = restore(parse(source.json), false);

    if (original && source.stream) identify(original, source.stream);

    return original;
  };
}

// Return undefined before touching a stream, accessor, or unsupported input.
// The host reader is responsible for the public diagnostics on a refusal.
export function readObject(call, input, options, dwg = false) {
  const file = bytesOf(input, dwg);

  if (!file) return;
  const symbol = dwg ? "tsdraft_import_dwg" : "tsdraft_import_dxf";
  const decoded = isString(input);
  let json;

  if (options !== undefined && (isProxy?.(options) || !isPlainRecord(options))) return;

  if (decoded || (options && Object.keys(options).some((key) => key !== "geometry"))) {
    // A string is already decoded. Pass that fact even for a census with
    // no options so the reader can ignore a legacy code page header.
    json = readOptionsSnapshot(call, symbol, file, options ?? {}, decoded);
  } else {
    const geometry = options && Object.hasOwn(options, "geometry") ? options.geometry : false;

    if (!isBoolean(geometry)) return;
    json = readSnapshot(call, symbol, file, geometry);
  }

  if (!json) return;

  const read = restore(parse(json), dwg);

  if (!dwg && read && Object.hasOwn(read.model, "entities") && !Object.hasOwn(read, "blocksAsked"))
    dxfSources.set(read, { json, stream: undefined });

  return read;
}

// The DWG document reader holds views until the stream ends. In particular,
// a producer can rewrite an earlier view before it yields the last one.
// Keep its length checks, iterator cleanup and final set() coercions here.
async function whole(chunks) {
  const parts = [];
  let length = 0;

  for await (const chunk of chunks) {
    length += chunk.length;

    if (length > 2 ** 30) throw new ReadError("the file is larger than 1 GB, which no read takes");
    parts.push(chunk);
  }

  const file = new Uint8Array(length);
  let at = 0;

  for (const part of parts) {
    file.set(part, at);
    at += part.length;
  }

  return file;
}

// Keep the same two awaits as readDWGWithin and readDWGDocument. Observe
// options only after the final copy. A declined read uses those same bytes
// synchronously, without reopening the stream or observing options later.
export async function readDWGInput(call, input, options, decodePage, reader, decodeContainer) {
  const supplied = input instanceof Uint8Array;
  const file = supplied ? input : await whole(input);

  if (!supplied) {
    const read = readObject(call, file, options, true);

    if (read) return read;
  }

  return readDWGBytes(file, options, undefined, decodePage, reader, decodeContainer).read;
}
