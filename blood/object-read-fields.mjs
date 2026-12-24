import { finite } from "../src/read/dwg/entities.ts";
import { holds, operandsOf, R2004, R2007 } from "../src/read/dwg/schema.ts";

// Where the records of a file's objects lie, in the order of their offsets.
export const directories = new WeakMap();

export class Directory {
  offsets = [];
  ends = [];
  types = [];
  get count() {
    return this.offsets.length;
  }
  add(offset, end, type) {
    // One inside the record before it is never read.
    if (this.count && offset < this.ends[this.count - 1]) return;
    this.offsets.push(offset);
    this.ends.push(end);
    this.types.push(type);
  }
  /** The first record past `offset`. */
  after(offset) {
    let low = 0;
    let high = this.count;

    while (low < high) {
      const middle = (low + high) >> 1;

      if (this.offsets[middle] <= offset) low = middle + 1;
      else high = middle;
    }

    return low;
  }
}

// One plan per schema identity and version. Only names referenced by
// predicates, counts or defaults need a register. No callback is invoked
// during a successful decode. Unknown rules leave a layout to TypeScript.
const plans = new WeakMap();

const kinds =
  " B BB BS BL BLL BD RC RS RL RD 2RD 3RD 2BD 3BD BE BT DD TV TS H XH CMC CMCFULL ENC EED OT".split(
    " ",
  );

// Mirror decode.ts including the conservative 12-bit minimum for CMC.
const words = [9, 1, 1, 1, 1, 4, 3, 1, 1, 1, 3, 9, 10, 9, 10, 10, 1, 3, 4, 4, 6, 6, 8, 8, 7, 5, 1];

const bits = [
  0, 1, 2, 2, 2, 3, 2, 8, 16, 32, 64, 128, 192, 4, 6, 1, 1, 2, 0, 0, 0, 8, 12, 12, 2, 2, 10,
];

const conditions = (
  " equal unequal set clear parent first later atLeast fit control columns heights multiline " +
  "annotated block edge tangent fieldValue tableValue margins empty attributes modeler"
).split(" ");

const aggregates = new Map([
  ["paths", "flags"],
  ["dashes", "elementFlags"],
]);

const counts = ["", "value", "constant", "product", "textArea", "ole"];
const defaults = ["", "value", "y", "scale", "previous"];
const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.length);

function minimum(type) {
  if (!Array.isArray(type)) {
    return [
      bits[kinds.indexOf(type)],
      type === "TV" || type === "TS" ? 2 : 0,
      type === "H" ? 8 : 0,
      words[kinds.indexOf(type)],
    ];
  }

  const total = [0, 0, 0, 9];

  for (const f of type) {
    if (f.when || f.count || f.from !== undefined || f.before !== undefined) continue;
    const item = minimum(f.zeroEnded ? "RC" : f.type);

    for (let i = 0; i < 3; i++) total[i] += item[i];

    if (!f.zeroEnded && !f.endsWith) total[3] += item[3];
  }

  return total;
}

function compile(fields, version) {
  const bytes = [];
  let registers = 0;
  let ok = true;

  function record(layout, parent, aggregate) {
    const names = new Map();
    const items = layout.filter((f) => holds(f, version));

    if (items.length > 255) ok = false;

    for (const f of items) names.set(f.name, 0);
    const result = [];
    const positions = [];

    for (const f of items) {
      const p = bytes.length;
      positions.push(p);
      const kind = Array.isArray(f.type) ? 0 : kinds.indexOf(f.type);

      if (kind < 0) ok = false;
      // Kind, destination, when + three sources, count + two sources,
      // default + two sources, u32 mask, u16 span, word cost, output index.
      bytes.push(kind, ...new Uint8Array(17), words[kind], result.length);

      function rule(fn, codes, at) {
        if (!fn) return;
        const spec = operandsOf(fn);

        if (!spec) {
          ok = false;

          return;
        }

        const { op, argument } = spec;

        const code = codes.indexOf(
          op === "optional" || op === "x" || (op === "parent" && at === 6) ? "value" : op,
        );

        if (code < 1) ok = false;
        bytes[p + at] = code;
        const source = op === "parent" ? parent : names;

        for (const [i, name] of spec.names.entries()) {
          if (!source?.has(name)) continue;

          if (!source.get(name)) {
            source.set(name, ++registers);

            if (name === "insertion") registers++;
          }

          bytes[p + at + 1 + i] = source.get(name);
        }

        if (at === 2) for (let i = 0; i < 4; i++) bytes[p + 12 + i] = (argument >>> (8 * i)) & 255;

        if (op === "constant") {
          bytes[p + 7] = argument & 255;
          bytes[p + 8] = argument >>> 8;
        }

        if (op === "ole") bytes[p + 8] = argument;
      }

      rule(f.when, conditions, 2);
      rule(f.count, counts, 6);
      rule(f.def, defaults, 9);

      if (aggregate === f.name) bytes[p + 9] = 5;

      if (f.count) for (const n of minimum(f.type)) bytes.push(n & 255, n >>> 8);

      if (f.zeroEnded) bytes[p + 6] = kind === 7 ? 6 : 7;

      if (f.endsWith) {
        bytes[p + 6] = 8;

        for (const end of f.endsWith) bytes.push(end.length, ...end);
      }

      const child = aggregates.get(f.name);
      const nested = kind === 0 && record(f.type, names, child);
      result.push({ name: f.name, kind, nested, list: !!bytes[p + 6] });
      const span = bytes.length - p;
      bytes[p + 16] = span & 255;
      bytes[p + 17] = span >>> 8;
    }

    for (const [i, p] of positions.entries()) bytes[p + 1] = names.get(items[i].name);

    return result;
  }

  const layout = record(fields);

  if (!ok || registers > 255 || bytes.length > 65535) return null;

  return { layout, bytes: Uint8Array.from(bytes) };
}

