// The snapshot is the file reader. Restore only the parts of a live
// DrawingRead which cannot survive serialization (notably shared points).
import { isBoolean, isPlainRecord, isString } from "../src/guards.ts";
import { isProxy } from "./dwg-snapshot.mjs";
import { readOptionsSnapshot, readSnapshot } from "./read-model.mjs";

const utf8 = new TextEncoder();
const editApplication = utf8.encode("TSDRAFT");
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

// The DXF snapshot does not inventory marks and edit XRECORDs yet. Check
// for the application name without decoding a second copy of the file.
function marked(file) {
  for (
    let i = file.indexOf(editApplication[0]);
    i >= 0;
    i = file.indexOf(editApplication[0], i + 1)
  ) {
    if (editApplication.every((c, j) => c === file[i + j])) return true;
  }

  return false;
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

// Return undefined before touching a stream, accessor, or unsupported input.
// The host reader is responsible for the public diagnostics on a refusal.
export function readObject(call, input, options, dwg = false) {
  const file = bytesOf(input, dwg);

  if (!file || (!dwg && marked(file))) return;
  const symbol = dwg ? "tsdraft_import_dwg" : "tsdraft_import_dxf";
  let json;

  if (options === undefined) json = readSnapshot(call, symbol, file, false);
  else {
    if (isProxy?.(options) || !isPlainRecord(options)) return;

    if (Object.keys(options).some((key) => key !== "geometry")) {
      // readOptionsSnapshot uses plainBytes to decline nested accessors
      // and proxies, and serializes the options exactly once.
      json = readOptionsSnapshot(call, symbol, file, options);
    } else {
      const geometry = Object.hasOwn(options, "geometry") ? options.geometry : false;

      if (!isBoolean(geometry)) return;
      json = readSnapshot(call, symbol, file, geometry);
    }
  }

  if (!json) return;
  const read = JSON.parse(json);

  // A string is already decoded. The byte reader honors a legacy header.
  // Its values can only be reused for ASCII in that case.
  if (isString(input) && read.encoding !== "utf-8") {
    if (file.length !== input.length) return;
    read.encoding = "utf-8";
  }

  return restore(read, dwg);
}
