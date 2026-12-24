// Decode data, strings and handles from their bit streams. Before allocating, bound every count by
// the bits left divided by the minimum bits per item. Charge the decoded values to the read's
// `DecodeBudget`.
import { ReadError } from "../groups.ts";
import {
  holds,
  isScalarType,
  R2004,
  R2018,
  TOP,
  type Cmc,
  type Eed,
  type Enc,
  type Field,
  type FieldContext,
  type Rec,
  type ScalarType,
  type Value,
} from "./schema.ts";
import { isString } from "../../guards.ts";
import { Malformed, type BitReader } from "./bits.ts";
import { FIELD_STRING } from "../fields.ts";

export interface ReadStreams {
  data: BitReader;
  /** The string stream, or the data stream itself in a format that holds its text inline. */
  text: BitReader | undefined;
  handles: BitReader;
  /** The format, `R2018` when unset (`./schema.ts`). */
  version?: number;
  /** For the formats before R2007, which hold text in bytes: the file's code page. */
  decode8?: (bytes: Uint8Array) => string;
  /** What the read may still build, which every value decoded is charged to. */
  budget?: DecodeBudget | undefined;
}

/**
 * What decoding may still build in one read, in units of about 8 bytes of memory each: what each
 * value, record and list slot it makes takes, as `WORDS`, `RECORD_WORDS` and `CHUNK_WORDS` give
 * it. A few bits can state a long list of values that take none, or a byte that becomes a number
 * in an array, so a small file could otherwise build a model many times its size. A list whose
 * stated count cannot fit in what is left is `Malformed`, and nothing of it is built. What is
 * built past the budget is a `ReadError` for the whole read.
 */
export class DecodeBudget {
  readonly units: number;
  left: number;
  /** How many lists `hold` refused. */
  refused = 0;
  constructor(units: number) {
    this.units = units;
    this.left = units;
  }
  /** Charges `n` units for what decoding the field `name`, or a record where it is empty, builds. */
  take(n: number, name: string): void {
    if (!(n >= 0 && n <= this.left))
      throw new ReadError(
        `decoding ${name ? `the field ${name}` : "a record"} needs ${n} units, past the ${this.units} units a read of this file may build`,
      );
    this.left -= n;
  }
  /** Throws `Malformed` unless `n` units are left for a list of `items` the field `name` states. */
  hold(n: number, items: number, name: string): void {
    if (n >= 0 && n <= this.left) return;
    this.refused++;
    throw new Malformed(`field ${name} counts ${items} items, more than the read may still build`);
  }
}

/**
 * About what a value of each type builds, in 8-byte words, with the slot that holds it: a number in
 * a word, a double outside an array of doubles as a heap number, a point as an array and its
 * doubles, a handle and a color as small objects. A text adds a word for each 4 characters.
 */
const WORDS: Readonly<Record<ScalarType, number>> = {
  B: 1,
  BB: 1,
  BS: 1,
  BL: 1,
  BLL: 4,
  BD: 3,
  RC: 1,
  RS: 1,
  RL: 1,
  RD: 3,
  "2RD": 9,
  "3RD": 10,
  "2BD": 9,
  "3BD": 10,
  BE: 10,
  BT: 1,
  DD: 3,
  TV: 4,
  TS: 4,
  H: 6,
  XH: 6,
  OT: 1,
  CMC: 8,
  CMCFULL: 8,
  ENC: 7,
  EED: 5,
};

/** About what an object of up to four fields builds, with the slot that holds it, in 8-byte words. */
export const RECORD_WORDS = 9;

/** The last record whose decoder found every number finite as it read them. */
let lastFinite: Rec | undefined;

/** Notes that every number `record` holds is finite, so that the next check need not look. */
export const noteFinite = (record: Rec): void => {
  lastFinite = record;
};

/** True for a record just noted as finite. Any other needs its fields checked. */
export const knownFinite = (record: Rec): boolean => record === lastFinite;

/**
 * What each slot of a list costs past its word while the list grows: the copies a growing array
 * leaves behind until they are collected.
 */
export const GROWTH_WORDS = 2;

/** About what a chunk of extended data builds before its bytes: its handle, list and object. */
const CHUNK_WORDS = 18;

const itemWords = new WeakMap<readonly Field[], number>();

/** The fewest units one item of a list of `type` builds, whatever its record holds. */
function wordsOf(type: ScalarType | readonly Field[]): number {
  if (isScalarType(type)) return WORDS[type] + GROWTH_WORDS;
  const known = itemWords.get(type);

  if (known !== undefined) return known;
  let words = RECORD_WORDS + GROWTH_WORDS;

  for (const f of type) {
    // A field that may be left out, or that may hold no items, builds nothing for sure.
    if (f.when || f.count || f.zeroEnded || f.endsWith) continue;

    if (f.from !== undefined || f.before !== undefined) continue;
    words += isScalarType(f.type) ? WORDS[f.type] : wordsOf(f.type) - GROWTH_WORDS;
  }

  itemWords.set(type, words);

  return words;
}

