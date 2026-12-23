// The groups of an ASCII DXF, from its bytes as they arrive. A group is two lines: an integer
// code, then a value. Text is UTF-8 from the R2007 format, AC1021, on, and in the code page
// `$DWGCODEPAGE` names before it, so the bytes wait until the header has said which.
import { Sha256 } from "../sha256.ts";

/** Thrown for a file the reader cannot read at all, such as a binary DXF. */
export class ReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReadError";
  }
}

/** The WHATWG label of each code page the leading CAD app names, past the ones that are `windows-NNNN`. */
const CODE_PAGES: ReadonlyMap<string, string> = new Map([
  ["ANSI_874", "windows-874"],
  ["ANSI_932", "shift_jis"],
  ["ANSI_936", "gbk"],
  ["ANSI_949", "euc-kr"],
  ["ANSI_950", "big5"],
  ["DOS437", "ibm437"],
  ["DOS850", "ibm850"],
  ["ISO8859_1", "iso-8859-1"],
  ["ISO8859_2", "iso-8859-2"],
  ["ISO8859_5", "iso-8859-5"],
  ["ISO8859_7", "iso-8859-7"],
  ["ISO8859_9", "windows-1254"],
  ["UTF8", "utf-8"],
]);

/**
 * The characters of bytes 0x80 to 0xFF in the two DOS code pages, which no `TextDecoder` has.
 * Bytes below 0x80 are ASCII in both.
 */
const DOS: ReadonlyMap<string, string> = new Map([
  [
    "ibm437",
    "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0",
  ],
  [
    "ibm850",
    "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0",
  ],
]);

interface Decoder {
  decode(bytes?: Uint8Array, options?: { stream?: boolean }): string;
}

/** A decoder of a single-byte code page from its upper half. */
function singleByte(upper: string): Decoder {
  return {
    decode(bytes = new Uint8Array()) {
      let text = "";

      for (let i = 0; i < bytes.length; i += 8192) {
        const piece = bytes.subarray(i, i + 8192);
        let part = "";

        for (const byte of piece)
          part += byte < 0x80 ? String.fromCharCode(byte) : upper[byte - 0x80];
        text += part;
      }

      return text;
    },
  };
}

const decoderOf = (label: string): Decoder => {
  const upper = DOS.get(label);

  return upper !== undefined ? singleByte(upper) : new TextDecoder(label);
};

/** The encoding of a file's text, from its `$ACADVER` and `$DWGCODEPAGE`. */
export function encodingOf(version: string | undefined, codepage: string | undefined): string {
  if (version === undefined || version.toUpperCase() >= "AC1021") return "utf-8";
  const page = (codepage ?? "").toUpperCase();
  const windows = /^ANSI_(125\d)$/.exec(page);
  const label = windows ? `windows-${windows[1]}` : (CODE_PAGES.get(page) ?? "windows-1252");

  try {
    decoderOf(label);

    return label;
  } catch {
    return "windows-1252";
  }
}

/** How many bytes may wait for the header to name the encoding. */
const HEADER_WAIT = 16 * 1024 * 1024;

const BINARY = "AutoCAD Binary DXF";

/** The longest line read. A DXF's lines are short: a string value holds at most 2,049. */
const MAX_LINE = 1 << 20;

/**
 * The longest header-scan line. The scan holds one Latin-1 character per byte, so it allows the
 * most bytes a line of `MAX_LINE` UTF-16 code units can take in any code page the reader
 * decodes: GB18030's four-byte sequences, which `ANSI_936` reads, give one character each,
 * and UTF-8 and the double-byte pages take fewer. The decoded read then applies `MAX_LINE` in
 * UTF-16 code units.
 */
const HEADER_SCAN_LINE = 4 * MAX_LINE;

/** Bound the text and group offsets passed to a batch scanner, even for a whole byte array. */
const SCAN_BYTES = 32768;

/** Record boundaries and payloads classified by a scanner. */
export type GroupKind = "section" | "end" | "mleader" | "record" | "binary" | "xdata" | "value";

type GroupSink = (code: number, value: string, kind?: GroupKind) => void;

/** An optional scanner for the preliminary Latin-1 header and the decoded groups. */
export type GroupScanner = (
  group: GroupSink,
  header: boolean,
  limit: number,
) => {
  /** Returns true at the end of the header or the file. */
  push(text: string): boolean;
  end(): void;
};

export function tooLong(line: number): never {
  throw new ReadError(`Line ${line} is longer than ${MAX_LINE} UTF-16 code units`);
}

export function badCode(line: number): never {
  throw new ReadError(
    `Line ${line} should hold a group code, an integer, and holds something else`,
  );
}

