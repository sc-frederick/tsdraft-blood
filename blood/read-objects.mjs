// The snapshot is the file reader. Restore only the parts of a live
// DrawingRead which cannot survive serialization (notably shared points).
import { isBoolean, isPlainRecord, isString } from "../src/guards.ts";
import { readDWGBytes } from "../src/read/dwg/reader.ts";
import { ReadError } from "../src/read/groups.ts";
import { canonicalHandle } from "../src/read/model.ts";
import { isProxy } from "./dwg-snapshot.mjs";
import { dxfSettings } from "./dxf-settings.mjs";
import { dxfSnapshot, readOptionsSnapshot, readSnapshot } from "./read-model.mjs";

const utf8 = new TextEncoder();
const mb = 1024 * 1024;
const bufferPrototype = globalThis.Buffer?.prototype;

function bytesOf(input) {
  if (isProxy?.(input) || !(input instanceof Uint8Array)) return;
  const prototype = Object.getPrototypeOf(input);

  if (prototype !== Uint8Array.prototype && prototype !== bufferPrototype) return;

  for (const key of ["buffer", "byteLength", "byteOffset", "length", "subarray"]) {
    if (Object.hasOwn(input, key)) return;
  }

  if (
    !(input.buffer instanceof ArrayBuffer) ||
    input.byteLength > 64 * mb ||
    input.byteLength === 0
  )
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

// For a DXF Blood writes the alignment point after the stored one where the file gives
// a single point for both.
function alignedAtStored(text) {
  if (!text.alignAt || !samePoint(text.alignAt, text.stored)) return false;

  for (const key in text) {
    if (key === "alignAt") return false;

    if (key === "stored") return true;
  }

  return false;
}

function placement(text, dwg) {
  if (!dwg && alignedAtStored(text)) text.alignAt = text.stored;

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

    // Both lists take a row of each insert in one order, the census up to its limit.
    for (const [i, insert] of (s.inserts ?? []).entries()) {
      const row = census.inserts[i];
      dictionary(insert.tags);

      if (!row) continue;
      row.at = insert.at;
      row.scale = insert.scale;
    }
  }

  if (!dwg) {
    handles(s.entities);
    handles(s.attributeDefinitions);
  }

  for (const def of s.attributeDefinitions ?? []) placement(def, dwg);
  let next = 0;

  for (const e of s.entities ?? []) {
    switch (e.kind) {
      case "text":
        placement(e, dwg);
        break;
      case "multileader":
        leader(e);
        break;
      case "insert": {
        dictionary(e.tags);

        if (!dwg) handles(e.attributes);

        for (const a of e.attributes ?? []) placement(a, dwg);

        if (!census) break;
        let at = next;

        while (at < census.inserts.length && !sameInsert(e, census.inserts[at])) at++;

        // An insert past the census's limit has no row.
        if (at === census.inserts.length) break;
        next = at;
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
}

// The fields of one MTEXT share its point with each other, and in a DXF with
// its row of the census. Its place, handle and point tell which row that is,
// since a broken file can repeat a handle or leave it out.
function fields(read, dwg) {
  if (!read.fields.length) return;
  const points = new Map();
  const spell = (n) => (Object.is(n, -0) ? "-0" : n);
  const key = (space, handle, [x, y]) => JSON.stringify([space, handle, spell(x), spell(y)]);

  if (!dwg)
    for (const [s, space] of [
      [read.model, "model"],
      ...read.layouts.map((l) => [l, "layout " + l.name]),
    ]) {
      for (const t of s.census.texts) {
        const at = key(space, t.handle, t.at);

        if (t.kind === "MTEXT" && !points.has(at)) points.set(at, t.at);
      }
    }

  for (const { text } of read.fields) {
    const { block, layout } = text;

    const space =
      block !== undefined ? "block " + block : layout !== undefined ? "layout " + layout : "model";

    const at = key(space, text.handle, text.at);

    if (points.has(at)) text.at = points.get(at);
    else points.set(at, text.at);
  }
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

    for (const field of read.fields)
      if (!Object.hasOwn(field.text, "handle")) field.text = { handle: undefined, ...field.text };
  }

  space(read.model, dwg);

  for (const block of read.blocks) space(block, dwg);

  for (const layout of read.layouts) space(layout, dwg);

  fields(read, dwg);

  return read;
}

// A geometry read can later be used as the basis of an edit. Keep Blood's
// immutable text privately by identity until the editor takes it. Rebuild
// the original aliases and undefined handles only if an edit needs them.
const dxfSources = new WeakMap();
const parse = JSON.parse;

export function takeDXFSource(read) {
  const source = dxfSources.get(read);

  if (!source) return;
  dxfSources.delete(read);

  return () => restore(parse(source), false);
}

// The read of a whole DXF, or nothing where the library gives no answer.
export function dxfObject(call, file, settings, from) {
  const json = dxfSnapshot(call, file, settings, from);

  if (!json) return;
  const read = restore(parse(json), false);

  if (Object.hasOwn(read.model, "entities") && !Object.hasOwn(read, "blocksAsked"))
    dxfSources.set(read, json);

  return read;
}

// Return undefined before touching a stream, or for a DWG, an accessor or
// unsupported input. The host reader is responsible for a DWG's diagnostics.
export function readObject(call, input, options, dwg = false) {
  if (!dwg) {
    const decoded = isString(input);

    if (!decoded && !(input instanceof Uint8Array)) return;

    const file = decoded
      ? utf8.encode(input)
      : new Uint8Array(input.buffer, input.byteOffset, input.length);

    return dxfObject(call, file, dxfSettings(options ?? {}), { decoded });
  }

  const file = bytesOf(input);

  if (!file) return;
  const symbol = "tsdraft_import_dwg";
  let json;

  if (options !== undefined && (isProxy?.(options) || !isPlainRecord(options))) return;

  if (options && Object.keys(options).some((key) => key !== "geometry")) {
    json = readOptionsSnapshot(call, symbol, file, options);
  } else {
    const geometry = options && Object.hasOwn(options, "geometry") ? options.geometry : false;

    if (!isBoolean(geometry)) return;
    json = readSnapshot(call, symbol, file, geometry);
  }

  if (json) return restore(parse(json), true);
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