/** The fewest bits a value takes in the data, string and handle streams. */
type Bits = readonly [data: number, text: number, handles: number];

const SCALAR_BITS: Readonly<Record<ScalarType, Bits>> = {
  B: [1, 0, 0],
  BB: [2, 0, 0],
  BS: [2, 0, 0],
  BL: [2, 0, 0],
  BLL: [3, 0, 0],
  BD: [2, 0, 0],
  RC: [8, 0, 0],
  RS: [16, 0, 0],
  RL: [32, 0, 0],
  RD: [64, 0, 0],
  "2RD": [128, 0, 0],
  "3RD": [192, 0, 0],
  "2BD": [4, 0, 0],
  "3BD": [6, 0, 0],
  BE: [1, 0, 0],
  BT: [1, 0, 0],
  DD: [2, 0, 0],
  TV: [0, 2, 0],
  TS: [0, 2, 0],
  H: [0, 0, 8],
  XH: [8, 0, 0],
  OT: [10, 0, 0],
  CMC: [12, 0, 0],
  CMCFULL: [12, 0, 0],
  ENC: [2, 0, 0],
  EED: [2, 0, 0],
};

/** The most items of a list that take no bits at all, such as a list of empty records. */
const FREE_ITEMS = 1 << 16;

/** Where the three streams are, to tell an item that took no bits. */
const at = (s: ReadStreams): number => s.data.pos + (s.text?.pos ?? 0) + s.handles.pos;

const itemBits = new WeakMap<readonly Field[], Bits>();

/** The fewest bits one item of a field takes, whatever its record holds. */
function bitsOf(type: ScalarType | readonly Field[]): Bits {
  if (isScalarType(type)) return SCALAR_BITS[type];
  const known = itemBits.get(type);

  if (known) return known;
  let [d, t, h] = [0, 0, 0];

  for (const f of type) {
    // A field that may be left out, or that may hold no items, takes no bits for sure.
    if (f.when || f.count || f.from !== undefined || f.before !== undefined) continue;
    const [fd, ft, fh] = f.zeroEnded ? SCALAR_BITS.RC : bitsOf(f.type);
    d += fd;
    t += ft;
    h += fh;
  }

  const bits: Bits = [d, t, h];
  itemBits.set(type, bits);

  return bits;
}

/** Throws unless `n` items of `type` can fit in what is left of the streams. */
function hold(n: number, type: ScalarType | readonly Field[], s: ReadStreams, name: string): void {
  if (!Number.isInteger(n) || n < 0) throw new Malformed(`field ${name} counts ${n} items`);
  const [d, t, h] = bitsOf(type);

  const fits =
    (d === 0 || n * d <= s.data.left) &&
    (t === 0 || n * t <= (s.text?.left ?? 0)) &&
    (h === 0 || n * h <= s.handles.left);

  if (!fits) throw new Malformed(`field ${name} counts ${n} items, more than the record holds`);
}

export function decodeFields(
  fields: readonly Field[],
  s: ReadStreams,
  rec: Rec = {},
  ctx: FieldContext = TOP,
): Rec {
  const version = s.version ?? R2018;

  for (const f of fields) {
    try {
      if (!holds(f, version)) continue;

      if (f.when && !f.when(rec, ctx)) continue;

      if (f.endsWith) {
        const bytes: number[] = [];
        rec[f.name] = bytes;

        const ends = (end: readonly number[]) =>
          bytes.length >= end.length &&
          end.every((b, i) => bytes[bytes.length - end.length + i] === b);

        while (!f.endsWith.some(ends)) {
          s.budget?.take(WORDS.RC + GROWTH_WORDS, f.name);
          bytes.push(s.data.rc());
        }
      } else if (f.zeroEnded && isScalarType(f.type)) {
        const items: Value[] = [];
        rec[f.name] = items;

        for (;;) {
          const item = decodeScalar(f, f.type, s, rec, ctx);

          if (item === 0) break;
          s.budget?.take(GROWTH_WORDS, f.name);
          items.push(item);
        }
      } else if (f.zeroEnded && !isScalarType(f.type)) {
        // Items whose first field, a number, is 0 for none: a 0 there ends the list.
        const [lead, ...rest] = f.type;
        const items: Rec[] = [];
        rec[f.name] = items;

        for (;;) {
          const c: FieldContext = { parent: rec, index: items.length, prev: items.at(-1) };
          s.budget?.take(RECORD_WORDS + GROWTH_WORDS, f.name);
          const item = decodeFields([lead!], s, {}, c);

          if (item[lead!.name] === 0) break;
          items.push(decodeFields(rest, s, item, c));
        }
      } else if (f.count) {
        const n = f.count(rec, ctx);
        const type = f.type;
        hold(n, type, s, f.name);
        s.budget?.hold(n * wordsOf(type), n, f.name);

        if (isScalarType(type)) {
          const items: Value[] = [];
          rec[f.name] = items;

          for (let i = 0; i < n; i++) {
            s.budget?.take(GROWTH_WORDS, f.name);
            items.push(decodeScalar(f, type, s, rec, { parent: rec, index: i, prev: undefined }));
          }
        } else {
          const items: Rec[] = [];
          rec[f.name] = items;
          // An item whose fields may all be left out can take no bits, so those are counted.
          let free = 0;

          for (let i = 0; i < n; i++) {
            const c: FieldContext = { parent: rec, index: i, prev: items[i - 1] };
            const before = at(s);
            s.budget?.take(RECORD_WORDS + GROWTH_WORDS, f.name);
            items.push(decodeFields(type, s, {}, c));

            if (at(s) === before && ++free > FREE_ITEMS)
              throw new Malformed(`field ${f.name} holds more than ${FREE_ITEMS} empty items`);
          }
        }
      } else if (isScalarType(f.type)) rec[f.name] = decodeScalar(f, f.type, s, rec, ctx);
      else {
        s.budget?.take(RECORD_WORDS, f.name);
        rec[f.name] = decodeFields(f.type, s, {}, { parent: rec, index: 0, prev: undefined });
      }
    } catch (e) {
      if (!(e instanceof Error) || e instanceof ReadError) throw e;
      throw new Malformed(
        e.message.includes(" <- ")
          ? `${e.message} ${f.name}`
          : `${e.message} <- in field ${f.name}`,
      );
    }
  }

  return rec;
}

