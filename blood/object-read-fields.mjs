import { holds, operandsOf, R2004, R2007 } from "../src/read/dwg/schema.ts";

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

    return this.v.getFloat64(this.p - 8, true);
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
  record(layout) {
    const rec = {};

    for (let i = this.byte(); i !== 255; i = this.byte()) {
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

export function fieldReader(call) {
  // Save at most one sequential batch per active drawing. Only speculate
  // after consecutive hits on the same layout: random peeks stay bounded.
  const batches = new WeakMap();
  const scratch = new Uint8Array(16384);

  return (raw, fields, remaining) => {
    const { format, reader, offset, bytes, size, dataStart } = raw;
    const plan = objectPlan(fields, format.version);

    if (!plan || size > 4 * 1024 * 1024) return;
    const data = reader.data;
    let held = batches.get(data);

    const sequential =
      held && held.fields === fields && held.offset === offset && held.format === format;

    if (!sequential || held.p === held.data.length) {
      const count = sequential && bytes.length < 1024 ? 128 : 1;
      const length = count === 1 ? bytes.length : Math.min(8192, data.length - offset);
      const start = 10 + plan.bytes.length;

      const input =
        start + length <= scratch.length
          ? scratch.subarray(0, start + length)
          : new Uint8Array(start + length);

      input[0] = 4;
      input[1] = format.version;
      input[2] = Number(!!format.decode8);
      input[3] = plan.bytes.length & 255;
      input[4] = plan.bytes.length >>> 8;
      input[5] = count;
      view(input).setUint32(6, Math.min(remaining, 0xffffffff), true);
      input.set(plan.bytes, 10);
      input.set(data.subarray(offset, offset + length), start);
      const capacity = count === 1 ? Math.min(8 * 1024 * 1024, 1024 + size * 8) : 48 * 1024;
      const result = call("tsdraft_object_read", input, capacity, true);

      if (!result) return;
      held = new Values(result, format);
      held.fields = fields;
      held.format = format;
      batches.set(data, held);
    }

    held.offset = offset + bytes.length;
    const at = held.p;
    const next = at + held.word();
    const words = held.word();

    // Legacy text conversion reports unsupported code pages as a side effect.
    // Reserve its worst case before calling it, so a retry never reports twice.
    if (words + (held.decode8 ? size : 0) > remaining) {
      held.p = next;

      return;
    }

    const base = dataStart * 8;
    const dataEnd = base + held.word();
    const start = held.word();
    const stop = held.word();
    const read = held.word();
    const handleEnd = base + held.word();
    const end = base + 8 * size;
    const handleStart = end - raw.handleStreamBits;

    if (held.word() !== size) {
      batches.delete(data);

      return;
    }

    const layout = {
      dataStart: reader.pos,
      dataEnd,
      textStart: start ? base + start : -1,
      textEnd: stop ? base + stop : -1,
      textRead: format.version < R2007 ? dataEnd : read ? base + read : -1,
      flagBit: handleStart - Number(format.version >= R2007),
      handleStart,
      handleEnd,
      end,
    };

    held.extra = 0;
    const rec = held.record(plan.layout);

    if (held.p !== next) throw new RangeError("Invalid field result");

    return { rec, layout, words: words + held.extra };
  };
}