export function missingValue(code: string): never {
  throw new ReadError(
    `The file ends after group code ${JSON.stringify(code.trim().slice(0, 80))}, with no value`,
  );
}

/** What a read of the whole input gives once it ends: its SHA-256 and its length in bytes. */
export interface ReadEnd {
  readonly sha256: string;
  readonly bytes: number;
}

/**
 * Splits a DXF into groups and hands each to `group`. Feed it the bytes with `push`, then call
 * `end`. It hashes every byte. Between chunks it keeps at most an unfinished pair besides
 * the bytes that wait for the header.
 */
export class GroupReader {
  readonly #group: GroupSink;
  #headerScan: ReturnType<GroupScanner> | undefined;
  readonly #bodyScan: ReturnType<GroupScanner> | undefined;
  readonly #hash = new Sha256();
  #bytes = 0;
  #waiting: Uint8Array[] | undefined = [];
  #starts = "";
  #scanCarry = "";
  #scanLines = 0;
  #scanCode: string | undefined;
  #scanAfter: "version" | "codepage" | undefined;
  #headerEnded = false;
  #decoder: Decoder | undefined;
  #carry = "";
  #code: string | undefined;
  #line = 0;
  #ended = false;
  version: string | undefined;
  codepage: string | undefined;
  encoding = "utf-8";

  readonly #text8: boolean;