function text(s: ReadStreams, name: string): string {
  if (!s.text) throw new Malformed("text field but no string stream");
  const t = s.decode8 ? s.text.tv(s.decode8) : s.text.tu();
  // Charged once built: its count, at most 65,535 characters, is held to the bits left first.
  s.budget?.take(Math.ceil(t.length / 4), name);

  return t;
}

function decodeScalar(
  f: Field,
  type: ScalarType,
  s: ReadStreams,
  rec: Rec,
  c: FieldContext,
): Value {
  const d = s.data;
  s.budget?.take(WORDS[type], f.name);

  switch (type) {
    case "B":
      return d.bit();
    case "BB":
      return d.bb();
    case "BS":
      return d.bs();
    case "BL":
      return d.bl();
    case "BLL":
      return d.bll();
    case "BD":
      return d.bd();
    case "RC":
      return d.rc();
    case "RS":
      return d.rs();
    case "RL":
      return d.rl();
    case "RD":
      return d.rd();
    case "2RD":
      return [d.rd(), d.rd()];
    case "3RD":
      return [d.rd(), d.rd(), d.rd()];
    case "2BD":
      return [d.bd(), d.bd()];
    case "3BD":
      return [d.bd(), d.bd(), d.bd()];
    case "BE":
      return d.be();
    case "BT":
      return d.bt();
    case "DD":
      if (!f.def) throw new TypeError(`field ${f.name} needs a default`);

      return d.dd(f.def(rec, c));
    case "TV":
      return text(s, f.name);
    case "TS": {
      if (!s.text) throw new Malformed("text field but no string stream");

      const t = s.decode8
        ? s.text.tvAtMost(s.decode8, FIELD_STRING)
        : s.text.tuAtMost(FIELD_STRING);

      // Charged once built: its count, at most `FIELD_STRING` characters, is held to the bits left.
      if (isString(t)) s.budget?.take(Math.ceil(t.length / 4), f.name);

      return t;
    }

    case "H":
      return s.handles.handle();
    case "XH":
      return d.handle();
    case "OT":
      return d.ot();
    case "CMC":
    case "CMCFULL": {
      if (type === "CMC" && (s.version ?? R2018) < R2004) {
        const index = d.bs();

        return { index, rgb: (0xc3 << 24) | (index & 0xff), flags: 0 };
      }

      const col: Cmc = { index: d.bs(), rgb: d.bl(), flags: d.rc() };

      if (col.flags & 1) col.name = text(s, f.name);

      if (col.flags & 2) col.book = text(s, f.name);

      return col;
    }

    case "ENC": {
      const col: Enc = { raw: d.bs() & 0xffff };

      if ((s.version ?? R2018) < R2004) return col;

      // A color of a book holds its true color in the DBCOLOR the entity's `colorBook` names.
      if (col.raw & 0x8000 && !(col.raw & 0x4000)) col.rgb = d.bl();

      if (col.raw & 0x2000) col.transparency = d.bl();

      return col;
    }

    case "EED": {
      const out: Eed[] = [];

      for (;;) {
        const size = d.bs();

        if (size === 0) return out;

        if (size < 0) throw new Malformed(`extended data of ${size} bytes`);
        const app = d.handle();
        hold(size, "RC", s, f.name);
        s.budget?.take(CHUNK_WORDS + GROWTH_WORDS + size * (WORDS.RC + GROWTH_WORDS), f.name);
        const data: number[] = [];

        for (let i = 0; i < size; i++) data.push(d.rc());
        out.push({ app, data });
      }
    }
  }
}
