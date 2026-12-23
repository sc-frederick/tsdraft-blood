import { CLASS_FIELDS, CLASSES_HEAD_FIELDS } from "../src/read/dwg/class-schema.ts";
import { HEADER_FIELDS } from "../src/read/dwg/header-schema.ts";
import { holds, isScalarType, num, R2018, TOP } from "../src/read/dwg/schema.ts";
import { LINE_FIELDS, SEQEND_FIELDS } from "../src/read/dwg/object-schemas.ts";
import { emitObjects } from "./objects.mjs";

// Wire tags shared with field_values in fields.blood. Resolve the schema's
// version and scalar types once. Its JS callbacks still own when/count/def.
const tags = {
  B: 1,
  BB: 2,
  BS: 3,
  BL: 4,
  BLL: 5,
  BD: 6,
  RC: 7,
  RS: 8,
  RL: 9,
  RD: 10,
  "2RD": 11,
  "3RD": 12,
  "2BD": 13,
  "3BD": 14,
  BE: 15,
  BT: 16,
  DD: 17,
  TV: 18,
  TS: 18,
  H: 19,
  XH: 20,
  CMC: 21,
  CMCFULL: 21,
  ENC: 22,
  EED: 23,
  OT: 24,
};

const plans = new WeakMap();

function plan(fields) {
  let steps = plans.get(fields);

  if (steps) return steps;
  steps = [];

  for (const f of fields) {
    if (!holds(f, R2018)) continue;
    const tag = isScalarType(f.type) ? tags[f.type] : 0;

    if (tag === undefined) throw new TypeError("Unknown DWG field type " + f.type);
    steps.push({
      name: f.name,
      tag,
      when: f.when,
      count: f.count,
      def: f.def,
      zero: f.zeroEnded,
      ends: f.endsWith,
      nested: tag ? undefined : plan(f.type),
    });
  }

  // SEQEND is exactly the shared entity prefix. Compare field identity,
  // since some nested records have similar names and a different layout.
  if (SEQEND_FIELDS.every((f, i) => fields[i] === f)) {
    const head = steps.splice(0, SEQEND_FIELDS.filter((f) => holds(f, R2018)).length);
    steps.unshift({ head });
  }

  plans.set(fields, steps);

  return steps;
}

// Little-endian integers, IEEE doubles (including -0), and raw UTF-16.
// There is no bit packing or compressed representation on the JS side.
class Values {
  data = new Uint8Array(32 * 1024);
  view = new DataView(this.data.buffer);
  at = 0;

  reserve(n) {
    const need = this.at + n;

    if (need <= this.data.length) return;

    if (need > 2_000_000_000) throw new RangeError("DWG field batch exceeds byte limit");
    const next = new Uint8Array(Math.max(need, this.data.length * 2));
    next.set(this.data);
    this.data = next;
    this.view = new DataView(next.buffer);
  }

  word(n) {
    this.view.setUint32(this.at, n, true);
    this.at += 4;
  }

  double(n) {
    this.view.setFloat64(this.at, n, true);
    this.at += 8;
  }

  handle(h) {
    this.data[this.at++] = h.code;
    this.double(h.value);
  }

  text(s) {
    if (s.length > 0xfffe)
      throw new RangeError(`a text of ${s.length} characters does not fit: the most is 65534`);
    this.reserve(4 + s.length * 2);
    this.word(s.length);

    for (let i = 0; i < s.length; i++) {
      this.view.setUint16(this.at, s.charCodeAt(i), true);
      this.at += 2;
    }
  }

  bytes(values) {
    this.reserve(4 + values.length);
    this.word(values.length);
    this.data.set(values, this.at);
    this.at += values.length;
  }

