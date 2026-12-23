// Bit-level writer for the encodings of ODA spec chapter 2. Bits fill each byte from its
// most significant bit.

const F64 = new DataView(new ArrayBuffer(8));

export class BitWriter {
  private buf: Uint8Array;
  private len = 0;

  constructor(capacityBytes = 64) {
    this.buf = new Uint8Array(capacityBytes);
  }

  /** Length in bits. */
  get bitLength(): number {
    return this.len;
  }

  private reserve(bits: number): void {
    const need = (this.len + bits + 7) >> 3;

    if (need <= this.buf.length) return;
    const next = new Uint8Array(Math.max(need, this.buf.length * 2));
    next.set(this.buf);
    this.buf = next;
  }

  /** Writes the low `n` bits of `value`, most significant first. `n` is at most 32. */
  bits(value: number, n: number): void {
    this.reserve(n);
    let left = n;

    while (left > 0) {
      const free = 8 - (this.len & 7);
      const take = Math.min(free, left);
      const chunk = (value >>> (left - take)) & ((1 << take) - 1);
      this.buf[this.len >> 3]! |= chunk << (free - take);
      this.len += take;
      left -= take;
    }
  }

  bit(v: number | boolean): void {
    this.bits(v ? 1 : 0, 1);
  }

  /** Raw char: 8 bits. */
  rc(v: number): void {
    this.bits(v & 0xff, 8);
  }

  /** Raw short: 2 bytes, least significant first. */
  rs(v: number): void {
    this.rc(v);
    this.rc(v >>> 8);
  }

  /** Raw long: 4 bytes, least significant first. */
  rl(v: number): void {
    this.rs(v);
    this.rs(v >>> 16);
  }

  /** Raw double: 8 bytes IEEE, least significant first. */
  rd(v: number): void {
    F64.setFloat64(0, v, true);

    for (let i = 0; i < 8; i++) this.rc(F64.getUint8(i));
  }

  bytes(data: Uint8Array): void {
    for (const b of data) this.rc(b);
  }

  /** Two-bit code. */
  bb(v: number): void {
    this.bits(v, 2);
  }

  /** Bitshort (spec 2.2). */
  bs(v: number): void {
    if (v === 0) this.bb(2);
    else if (v === 256) this.bb(3);
    else if (v > 0 && v < 256) {
      this.bb(1);
      this.rc(v);
    } else {
      this.bb(0);
      this.rs(v);
    }
  }

  /** Bitlong (spec 2.3). */
  bl(v: number): void {
    if (v === 0) this.bb(2);
    else if (v > 0 && v < 256) {
      this.bb(1);
      this.rc(v);
    } else {
      this.bb(0);
      this.rl(v);
    }
  }

  /**
   * Bitlonglong (spec 2.4): a 3-bit byte count, then that many bytes, low byte first. The
   * count is a plain 3-bit number: the leading CAD app stores the value 0 as three zero bits.
   */
  bll(v: bigint): void {
    let n = 0;

    for (let t = v; t > 0n; t >>= 8n) n++;

    if (n > 7) throw new RangeError("BLL value needs more than 7 bytes");
    this.bits(n, 3);

    for (let i = 0; i < n; i++) this.rc(Number((v >> BigInt(8 * i)) & 0xffn));
  }

  /** Bitdouble (spec 2.5). */
  bd(v: number): void {
    if (v === 0 && !Object.is(v, -0)) this.bb(2);
    else if (v === 1) this.bb(1);
    else {
      this.bb(0);
      this.rd(v);
    }
  }

  /** Bitdouble with default (spec 2.9). Picks the shortest form that reproduces `v`. */
  dd(v: number, def: number): void {
    F64.setFloat64(0, def, true);
    const d0 = F64.getUint32(0, true);
    const d1 = F64.getUint32(4, true);
    F64.setFloat64(0, v, true);
    const v0 = F64.getUint32(0, true);
    const v1 = F64.getUint32(4, true);

    if (v0 === d0 && v1 === d1) this.bb(0);
    else if (v1 === d1) {
      this.bb(1);
      this.rl(v0);
    } else if (v1 >>> 16 === d1 >>> 16) {
      this.bb(2);
      this.rs(v1 & 0xffff);
      this.rl(v0);
    } else {
      this.bb(3);
      this.rd(v);
    }
  }