export function objectPlan(fields, version) {
  let known = plans.get(fields);

  if (!known) plans.set(fields, (known = new Map()));

  if (!known.has(version)) known.set(version, compile(fields, version));

  return known.get(version);
}

// Reconstitute the reference records. Blood emits only present field
// indices, with 255 ending a record. No bit-level work or layout decisions.
class Values {
  constructor(bytes, format) {
    this.data = bytes;
    this.v = view(bytes);
    this.version = format.version;
    this.decode8 = format.version < R2007 && format.decode8;
    this.p = 0;
    this.extra = 0;
    this.finite = true;
  }
  byte() {
    return this.data[this.p++];
  }
  word() {
    this.p += 4;

    return this.v.getUint32(this.p - 4, true);
  }
  number() {
    this.p += 8;
    const value = this.v.getFloat64(this.p - 8, true);

    if (!Number.isFinite(value)) this.finite = false;

    return value;
  }
  handle() {
    return { code: this.byte(), value: this.number() };
  }
  bytes(n) {
    this.p += n;

    return Array.from(this.data.subarray(this.p - n, this.p));
  }
  text() {
    const n = this.word();

    if (n >= 65536) return n - 65536;

    if (this.decode8) {
      const p = this.p;
      this.p += n;

      const value = this.decode8(
        this.data.subarray(p, this.p - Number(n > 0 && this.data[this.p - 1] === 0)),
      );

      this.extra += Math.ceil(value.length / 4);

      return value;
    }

    let value = "";

    for (let i = 0; i < n; i += 4096) {
      const units = new Uint16Array(Math.min(4096, n - i));

      for (let j = 0; j < units.length; j++, this.p += 2) units[j] = this.v.getUint16(this.p, true);
      value += String.fromCharCode(...units);
    }

    return value;
  }
  scalar(f) {
    switch (f.kind) {
      case 0:
        return this.record(f.nested);
      case 1:
      case 2:
      case 7:
        return this.byte();
      case 5:
        this.p += 8;

        return this.v.getBigUint64(this.p - 8, true);
      case 11:
      case 13:
        return [this.number(), this.number()];
      case 12:
      case 14:
      case 15:
        return [this.number(), this.number(), this.number()];
      case 18:
      case 19:
        return this.text();
      case 20:
      case 21:
        return this.handle();
      case 22:
      case 23: {
        const color = {
          index: (this.word() << 16) >> 16,
          rgb: this.word() | 0,
          flags: this.byte(),
        };

        if (color.flags & 1) color.name = this.text();

        if (color.flags & 2) color.book = this.text();

        return color;
      }

      case 24: {
        const col = { raw: this.word() };

        if (this.version >= R2004) {
          if ((col.raw & 0xc000) === 0x8000) col.rgb = this.word() | 0;

          if (col.raw & 0x2000) col.transparency = this.word() | 0;
        }

        return col;
      }

      case 25: {
        const chunks = [];

        for (let n = this.word(); n; n = this.word())
          chunks.push({ app: this.handle(), data: this.bytes(n) });

        return chunks;
      }

      default:
        return this.number();
    }
  }
  /** The fields of `layout`, as far as the first `most` of them. */
  record(layout, most = 255) {
    const rec = {};

    for (let i = this.byte(); i < most; i = this.byte()) {
      const f = layout[i];

      if (!f.list) rec[f.name] = this.scalar(f);
      else {
        const n = this.word();

        if (f.kind === 7) rec[f.name] = this.bytes(n);
        else {
          const items = [];

          for (let j = 0; j < n; j++) items.push(this.scalar(f));
          rec[f.name] = items;
        }
      }
    }

    return rec;
  }
}

// Records to decode at once. A batch holds the asked record and those after it in the file that
// take the same layout, since a read asks for most of them soon.
const firstBatch = 8;
const mostBatch = 128;
const batchBytes = 8192;
// How many records to look through for a batch's.

const reach = 1024;