  scalar(f, v, rec, ctx) {
    this.reserve(25);
    this.data[this.at++] = f.tag;

    switch (f.tag) {
      case 1:
        this.data[this.at++] = v ? 1 : 0;

        return;
      case 2:
      case 7:
        this.data[this.at++] = v;

        return;
      case 3:
      case 4:
      case 9:
      case 24:
        this.word(v);

        return;
      case 5:
        if (v >= 1n << 56n) throw new RangeError("BLL value needs more than 7 bytes");
        this.view.setBigUint64(this.at, v < 0n ? 0n : v, true);
        this.at += 8;

        return;
      case 6:
      case 10:
      case 16:
        this.double(v);

        return;
      case 8:
        this.view.setUint16(this.at, v, true);
        this.at += 2;

        return;
      case 11:
      case 12:
      case 13:
      case 14:
      case 15:
        this.double(v[0]);
        this.double(v[1]);

        if (f.tag !== 11 && f.tag !== 13) this.double(v[2]);

        return;
      case 17:
        if (!f.def) throw new TypeError(`field ${f.name} needs a default`);
        this.double(v);
        this.double(f.def(rec, ctx));

        return;
      case 18:
        this.text(v);

        return;
      case 19:
      case 20:
        this.handle(v);

        return;
      case 21:
        this.word(v.index);
        this.word(v.rgb);
        this.data[this.at++] = v.flags;
        this.text(v.name ?? "");
        this.text(v.book ?? "");

        return;
      case 22:
        this.word(v.raw);
        this.word(v.rgb ?? 0);
        this.word(v.transparency ?? 0);

        return;
      case 23:
        this.word(v.length);

        for (const e of v) {
          this.reserve(13 + e.data.length);
          this.word(e.data.length);
          this.handle(e.app);
          this.data.set(e.data, this.at);
          this.at += e.data.length;
        }

        return;
    }
  }

  // Marshal the standard entityHead in one pass without sending a tag for
  // each flag. Any variation still uses the complete declarative schema.
  entity(r) {
    if (
      r.eed.length ||
      r.hasGraphics !== 0 ||
      r.reactorCount !== 0 ||
      r.reactors.length ||
      r.noXDictionary !== 1 ||
      r.hasDataStoreData !== 0 ||
      r.color.raw & 0x4000 ||
      r.linetypeScale !== 1 ||
      r.materialFlags !== 0 ||
      r.plotStyleFlags !== 0 ||
      r.shadowFlags !== 0 ||
      r.hasFullVisualStyle !== 0 ||
      r.hasFaceVisualStyle !== 0 ||
      r.hasEdgeVisualStyle !== 0 ||
      r.invisible !== 0 ||
      r.entityMode === undefined ||
      r.linetypeFlags === undefined ||
      r.lineweight === undefined ||
      (r.owner !== undefined) !== (r.entityMode === 0) ||
      (r.linetype !== undefined) !== (r.linetypeFlags === 3) ||
      r.xDictionary !== undefined ||
      r.colorBook !== undefined ||
      r.material !== undefined ||
      r.plotStyle !== undefined ||
      r.fullVisualStyle !== undefined ||
      r.faceVisualStyle !== undefined ||
      r.edgeVisualStyle !== undefined
    )
      return false;
    this.reserve(52);
    this.data[this.at++] = 26;
    this.handle(r.handle);
    this.data[this.at++] = r.entityMode;
    this.data[this.at++] = r.linetypeFlags;
    this.word(r.color.raw);
    this.word(r.color.rgb ?? 0);
    this.word(r.color.transparency ?? 0);
    this.data[this.at++] = r.lineweight;

    if (r.owner) this.handle(r.owner);
    this.handle(r.layer);

    if (r.linetype) this.handle(r.linetype);

    return true;
  }

  fields(steps, rec, ctx) {
    for (const f of steps) {
      if (f.head) {
        if (!this.entity(rec)) this.fields(f.head, rec, ctx);
        continue;
      }

      const v = rec[f.name];

      if (f.when && !f.when(rec, ctx)) {
        if (v !== undefined) throw new TypeError(`field ${f.name} is set but not written`);
        continue;
      }

      if (v === undefined) throw new TypeError(`field ${f.name} is missing`);

      if (f.count || f.zero || f.ends) this.list(f, v, rec, ctx);
      else if (f.tag) this.scalar(f, v, rec, ctx);
      else this.fields(f.nested, v, { parent: rec, index: 0, prev: undefined });
    }
  }

