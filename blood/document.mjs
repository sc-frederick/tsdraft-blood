import { isString } from "../src/guards.ts";

const encode = new TextEncoder();
const limit = 64 * 1024 * 1024;
const titleLimit = 1024 * 1024;
const level = 5;

export function plotAPI(call) {
  // An opt-in zlib callback suitable for both toPDF and svgToPDF, including
  // browsers with no synchronous host compressor. Keep the public default of
  // uncompressed streams, and never substitute this for a caller's function.
  function deflatePDF(bytes, compression = level) {
    if (!Number.isInteger(compression) || compression < 0 || compression > 9) {
      throw new RangeError("PDF compression level must be an integer from 0 to 9");
    }

    if (!(bytes instanceof Uint8Array) || bytes.length > 256 * 1024 * 1024) {
      throw new RangeError("Expected up to 256 MiB of PDF stream bytes");
    }

    const input = new Uint8Array(bytes.length + 1);
    input[0] = compression;
    input.set(bytes, 1);

    // Account for a zlib header, Adler checksum and stored block overhead.
    return call("tsdraft_deflate", input, bytes.length + Math.ceil(bytes.length / 8192) * 8 + 64);
  }

  function document(pictures, options) {
    if (!Array.isArray(pictures) || pictures.length === 0 || pictures.length > 4096) return;

    if (pictures[Symbol.iterator] !== Array.prototype[Symbol.iterator]) return;

    if (!options || Object.getPrototypeOf(options) !== Object.prototype) return;

    for (const key of ["deflate", "title", "fonts", "missing"]) {
      const own = Object.getOwnPropertyDescriptor(options, key);

      if (own ? !Object.hasOwn(own, "value") : key in options) return;
    }

    const { deflate, title, fonts, missing } = options;

    if (fonts || missing || (deflate && deflate !== deflatePDF)) return;

    if (
      title !== undefined &&
      (!isString(title) || title.length > titleLimit || !title.isWellFormed())
    )
      return;

    // Avoid evaluating an indexed getter twice if the document is declined.
    // A single deferred or malformed sheet returns the entire array to the
    // general writer, which produces the original page-specific diagnostics.
    const pages = [];
    let characters = 0;

    for (let i = 0; i < pictures.length; i++) {
      const svg = Object.getOwnPropertyDescriptor(pictures, i)?.value;

      if (!isString(svg) || !svg.isWellFormed() || (characters += svg.length) > limit) return;
      pages.push(svg);
    }

    const name = title === undefined ? undefined : encode.encode(title);

    if (name && name.length > titleLimit) return;
    const n = name?.length ?? 0;
    const header = 12 + n + 4 * pages.length;
    const memory = new Uint8Array(header + Math.min(limit, characters * 3));
    const view = new DataView(memory.buffer);
    view.setUint32(0, deflate ? level : 0, true);
    view.setUint32(4, pages.length, true);
    view.setUint32(8, name === undefined ? 0xffffffff : n, true);

    if (name) memory.set(name, 12);

    let at = 12 + n;

    for (const page of pages) {
      if (at + 4 > memory.length) return;
      const { read, written } = encode.encodeInto(page, memory.subarray(at + 4));

      if (read !== page.length) return;
      view.setUint32(at, written, true);
      at += 4 + written;
    }

    const capacity = Math.min(256 * 1024 * 1024, 32768 + at * 2 + n * 2 + pages.length * 1024);

    return call("tsdraft_plot", memory.subarray(0, at), capacity, true);
  }

  return { deflatePDF, document };
}