export function fieldReader(call) {
  // What each file's records decoded to, one batch for each layout. No result depends on it: a
  // record decodes the same alone.
  const files = new WeakMap();
  const scratch = new Uint8Array(16384);

  function decode(raw, plan, remaining, held, takes) {
    const { format, reader, offset, bytes, size, type } = raw;
    const data = reader.data;

    if (!takes) held.types.add(type);
    const wanted = takes ?? ((other) => held.types.has(other));
    held.count = held.used * 2 >= held.places.size ? Math.min(mostBatch, held.count * 2) : 1;
    held.used = 0;
    held.places.clear();
    const head = 10 + plan.bytes.length;
    const alone = bytes.length >= 1024 || held.count === 1;
    const most = head + (alone ? bytes.length : batchBytes);
    const input = most <= scratch.length ? scratch : new Uint8Array(most);
    const offsets = [offset];
    input.set(bytes, head);
    let end = head + bytes.length;
    const known = alone ? undefined : directories.get(data);

    if (known) {
      let i = known.after(offset);
      const stop = Math.min(known.count, i + reach);

      for (; i < stop && offsets.length < held.count; i++) {
        if (!wanted(known.types[i])) continue;
        const from = known.offsets[i];
        const to = known.ends[i];

        if (end + to - from > most) break;
        input.set(data.subarray(from, to), end);
        end += to - from;
        offsets.push(from);
      }
    }

    input[0] = takes ? 5 : 4;
    input[1] = format.version;
    input[2] = Number(!!format.decode8);
    input[3] = plan.bytes.length & 255;
    input[4] = plan.bytes.length >>> 8;
    input[5] = offsets.length;
    view(input).setUint32(6, Math.min(remaining, 0xffffffff), true);
    input.set(plan.bytes, 10);
    const capacity = alone ? Math.min(8 * 1024 * 1024, 1024 + size * (takes ? 16 : 8)) : 48 * 1024;
    const result = call("tsdraft_object_read", input.subarray(0, end), capacity, true);

    if (!result) return false;
    held.values = new Values(result, format);

    // Blood stops at a record it refuses, so the last ones may be missing.
    for (let i = 0, p = 0; p < result.length; i++) {
      held.places.set(offsets[i], p);
      p += held.values.v.getUint32(p, true);

      if (takes) p += 4 + 9 * listed(held.values, p);
    }

    return true;
  }

  // The number of references after a record, none where Blood leaves them to TypeScript.
  const unlisted = 0xffffffff;

  function listed(values, p) {
    const n = values.v.getUint32(p, true);

    return n === unlisted ? 0 : n;
  }

  function read(raw, fields, remaining, common, takes) {
    const { format, reader, offset, size, dataStart } = raw;
    const plan = objectPlan(fields, format.version);

    if (!plan || size > 4 * 1024 * 1024) return;
    let file = files.get(reader.data);

    if (file?.format !== format) files.set(reader.data, (file = { format, layouts: new Map() }));
    let held = file.layouts.get(fields);

    if (!held) {
      held = {
        values: undefined,
        places: new Map(),
        types: new Set(),
        count: firstBatch / 2,
        used: 0,
      };
      file.layouts.set(fields, held);
    }

    if (!held.places.has(offset) && !decode(raw, plan, remaining, held, takes)) return;
    const values = held.values;
    const at = held.places.get(offset);
    values.p = at;
    const next = at + values.word();
    const words = values.word();

    // Legacy text conversion reports unsupported code pages as a side effect.
    // Reserve its worst case before calling it, so a retry never reports twice.
    if (words + (values.decode8 ? size : 0) > remaining) return;

    const base = dataStart * 8;
    const dataEnd = base + values.word();
    const from = values.word();
    const stop = values.word();
    const read = values.word();
    const handleEnd = base + values.word();
    const end = base + 8 * size;
    const handleStart = end - raw.handleStreamBits;

    if (values.word() !== size) {
      held.places.clear();

      return;
    }

    held.used++;

    const layout = {
      dataStart: reader.pos,
      dataEnd,
      textStart: from ? base + from : -1,
      textEnd: stop ? base + stop : -1,
      textRead: format.version < R2007 ? dataEnd : read ? base + read : -1,
      flagBit: handleStart - Number(format.version >= R2007),
      handleStart,
      handleEnd,
      end,
    };

    values.extra = 0;
    values.finite = true;
    // Reading a code page's text has a side effect, so those formats keep every field.
    const most = common && !values.decode8 ? objectPlan(common, format.version).layout.length : 255;
    const rec = values.record(plan.layout, most);

    if (most === 255 && values.p !== next) throw new RangeError("Invalid field result");

    if (most === 255 && values.finite) finite(rec);
    const result = { rec, layout, words: words + values.extra };

    // A large record is read once, so its bytes need not wait for another.
    if (values.data.length > 48 * 1024) held.places.clear();

    if (!takes || values.v.getUint32(next, true) === unlisted) return result;
    const references = [];

    for (let n = listed(values, next), p = next + 4; n > 0; n--, p += 9)
      references.push({ code: values.data[p], handle: values.v.getFloat64(p + 1, true) });

    return { ...result, references };
  }

  return {
    decode: (raw, fields, remaining, common) => read(raw, fields, remaining, common),
    start: (raw, fields, remaining, takes) => read(raw, fields, remaining, undefined, takes),
  };
}
