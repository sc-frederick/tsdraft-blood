// The snapshot is the file reader. Restore only the parts of a live
// DrawingRead which cannot survive serialization (notably shared points).
import { isString } from "../src/guards.ts";
import { canonicalHandle } from "../src/read/model.ts";
import { dxfSettings } from "./dxf-settings.mjs";
import { dxfSnapshot } from "./read-model.mjs";

const utf8 = new TextEncoder();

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

function placement(text) {
  if (alignedAtStored(text)) text.alignAt = text.stored;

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
function space(s) {
  dictionary(s.other);
  const census = s.census;

  if (census) {
    dictionary(census.layers);

    for (const row of Object.values(census.layers)) {
      dictionary(row.kinds);
      dictionary(row.lineweights);
    }

    handles(census.texts);
    handles(census.dimensions);
    handles(census.inserts);
    handles(s.viewports);
    handles(s.inserts);

    // Both lists take a row of each insert in one order, the census up to its limit.
    for (const [i, insert] of (s.inserts ?? []).entries()) {
      const row = census.inserts[i];
      dictionary(insert.tags);

      if (!row) continue;
      row.at = insert.at;
      row.scale = insert.scale;
    }
  }

  handles(s.entities);
  handles(s.attributeDefinitions);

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

        handles(e.attributes);

        for (const a of e.attributes ?? []) placement(a);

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
function fields(read) {
  if (!read.fields.length) return;
  const points = new Map();
  const spell = (n) => (Object.is(n, -0) ? "-0" : n);
  const key = (space, handle, [x, y]) => JSON.stringify([space, handle, spell(x), spell(y)]);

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

function restore(read) {
  dictionary(read.otherFields);
  dictionary(read.unread.entities);
  dictionary(read.unread.objects);
  dictionary(read.unread.malformed);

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

  space(read.model);

  for (const block of read.blocks) space(block);

  for (const layout of read.layouts) space(layout);

  fields(read);

  return read;
}

const parse = JSON.parse;

// The read of a whole DXF, or nothing where the library gives no answer.
export function dxfObject(call, file, settings, from) {
  const json = dxfSnapshot(call, file, settings, from);

  return json && restore(parse(json));
}

// Return undefined before touching a stream.
export function readObject(call, input, options) {
  const decoded = isString(input);

  if (!decoded && !(input instanceof Uint8Array)) return;

  const file = decoded
    ? utf8.encode(input)
    : new Uint8Array(input.buffer, input.byteOffset, input.length);

  return dxfObject(call, file, dxfSettings(options ?? {}), { decoded });
}
