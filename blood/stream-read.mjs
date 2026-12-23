// Only the packaged CLI's built-in reader calls this, on its binary stdin.
// The incremental DXF reader handles its own bounded import and fallback.
// Only DWG needs a random-access buffer. A third-party reader gets stdin itself.
import { isBoolean, isFunction, isPlainRecord } from "../src/guards.ts";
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
  // Never pre-scan a DXF stream. A later pull can overwrite the bytes
  // of any previous chunk, including one used to discover the encoding.
  if (!dwg) return read(input, options);

  if (!simple(options) || isProxy?.(input) || input instanceof Uint8Array || input?.isTTY === true)
    return read(input, options);

  const open = input?.[Symbol.asyncIterator];

  if (!isFunction(open)) return read(input, options);

  const iterator = open.call(input);
  const next = iterator.next;
  const limit = 64 * mb;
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
      chunk.buffer.byteLength > limit - retained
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
