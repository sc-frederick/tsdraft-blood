import {
  isBigint,
  isBoolean,
  isFunction,
  isNumber,
  isObjectOrArray,
  isString,
} from "../src/guards.ts";
import { dxfSettings, settingsText } from "./dxf-settings.mjs";
import { dxfObject, readObject } from "./read-objects.mjs";
import { READ_LIMITS, readDXFWithin } from "../src/read/dxf.ts";
import { ReadError } from "../src/read/groups.ts";

// Only a library that gives no answer at all to an import leaves the read here.
const hostRead = (input, options) => readDXFWithin(input, options, READ_LIMITS);

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const stateBytes = 36;
const binaryHead = 18;
const headerWait = 16 * 1024 * 1024;
const shortLine = 1024 * 1024;
const longLine = 4 * shortLine;

// The largest file Blood reads, DX_INPUT_LIMIT.
const largest = 1024 * shortLine;

// The states Blood gives of a stream, which `phase` holds.
const HEADER = 0;
const PAST_END = 2;
const END = 256;

// Holds a DXF as it arrives, and has Blood check each piece before the next is
// asked for. Blood keeps no state of its own between the calls.
class DXFStream {
  #call;
  #file = new Uint8Array(65536);
  #size = 0;
  #state = new Uint32Array(stateBytes / 4);
  #checked = 0;
  // The pieces whose encoding is not known yet, by where they were copied to.
  #waiting = [];
  // Where the line now open starts, and its length when it was last checked.
  #line = 0;
  #seen = 0;
  #first;
  #header = 0;
  #copied;

  constructor(call, copied) {
    this.#call = call;
    this.#copied = copied;
    this.#state[0] = 2;
  }

  push(chunk) {
    const at = this.#size;
    this.#size += chunk.length;

    // Past the end of the DXF only the digest needs the bytes, and Blood is not asked.
    if (this.#size > largest) throw new ReadError(`The DXF is larger than ${largest} bytes`);

    if (this.#size > this.#file.length) {
      const file = new Uint8Array(Math.max(this.#size, 2 * this.#file.length));
      file.set(this.#file.subarray(0, at));
      this.#file = file;
    }

    this.#file.set(chunk, at);
    const [, phase] = this.#state;

    if (phase === PAST_END || chunk.length === 0) return;

    if (phase === HEADER) {
      if (!this.#copied) this.#waiting.push({ chunk, at });

      if (this.#checked < binaryHead || this.#size >= headerWait) return this.#check(false);
    }

    const feed = chunk.lastIndexOf(10);

    if (feed >= 0) {
      this.#line = at + feed + 1;
      this.#seen = 0;

      return this.#check(false);
    }

    // A piece with no line end only grows the line it is in. Blood looks at one that may be too
    // long, and again once it has grown by an eighth, as a character may take several bytes.
    const open = this.#size - this.#line;

    if (open <= Math.max(phase === HEADER ? longLine : shortLine, (this.#seen * 9) / 8)) return;
    this.#seen = open;
    this.#check(false);
  }

  end() {
    this.#check(true);

    return { file: this.#file.subarray(0, this.#size), first: this.#first, header: this.#header };
  }

  // Shows Blood what it has not passed, about a megabyte at a time.
  #check(end) {
    this.#checked = this.#size;
    let room = shortLine;

    for (;;) {
      const [, phase, , , , , from] = this.#state;

      if (phase === PAST_END) return;
      const to = Math.min(this.#size, from + room);
      const last = to === this.#size;
      const request = new Uint8Array(stateBytes + to - from);
      this.#state[1] = phase + (end && last ? END : 0);
      this.#state[7] = last ? this.#size : 0;
      request.set(new Uint8Array(this.#state.buffer));
      request.set(this.#file.subarray(from, to), stateBytes);
      const reply = answer(this.#call, request);
      this.#state = new Uint32Array(reply.buffer, reply.byteOffset, stateBytes / 4);

      if (phase === HEADER && this.#state[1] !== HEADER) this.#decided(end);
      else if (last) return;
      else room = this.#state[6] === from ? 2 * room : shortLine;
    }
  }

  // The text is decoded from here on, and from the pieces as they are now: a
  // producer may have written over one since. The digest is of what it gave.
  // A read of a part takes a copy of each piece as it comes instead.
  #decided(end) {
    const length = this.#size;
    let first;

    // The last piece has only just come.
    if (!end) this.#waiting.pop();

    for (const { chunk, at } of this.#waiting) {
      const held = this.#file.subarray(at, at + chunk.length);

      if (chunk.length === held.length && chunk.every((byte, i) => byte === held[i])) continue;
      first ??= this.#file.slice(0, length);
      held.set(chunk);
    }

    this.#first = first;

    // The header ends where Blood stopped looking, unless the file did first.
    if (!end) this.#header = this.#state[8];
    this.#waiting = [];
  }
}

// What a caller gave in place of bytes, for the message that refuses it.
const kindOf = [
  [(value) => value === undefined, "undefined"],
  [(value) => value === null, "null"],
  [isString, "string"],
  [isNumber, "number"],
  [isBoolean, "boolean"],
  [isBigint, "bigint"],
  [isFunction, "function"],
  [Array.isArray, "Array"],
  [(value) => value instanceof ArrayBuffer, "ArrayBuffer"],
  [(value) => value instanceof DataView, "DataView"],
  [(value) => value instanceof Promise, "Promise"],
  [ArrayBuffer.isView, "another typed array"],
  [isObjectOrArray, "object"],
  [() => true, "symbol"],
];

const given = (value) => kindOf.find(([is]) => is(value))[1];

function pieceOf(chunk) {
  if (!(chunk instanceof Uint8Array))
    throw new ReadError(
      `readDXF expects a Uint8Array from the async iterable. It yielded ${given(chunk)}`,
    );

  return chunk;
}

function answer(call, request) {
  const reply = call("tsdraft_dxf_read", request, 1024);

  if (reply[0] === 33) throw new ReadError(decoder.decode(reply.subarray(1)));

  return reply;
}

function checkBlocks(call, blocks) {
  answer(call, encoder.encode(`\x03\0\0\0${settingsText({ blocks })}`));
}

async function reading(input, options, call) {
  if (isString(input) || input instanceof Uint8Array)
    return readObject(call, input, options) ?? (await hostRead(input, options));

  // A caller can see its options and its iterator read, so they are read as
  // often and in the order the reference does: once to choose how to read.
  const part = options.geometry === true && options.only !== undefined;

  if (input == null || !isFunction(input[Symbol.asyncIterator]))
    throw new ReadError(
      `readDXF expects a string, a Uint8Array or an async iterable of Uint8Array chunks. It received ${given(input)}`,
    );

  const settings = dxfSettings(options);

  // Blocks that are no handles stop a read before it asks for a piece.
  if (settings.blocks !== undefined) checkBlocks(call, settings.blocks);
  const stream = new DXFStream(call, part);

  for await (const chunk of input) stream.push(pieceOf(chunk));
  const { file, first, header } = stream.end();

  return (
    dxfObject(call, file, settings, { stream: true, first, header }) ??
    (await hostRead(file, options))
  );
}

export async function readDXF(input, options = {}, call) {
  return await reading(input, options, call);
}