  /** With `utf8`, the bytes are UTF-8 whatever the header says, as a string's are. */
  constructor(group: GroupSink, utf8 = false, scan?: GroupScanner) {
    this.#group = group;
    this.#text8 = utf8;
    this.#headerScan = scan?.(
      (code, value) => this.#scanGroup(code, value),
      true,
      HEADER_SCAN_LINE,
    );
    this.#bodyScan = scan?.(group, false, MAX_LINE);
  }

  push(chunk: Uint8Array): void {
    this.#bytes += chunk.length;
    this.#hash.update(chunk);

    if (this.#waiting) {
      this.#waiting.push(chunk);

      if (this.#starts.length < BINARY.length)
        this.#starts += latin1(chunk.subarray(0, BINARY.length - this.#starts.length));

      if (this.#starts.startsWith(BINARY)) {
        throw new ReadError(
          "This is a binary DXF, which tsdraft does not read. Save it as an ASCII DXF",
        );
      }

      if (this.#headerScan) {
        for (let i = 0; i < chunk.length && !this.#headerEnded; i += SCAN_BYTES)
          this.#headerEnded = this.#headerScan.push(latin1(chunk.subarray(i, i + SCAN_BYTES)));
      } else this.#scanHeader(latin1(chunk));

      if (!this.#headerSaid() && this.#bytes < HEADER_WAIT) return;
      this.#start();
    } else if (!this.#ended) this.#decode(chunk);
  }

  /** Ends the input. Returns the SHA-256 and the length of what was read. */
  end(): ReadEnd {
    if (this.#waiting) {
      if (this.#starts.startsWith(BINARY)) {
        throw new ReadError(
          "This is a binary DXF, which tsdraft does not read. Save it as an ASCII DXF",
        );
      }

      if (this.#headerScan) this.#headerScan.end();
      else if (this.#scanCarry !== "") this.#scanLine(this.#scanCarry);
      this.#start();
    }

    this.#text(this.#decoder!.decode());

    if (this.#bodyScan) this.#bodyScan.end();
    else if (this.#carry !== "") this.#text("\n");

    if (this.#code !== undefined && this.#code.trim() !== "") missingValue(this.#code);

    return { sha256: this.#hash.digest(), bytes: this.#bytes };
  }

  /** Scans the header once as it arrives, a line at a time, before its encoding is known. */
  #scanHeader(text: string): void {
    // Text with no line end only grows the line it is in, so the line is split once.
    if (!text.includes("\n")) {
      this.#scanCarry += text;

      if (this.#scanCarry.length > HEADER_SCAN_LINE) tooLong(this.#scanLines + 1);

      return;
    }

    const lines = (this.#scanCarry + text).split("\n");
    this.#scanCarry = lines.pop()!;

    for (const line of lines) {
      if (this.#headerEnded) break;
      this.#scanLine(line);
    }

    if (!this.#headerEnded && this.#scanCarry.length > HEADER_SCAN_LINE)
      tooLong(this.#scanLines + 1);
  }

  /** Reads one header line as ASCII: a group code line, then its value. */
  #scanLine(line: string): void {
    if (this.#headerEnded) return;
    this.#scanLines++;

    if (line.length > HEADER_SCAN_LINE) tooLong(this.#scanLines);

    if (line.endsWith("\r")) line = line.slice(0, -1);

    if (this.#scanCode === undefined) {
      this.#scanCode = line;

      return;
    }

    const code = this.#scanCode;
    this.#scanCode = undefined;

    if (!/^\s*-?\d{1,6}\s*$/.test(code)) return;
    this.#scanGroup(Number(code), line.trim());
  }

  #scanGroup(group: number, value: string): void {
    if (group === 0 && (value === "ENDSEC" || value === "EOF")) {
      this.#headerEnded = true;

      return;
    }

    if (this.#scanAfter !== undefined) {
      if (this.#scanAfter === "version" && group === 1) this.version ??= value;

      if (this.#scanAfter === "codepage" && group === 3) this.codepage ??= value;
      this.#scanAfter = undefined;

      return;
    }

    if (group === 9 && value === "$ACADVER") this.#scanAfter = "version";

    if (group === 9 && value === "$DWGCODEPAGE") this.#scanAfter = "codepage";
  }

  /** True once the header has given its version and code page, or has ended without them. */
  #headerSaid(): boolean {
    return (this.version !== undefined && this.codepage !== undefined) || this.#headerEnded;
  }

  #start(): void {
    this.encoding = this.#text8 ? "utf-8" : encodingOf(this.version, this.codepage);
    this.#decoder = decoderOf(this.encoding);
    const waiting = this.#waiting!;
    this.#waiting = undefined;
    this.#headerScan = undefined;
    this.#scanCarry = "";
    this.#scanLines = 0;
    this.#scanCode = undefined;
    this.#scanAfter = undefined;

    for (const chunk of waiting) this.#decode(chunk);
  }

  #decode(chunk: Uint8Array): void {
    if (!this.#bodyScan) return this.#text(this.#decoder!.decode(chunk, { stream: true }));

    for (let i = 0; i < chunk.length && !this.#ended; i += SCAN_BYTES)
      this.#text(this.#decoder!.decode(chunk.subarray(i, i + SCAN_BYTES), { stream: true }));
  }

  #text(text: string): void {
    if (this.#ended) return;

    if (this.#bodyScan) {
      this.#ended = this.#bodyScan.push(text);

      return;
    }

    // Text with no line end only grows the line it is in, so the line is split once.
    if (!text.includes("\n")) {
      this.#carry += text;

      if (this.#carry.length > MAX_LINE) tooLong(this.#line + 1);

      return;
    }

    const lines = (this.#carry + text).split("\n");
    this.#carry = lines.pop()!;

    for (let line of lines) {
      this.#line++;

      if (line.length > MAX_LINE) tooLong(this.#line);

      if (line.endsWith("\r")) line = line.slice(0, -1);

      if (this.#code === undefined) {
        this.#code = line;
        continue;
      }

      if (!/^\s*-?\d{1,6}\s*$/.test(this.#code)) badCode(this.#line - 1);

      const code = Number(this.#code);
      this.#code = undefined;
      this.#group(code, line);

      // What follows the end, such as the ^Z an old program wrote, is no part of the file.
      if (code === 0 && line.trim() === "EOF") {
        this.#ended = true;

        return;
      }
    }

    if (this.#carry.length > MAX_LINE) tooLong(this.#line + 1);
  }
}

/** `String.fromCharCode` called with each byte of an array as an argument. */
interface FromBytes {
  apply(thisArg: undefined, bytes: Uint8Array): string;
}

const fromBytes: FromBytes = String.fromCharCode;

function latin1(bytes: Uint8Array): string {
  let text = "";

  for (let i = 0; i < bytes.length; i += 8192) {
    text += fromBytes.apply(undefined, bytes.subarray(i, i + 8192));
  }

  return text;
}

/**
 * A value with its carets worked out: a caret and a space is a caret, and a caret before a
 * character from `@` on is the control character 64 below it, so `^J` is a line feed.
 */
export function carets(value: string): string {
  if (!value.includes("^")) return value;

  return value.replace(/\^([\s\S])/g, (whole, c: string) => {
    if (c === " ") return "^";
    const code = c.charCodeAt(0);

    return code >= 0x40 && code < 0x80 ? String.fromCharCode(code - 0x40) : whole;
  });
}

/** The decoder of each code page `\M+NXXXX` names by its digit N, or none where there is none. */
const MULTIBYTE: Record<string, Decoder | null | undefined> = {};
const MULTIBYTE_LABELS = ["", "shift_jis", "big5", "euc-kr", "", "gbk"];

/** The character `\M+NXXXX` stands for, or undefined when it stands for none. */
function multibyte(page: number, hex: string): string | undefined {
  const code = Number.parseInt(hex, 16);
  const [high, low] = [code >> 8, code & 0xff];

  if (code === 0) return undefined;

  if (high === 0 && low < 0x80) return String.fromCharCode(low);
  let decoder = MULTIBYTE[page];

  if (decoder === undefined) {
    try {
      decoder = MULTIBYTE_LABELS[page]
        ? new TextDecoder(MULTIBYTE_LABELS[page], { fatal: true })
        : null;
    } catch {
      decoder = null;
    }

    MULTIBYTE[page] = decoder;
  }

  if (decoder === null) return undefined;

  try {
    const text = decoder.decode(new Uint8Array(high === 0 ? [low] : [high, low]));

    return [...text].length === 1 ? text : undefined;
  } catch {
    return undefined;
  }
}

/**
 * One pass of the leading CAD app's escapes over a value, left to right, reading nothing a pass
 * makes again: `\U+XXXX` becomes its character, but for `\U+0000`, and half of a surrogate pair
 * becomes U+FFFD; with `multibyte`, `\M+NXXXX` becomes the character of code page N it stands
 * for, where the platform has that code page.
 */
function pass(value: string, withMultibyte: boolean): string {
  const pattern = withMultibyte
    ? /\\[Uu]\+([0-9A-Fa-f]{4})|\\[Mm]\+([1-5])([0-9A-Fa-f]{4})/g
    : /\\[Uu]\+([0-9A-Fa-f]{4})/g;

  return value.replace(pattern, (whole, hex?: string, page?: string, bytes?: string) => {
    if (hex !== undefined) {
      const code = Number.parseInt(hex, 16);

      if (code === 0) return whole;

      return code >= 0xd800 && code <= 0xdfff ? "\ufffd" : String.fromCharCode(code);
    }

    return multibyte(Number(page), bytes!) ?? whole;
  });
}

const escaped = (value: string): boolean => /\\[UuMm]\+/.test(value);

/**
 * A name or a path as the leading CAD app holds it from a DXF: its carets worked out, then one pass
 * of `\U+XXXX`, which a file before the R2007 format uses for a character its code page lacks.
 */
export function unescaped(value: string): string {
  const plain = carets(value);

  return escaped(plain) ? pass(plain, false) : plain;
}

/**
 * The value of an `MTEXT`, a dimension's text or a multileader's note as the leading CAD app holds
 * it from a DXF: its carets worked out, then one pass of `\U+XXXX` and `\M+NXXXX` together.
 */
export function textOnce(value: string): string {
  const plain = carets(value);

  return escaped(plain) ? pass(plain, true) : plain;
}

/** What may yet start a `\U+XXXX` or a `\M+NXXXX` once more of a value arrives. */
const ESCAPE_BEGUN = /^\\(?:[Uu](?:\+[0-9A-Fa-f]{0,3})?|[Mm](?:\+(?:[1-5][0-9A-Fa-f]{0,3})?)?)?$/;

/**
 * `textOnce` of a value that arrives in pieces, worked out as each piece arrives. It holds the
 * text made so far and, of what has arrived, at most a caret that may escape the next character
 * and 7 characters from a backslash that may yet start an escape.
 */
export class TextOnce {
  #text = "";
  #held = "";
  #caret = false;
  #empty = true;

  push(piece: string): void {
    if (piece === "") return;
    this.#empty = false;
    const value = this.#caret ? `^${piece}` : piece;
    let at = value.indexOf("^");

    while (at !== -1 && at < value.length - 1) at = value.indexOf("^", at + 2);
    this.#caret = at === value.length - 1;
    let plain = this.#held + carets(this.#caret ? value.slice(0, -1) : value);
    const slash = plain.lastIndexOf("\\");

    if (slash !== -1 && ESCAPE_BEGUN.test(plain.slice(slash))) {
      this.#held = plain.slice(slash);
      plain = plain.slice(0, slash);
    } else this.#held = "";

    this.#text += escaped(plain) ? pass(plain, true) : plain;
  }

  /** Whether no piece of it held a character. */
  get empty(): boolean {
    return this.#empty;
  }

  /** How many characters it has made, which more pieces never take away. */
  get made(): number {
    return this.#text.length;
  }

  /** The text of every piece so far, as `textOnce` gives it. */
  end(): string {
    return this.#text + this.#held + (this.#caret ? "^" : "");
  }
}

/**
 * The value of a `TEXT`, an attribute or an attribute definition as the leading CAD app holds it
 * from a DXF: its carets worked out, then a pass of `\U+XXXX`, then a pass of `\U+XXXX` and
 * `\M+NXXXX` together. What the first pass makes is read by the second,
 * and nothing is read a third time.
 */
export function textTwice(value: string): string {
  const plain = carets(value);

  return escaped(plain) ? pass(pass(plain, false), true) : plain;
}

/** How a binary DXF starts. */
export { BINARY };