  /** Bit thickness, R2000+ form (spec 2.10). */
  bt(v: number): void {
    if (v === 0) this.bit(1);
    else {
      this.bit(0);
      this.bd(v);
    }
  }

  /** Bit extrusion, R2000+ form (spec 2.8). */
  be(x: number, y: number, z: number): void {
    if (x === 0 && y === 0 && z === 1) this.bit(1);
    else {
      this.bit(0);
      this.bd(x);
      this.bd(y);
      this.bd(z);
    }
  }

  /** Object type, R2010+ form (spec 2.12). */
  ot(type: number): void {
    if (type < 0x100) {
      this.bb(0);
      this.rc(type);
    } else if (type >= 0x1f0 && type <= 0x2ef) {
      this.bb(1);
      this.rc(type - 0x1f0);
    } else {
      this.bb(2);
      this.rs(type);
    }
  }

  /** Handle reference (spec 2.13): code, byte count, then the value's bytes, high byte first. */
  handle(code: number, value: number): void {
    // A value below 0 is the reader's key of a handle from 2^53, which a double cannot hold:
    // -1 is 2^53, -2 is 2^53 + 1, and on.
    if (value < 0) {
      const big = 2n ** 53n + BigInt(-value - 1);
      const bytes: number[] = [];

      for (let t = big; t > 0n; t >>= 8n) bytes.unshift(Number(t & 0xffn));
      this.bits(code, 4);
      this.bits(bytes.length, 4);

      for (const b of bytes) this.rc(b);

      return;
    }

    let n = 0;

    for (let t = value; t > 0; t = Math.floor(t / 256)) n++;
    this.bits(code, 4);
    this.bits(n, 4);

    for (let i = n - 1; i >= 0; i--) this.rc(Math.floor(value / 2 ** (8 * i)) & 0xff);
  }

  /** Unicode text: a bitshort character count, then 2 bytes per UTF-16 code unit. */
  tu(s: string): void {
    // The count is 16 bits, and the leading CAD app refuses a text whose count is 0xFFFF.
    if (s.length > 0xfffe)
      throw new RangeError(`a text of ${s.length} characters does not fit: the most is 65534`);
    this.bs(s.length);

    for (let i = 0; i < s.length; i++) this.rs(s.charCodeAt(i));
  }

  /** Appends every bit of another writer. */
  append(other: BitWriter): void {
    const whole = other.len >> 3;
    this.reserve(other.len);

    if ((this.len & 7) === 0) {
      this.buf.set(other.buf.subarray(0, whole), this.len >> 3);
      this.len += whole * 8;
    } else {
      for (let i = 0; i < whole; i++) this.rc(other.buf[i]!);
    }

    const rest = other.len & 7;

    if (rest) this.bits(other.buf[whole]! >> (8 - rest), rest);
  }

  /** Pads with zero bits to a byte boundary. */
  align(): void {
    const rest = this.len & 7;

    if (rest) this.bits(0, 8 - rest);
  }

  /** Copies the zero-padded bytes into a batch and returns the next offset. */
  copyTo(target: Uint8Array, offset: number): number {
    const length = Math.ceil(this.len / 8);
    target.set(this.buf.subarray(0, length), offset);

    return offset + length;
  }

  /** The bytes written, zero-padded to a whole byte. */
  toBytes(): Uint8Array {
    return this.buf.slice(0, (this.len + 7) >> 3);
  }
}

/** Modular char (spec 2.6): 7 bits per byte, low group first, high bit set on all but the last. */
export function modularChar(value: number, signed = false): number[] {
  const out: number[] = [];
  let v = Math.abs(value);
  const lastBits = signed ? 0x40 : 0x80;

  while (v >= lastBits) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }

  out.push(signed && value < 0 ? v | 0x40 : v);

  return out;
}

/** Modular short (spec 2.7): 15 bits per little-endian short, high bit set on all but the last. */
export function modularShort(value: number): number[] {
  const out: number[] = [];
  let v = value;

  while (v >= 0x8000) {
    out.push(v & 0xff, ((v >> 8) & 0x7f) | 0x80);
    v = Math.floor(v / 0x8000);
  }

  out.push(v & 0xff, v >> 8);

  return out;
}
