// A schema lists a bit-coded record's fields in file order. Each field names its encoding,
// using the abbreviations of ODA spec chapter 2.
//
// From AC1021 on, a record is split over three bit streams: plain data, text and handle
// references (spec 20.1). A schema keeps the fields in their logical order and the encoding
// decides the stream.
import { isBigint, isNumber, isObjectOrArray, isRecord, isString } from "../../guards.ts";

export interface Handle {
  /** Reference code (spec 2.13). */
  code: number;
  value: number;
}

/** A color as stored outside entities (spec 2.11, "CMC"). */
export interface Cmc {
  index: number;
  rgb: number;
  /** Bit 0: a color name follows. Bit 1: a book name follows. */
  flags: number;
  name?: string;
  book?: string;
}

/** An entity's color (spec 2.11, "ENC"). */
export interface Enc {
  /**
   * Flag bits and color index: 0x8000 a true color, held in `rgb` unless 0x4000, a color of a book,
   * whose DBCOLOR the entity's handle `colorBook` names holds it.
   */
  raw: number;
  rgb?: number;
  transparency?: number;
}

/** One block of extended data: the application it belongs to and its raw bytes. */
export interface Eed {
  app: Handle;
  data: number[];
}

export type ScalarType =
  | "B"
  | "BB"
  | "BS"
  | "BL"
  | "BLL"
  | "BD"
  | "RC"
  | "RS"
  | "RL"
  | "RD"
  | "2RD"
  | "3RD"
  | "2BD"
  | "3BD"
  | "BE"
  | "BT"
  | "DD"
  | "TV"
  /**
   * A text read only up to `FIELD_STRING` characters: a longer one is passed over and read as its
   * count. Written as a TV.
   */
  | "TS"
  | "H"
  /** A handle kept in the data stream: an object's own handle, HANDSEED. */
  | "XH"
  | "CMC"
  /** A CMC in its R2004+ form even in an earlier file, as old TABLESTYLE rows hold it. */
  | "CMCFULL"
  | "ENC"
  | "EED"
  | "OT";

export type Rec = { [name: string]: Value };

export type Value =
  | number
  | bigint
  | string
  | Handle
  | Cmc
  | Enc
  | number[]
  | Value[]
  | Rec
  | Eed[];

export interface FieldContext {
  /** The record that holds the array this item is in. */
  parent: Rec | undefined;
  /** Index of this item in its array, or of this value in a scalar array. */
  index: number;
  /** The item before this one. */
  prev: Rec | undefined;
}

export interface Field {
  name: string;
  type: ScalarType | readonly Field[];
  /** The field is present only when this returns true. */
  when?: (r: Rec, c: FieldContext) => boolean;
  /** Makes the field an array of this length. */
  count?: (r: Rec, c: FieldContext) => number;
  /**
   * Makes the field an array of non-zero numbers of any length, which a zero ends; or of records,
   * each with a number first, which a record of a zero there ends.
   */
  zeroEnded?: true;
  /**
   * Makes an "RC" field an array of bytes of any length, which ends with the first of these
   * endings it reaches, the ending kept.
   */
  endsWith?: readonly (readonly number[])[];
  /** For "DD": the default the value is stored against. */
  def?: (r: Rec, c: FieldContext) => number;
  /** The first format that holds the field, as `R2007`; every format does when unset. */
  from?: number;
  /** The first format that no longer holds it. */
  before?: number;
}

/** The layout of each fixed type, by its type number. */
export interface FieldsByType {
  readonly [type: number]: readonly Field[];
}

/** The layout of each class-based type, by its DXF name. */
export interface FieldsByClass {
  readonly [name: string]: readonly Field[];
}

/** The formats, by the number of their version code: `AC1018` is 18. */
export const R2000 = 15;
export const R2004 = 18;
export const R2007 = 21;
export const R2010 = 24;
export const R2013 = 27;
export const R2018 = 32;

/** Whether a format holds a field, by its `from` and `before`. */
export const holds = (f: Field, version: number): boolean =>
  (f.from === undefined || version >= f.from) && (f.before === undefined || version < f.before);

/** Whether a field's type is one encoding, rather than the fields of a record. */
export function isScalarType(type: ScalarType | readonly Field[]): type is ScalarType {
  return typeof type === "string";
}

/** Reads a numeric field of a record, for use in `when`, `count` and `def`. */
export function num(r: Rec, name: string): number {
  const v = r[name];

  if (!isNumber(v)) throw new TypeError(`field ${name} is not a number`);

  return v;
}

