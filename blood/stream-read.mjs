// Only the packaged CLI's built-in reader calls this, on its binary stdin.
// Public DXF streams keep their incremental reader, including for producers
// that reuse a buffer. A third-party reader receives stdin itself.
import { isBoolean, isFunction, isPlainRecord } from "../src/guards.ts";
import { GroupReader } from "../src/read/groups.ts";
import { CENSUS_LIMIT } from "../src/read/model.ts";
import { isProxy } from "./dwg-snapshot.mjs";

// Match readObject's byte ceilings. Bound the number of views as well,
// including when the input yields empty or very small pieces.
const mb = 1024 * 1024;
const maxPieces = 4096;
const viewFields = ["length", "byteLength", "byteOffset", "buffer", "subarray"];
const flags = new Set(["geometry", "fieldText", "olePictures", "oleObjects"]);

function simple(options) {
  if (options === undefined) return true;

  if (isProxy?.(options) || !isPlainRecord(options)) return false;

  return Object.keys(options).every((key) => flags.has(key) && isBoolean(options[key]));
}

function plainBytes(chunk) {
  if (!ArrayBuffer.isView(chunk) || !(chunk instanceof Uint8Array)) return false;

  const proto = Object.getPrototypeOf(chunk);

  if (proto !== Uint8Array.prototype && proto !== globalThis.Buffer?.prototype) return false;

  return (
    !viewFields.some((field) => Object.hasOwn(chunk, field)) &&
    chunk.buffer instanceof ArrayBuffer &&
    !chunk.buffer.resizable
  );
}

// A DXF may fail while the pipe is still open. Run the reader's lexical
// checks at the same time it would, without constructing a second drawing.
// The other early failures are census limits on lists of records. Switch
// back well before any such list could fill, even one record per entry.
function dxfGuard() {
  let records = 0;

  const groups = new GroupReader((code) => {
    if (code === 0 && ++records >= CENSUS_LIMIT / 2) throw new RangeError();
  });

  return (chunk) => {
    try {
      // Header detection runs at chunk boundaries. Preserve those and
      // leave unusually large pieces to the reader's batched scanner.
      if (chunk.length > 256 * 1024) return false;
      groups.push(chunk);

      return true;
    } catch {
      // Give the real reader the offending piece before asking for more.
      return false;
    }
  };
}

// Hand over the one open iterator, including its cleanup. A generator
// yielding the prefix first would miss return() if that prefix is rejected.
function resume(parts, iterator, next) {
  let index = 0;

  return {
    [Symbol.asyncIterator]() {
      return this;
    },
    next() {
      if (index < parts.length) {
        const value = parts[index];
        parts[index++] = undefined;

        return { value, done: false };
      }

      return next.call(iterator);
    },
    return() {
      return iterator.return?.() ?? { done: true };
    },
  };
}

export async function streamRead(read, input, options, dwg = false) {
  // Partial reads validate block selections before pulling the first
  // DXF chunk, and keep their own first pass. Leave their ordering intact.
  if (!simple(options) || isProxy?.(input) || input instanceof Uint8Array || input?.isTTY === true)
    return read(input, options);

  const open = input?.[Symbol.asyncIterator];

  if (!isFunction(open)) return read(input, options);

  const iterator = open.call(input);
  const next = iterator.next;
  const limit = (dwg ? 64 : 16) * mb;
  const check = dwg ? undefined : dxfGuard();
  const parts = [];
  let size = 0;
  let retained = 0;

  for (;;) {
    const item = await next.call(iterator);

    if (item.done) break;
    const chunk = item.value;
    parts.push(chunk);

    if (
      parts.length > maxPieces ||
      !plainBytes(chunk) ||
      // Even a short subarray can keep its whole allocation alive.
      chunk.length > limit - size ||
      chunk.buffer.byteLength > limit - retained ||
      (check && !check(chunk))
    )
      return read(resume(parts, iterator, next), options);

    size += chunk.length;
    retained += chunk.buffer.byteLength;
  }

  const bytes = new Uint8Array(size);
  let at = 0;

  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }

  return read(bytes, options);
}