  list(f, v, rec, ctx) {
    if (f.ends) {
      if (
        !Array.isArray(v) ||
        !f.ends.some((end) => end.every((b, i) => v[v.length - end.length + i] === b))
      )
        throw new TypeError(`field ${f.name} needs bytes that end as it ends`);
    } else if (f.zero) {
      if (f.tag) {
        if (!Array.isArray(v) || v.includes(0))
          throw new TypeError(`field ${f.name} needs an array of non-zero numbers`);
      } else {
        const lead = f.nested[0];

        if (!Array.isArray(v) || v.some((item) => item[lead.name] === 0))
          throw new TypeError(`field ${f.name} needs items whose ${lead.name} is not 0`);
      }
    } else {
      const count = f.count(rec, ctx);

      if (!Array.isArray(v) || v.length !== count)
        throw new TypeError(`field ${f.name} needs an array of ${count}`);
    }

    if (f.tag === tags.RC) {
      this.reserve(1);
      this.data[this.at++] = 25;
      this.bytes(v);
    } else {
      for (let i = 0; i < v.length; i++) {
        const item = { parent: rec, index: i, prev: v[i - 1] };

        if (f.tag) this.scalar(f, v[i], rec, item);
        else this.fields(f.nested, v[i], item);
      }
    }

    if (f.zero) this.scalar(f.tag ? f : f.nested[0], 0, rec, ctx);
  }

  start(type) {
    this.reserve(8);
    const start = this.at;
    this.word(0);
    this.word(type);

    return start;
  }

  end(start) {
    this.view.setUint32(start, this.at - start - 8, true);
  }

  encode(call, count) {
    // A tagged value covers its longest encoded form. Allow 22 bytes for
    // the length, modular sizes, type, string size/flag, padding and CRC.
    const bytes = call("tsdraft_fields", this.data.subarray(0, this.at), this.at + count * 14);
    this.at = 0;

    return bytes;
  }
}

export function fieldBatch(emit, call) {
  const values = new Values();
  const handles = [];

  function flush() {
    if (!handles.length) return;
    emitObjects(values.encode(call, handles.length), handles, emit);
    handles.length = 0;
  }

  function record(handle, type, fields, rec) {
    const start = values.start(type);

    if (
      fields === LINE_FIELDS &&
      rec.zIsZero === 1 &&
      rec.startZ === undefined &&
      rec.endZ === undefined &&
      rec.startX !== undefined &&
      rec.endX !== undefined &&
      rec.startY !== undefined &&
      rec.endY !== undefined &&
      rec.thickness === 0 &&
      rec.extrusion[0] === 0 &&
      rec.extrusion[1] === 0 &&
      rec.extrusion[2] === 1 &&
      values.entity(rec)
    ) {
      values.reserve(33);
      values.data[values.at++] = 27;
      values.double(rec.startX);
      values.double(rec.endX);
      values.double(rec.startY);
      values.double(rec.endY);
    } else values.fields(plan(fields), rec, TOP);
    values.end(start);
    handles.push(handle);

    // Keep ordinary calls in the 64 KiB FFI scratch, never split a record.
    if (values.at + 7 * handles.length >= 28 * 1024) flush();
  }

  return { record, flush };
}

export function fieldPayloads(db, call) {
  const values = new Values();
  const header = values.start(0x10000);
  values.fields(plan(HEADER_FIELDS), db.header, TOP);
  values.end(header);
  const classes = values.start(0x10001);
  const max = db.classes.reduce((m, c) => Math.max(m, num(c, "classNumber")), 499);
  values.fields(
    plan(CLASSES_HEAD_FIELDS),
    { maxClassNumber: max, zero1: 0, zero2: 0, trueBit: 1 },
    TOP,
  );

  for (const c of db.classes) values.fields(plan(CLASS_FIELDS), c, TOP);
  values.end(classes);
  const payloads = {};
  emitObjects(values.encode(call, 2), ["header", "classes"], (key, bytes) => {
    payloads[key] = bytes;
  });

  return payloads;
}