/** A record's values by schema field type. Absent fields are undefined. */
export const fieldOf = {
  number(r: Rec, name: string): number | undefined {
    const v = r[name];

    return isNumber(v) ? v : undefined;
  },
  text(r: Rec, name: string): string | undefined {
    const v = r[name];

    return isString(v) ? v : undefined;
  },
  bigint(r: Rec, name: string): bigint | undefined {
    const v = r[name];

    return isBigint(v) ? v : undefined;
  },
  /** A field of the fields of a record, or of a color or a handle. */
  record(r: Rec, name: string): Rec | undefined {
    const v = r[name];

    // SAFETY: an object that is not a list is a record of fields, a color or a handle, and each
    // of those is read here by the names of its own fields.
    return isRecord(v) ? (v as Rec) : undefined;
  },
  /** A list of records: a field of fields with a count, or one a zero ends. */
  records(r: Rec, name: string): Rec[] | undefined {
    const v = r[name];

    // SAFETY: the schema gives each list field one type, and this reads the fields of records.
    return Array.isArray(v) ? (v as Rec[]) : undefined;
  },
  /** A list of texts: a "TV" field with a count. */
  texts(r: Rec, name: string): string[] | undefined {
    const v = r[name];

    // SAFETY: the schema gives each list field one type, and this reads those of texts.
    return Array.isArray(v) ? (v as string[]) : undefined;
  },
  /** A list of numbers: a point, or the items of a scalar field with a count. */
  numbers(r: Rec, name: string): number[] | undefined {
    const v = r[name];

    // SAFETY: the schema gives each list field one type, and this reads those of numbers.
    return Array.isArray(v) ? (v as number[]) : undefined;
  },
  /** A list of points: a "2RD", "3BD" or like field with a count. */
  points(r: Rec, name: string): number[][] | undefined {
    const v = r[name];

    // SAFETY: the schema gives each list field one type, and this reads those of points.
    return Array.isArray(v) ? (v as number[][]) : undefined;
  },
  handle(r: Rec, name: string): Handle | undefined {
    const v = r[name];

    return isHandle(v) ? v : undefined;
  },
  /** A list of handles: an "H" field with a count. */
  handles(r: Rec, name: string): Handle[] | undefined {
    const v = r[name];

    // SAFETY: the schema gives each list field one type, and this reads those of handles.
    return Array.isArray(v) ? (v as Handle[]) : undefined;
  },
  cmc(r: Rec, name: string): Cmc | undefined {
    const v = r[name];

    return isCmc(v) ? v : undefined;
  },
  enc(r: Rec, name: string): Enc | undefined {
    const v = r[name];

    return isEnc(v) ? v : undefined;
  },
  /** An "EED" field: the blocks of extended data. */
  eed(r: Rec, name: string): Eed[] | undefined {
    const v = r[name];

    // SAFETY: the schema gives each list field one type, and this reads the "EED" ones.
    return Array.isArray(v) ? (v as Eed[]) : undefined;
  },
};

/** A handle, which has a reference code and a value. */
export function isHandle(value: Value | undefined): value is Handle {
  return isObjectOrArray(value) && "code" in value && "value" in value;
}

/** A "CMC" color, which has an index. */
export function isCmc(value: Value | undefined): value is Cmc {
  return isObjectOrArray(value) && "index" in value && "flags" in value;
}

/** An "ENC" color, which has its raw flags and index. */
export function isEnc(value: Value | undefined): value is Enc {
  return isObjectOrArray(value) && "raw" in value;
}

/** The context of a record that no list holds. */
export const TOP: FieldContext = { parent: undefined, index: 0, prev: undefined };

/** Shorthand for a field. */
export function f(name: string, type: ScalarType, extra: Partial<Field> = {}): Field {
  return { name, type, ...extra };
}

/** Describe the operands of a schema callback for readers that run a whole layout
 * outside JavaScript. Unregistered callbacks still run in the reference decoder. */
type FieldRule = (rec: Rec, context: FieldContext) => number | boolean;

export interface Operands {
  op: string;
  names: readonly string[];
  argument: number;
}

const rules = new WeakMap<FieldRule, Operands>();

export function rule<T extends FieldRule>(
  op: string,
  names: readonly string[],
  fn: T,
  argument = 0,
): T {
  rules.set(fn, { op, names, argument });

  return fn;
}

export const operandsOf = (fn: FieldRule): Operands | undefined => rules.get(fn);
export const countOf = (name: string) => rule("value", [name], (r) => num(r, name));
export const fixedCount = (n: number) => rule("constant", [], () => n, n);

export const optionalCount = (name: string) =>
  rule("optional", [name], (r) => (name in r ? num(r, name) : 0));

export const graphicsCount = rule("value", ["graphicsSize"], (r) => Number(r.graphicsSize));

export const equalTo = (name: string, value: number) =>
  rule("equal", [name], (r) => num(r, name) === value, value);

export const hasBit = (name: string, mask: number) =>
  rule("set", [name], (r) => (num(r, name) & mask) !== 0, mask);
