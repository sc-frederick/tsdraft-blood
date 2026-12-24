import { requestBytes } from "./response.mjs";
import { isObjectOrArray, isString } from "../src/guards.ts";
import { svgToPDF } from "../src/pdf.ts";
import { isProxy } from "./dwg-snapshot.mjs";

const encode = new TextEncoder();
const decode = new TextDecoder("utf-8", { ignoreBOM: true });
const level = 5;
const maximum = 2_000_000_000;

// The most Blood takes and gives in one call. Its copies then fit in Wasm's memory.
const most = 256 * 1024 * 1024;
const absent = 0xffffffff;

// See document.blood for these, and plot.blood for the two numbers that end a reply.
const withFonts = 256;
const withEvents = 512;
const withLone = 1024;
const pagesOnly = 2048;
const done = 0xffffffff;
const refused = 0xfffffffe;
const large = 0xfffffffd;

// UTF-8 has no room for half of a surrogate pair. Each travels as a character
// of its own from the end of Unicode's private use. Only a call that holds both
// such a half and one of those 2,048 characters gives another PDF than TypeScript.
const lone = (text) =>
  text.replace(/\p{Surrogate}/gu, (c) => String.fromCodePoint(c.charCodeAt(0) + 0x102000));

const unlone = (text) =>
  text.replace(/[\u{10f800}-\u{10ffff}]/gu, (c) =>
    String.fromCharCode(c.codePointAt(0) - 0x102000),
  );

// Whether a font map runs code of the caller for a file.
const loads = (fonts) =>
  fonts !== undefined &&
  (isProxy?.(fonts) ||
    Object.values(Object.getOwnPropertyDescriptors(fonts)).some(({ get }) => get));

// The host's part in a file: its compressor and its listener. They run once
// Blood has drawn every sheet, in the order TypeScript calls them.
class Host {
  constructor({ deflate, missing, title, fonts }) {
    this.deflate = deflate;
    this.missing = missing;
    this.title = isString(title) ? title : undefined;
    this.fonts = isObjectOrArray(fonts) ? fonts : undefined;
  }

  // The objects of a file, as Plotter.event writes them.
  replay(bytes, text, write) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const objects = [];
    let at = 0;

    const word = () => view.getUint32((at += 4) - 4, true);
    const take = (length) => bytes.subarray(at, (at += length));

    for (;;) {
      const number = word();

      if (number === done) return write(objects, word());

      if (number === refused) throw new RangeError(text(bytes.subarray(at)));
      const [head, tail, size, compress] = [word(), word(), word(), word()];

      if (!number) {
        // A page's missing characters, with its place where an object has its flag.
        const [layout, characters] = [text(take(head)), text(take(tail))];
        this.missing?.(layout, characters, compress);
        continue;
      }

      let body = [take(head), take(tail)];
      let stream = size === absent ? undefined : take(size);

      if (compress) {
        // A copy, since the callback may keep it.
        stream = this.deflate(stream.slice());
        body = [body[0], encode.encode(`${stream.length} /Filter /FlateDecode`), body[1]];
      }

      objects.push({ number, body, stream });
    }
  }
}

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

  // One call for the file's cross-references, once every stream has its length.
  function finish(objects, info) {
    let size = 12;

    for (const { body, stream } of objects) {
      size += 12 + (stream?.length ?? 0);

      for (const part of body) size += part.length;
    }

    const input = new Uint8Array(size);
    const view = new DataView(input.buffer);
    let at = 0;

    function word(value) {
      view.setUint32(at, value, true);
      at += 4;
    }

    function put(bytes) {
      input.set(bytes, at);
      at += bytes.length;
    }

    word(objects.length);
    word(1);
    word(info);

    for (const { number, body, stream } of objects) {
      word(number);
      word(body.reduce((sum, part) => sum + part.length, 0));
      word(stream?.length ?? absent);
      body.forEach(put);

      if (stream) put(stream);
    }

    // Each object adds up to ten digits, delimiters and a 20-byte xref row.
    // The header, free entry and trailer fit in 256 bytes.
    const capacity = Math.min(maximum, size + 64 * objects.length + 256);

    return call("tsdraft_pdf", input, capacity);
  }

  /**
   * svgToPDF, with the bytes and the errors of src/pdf.ts for every input. `next` throws in place
   * of a picture that can't be drawn after these.
   */
  function document(pictures, options, next) {
    if (pictures.length === 0) throw new RangeError("A PDF needs at least one picture");
    const host = new Host(options);

    // TypeScript plots what is too large for Blood. It also reads a map that loads
    // its files as they are asked for, since it asks only for the ones it sets.
    function standard(given) {
      function* each() {
        yield* given;
        next?.();
      }

      return svgToPDF({ length: given.length, [Symbol.iterator]: each }, host);
    }

    if (loads(host.fonts)) return standard(pictures);
    const compress = host.deflate && host.deflate !== deflatePDF;
    const events = compress || host.missing !== undefined;
    let pages = [];

    for (const svg of pictures) {
      // What is no string is read as one, but for this first look at it.
      if (host.fonts) svg.includes("<text");
      pages.push(`${svg}`);
    }

    const given = pages;
    let title = host.title;
    const broken = ![title ?? "", ...pages].every((text) => text.isWellFormed());

    if (broken) {
      pages = pages.map(lone);
      title = title && lone(title);
    }

    // A file that is no bytes, or for a font no file can be named for, is not embedded.
    const fonts = Object.getOwnPropertyNames(host.fonts ?? {}).flatMap((name) => {
      const file = name.isWellFormed() ? host.fonts[name] : undefined;

      return file instanceof Uint8Array ? [[encode.encode(name), file]] : [];
    });

    const length = fonts.reduce((sum, [, file]) => sum + file.length, 0);

    if (pages.reduce((sum, page) => sum + page.length, length) > most) return standard(given);
    const name = title === undefined ? undefined : encode.encode(title);
    let size = 16 + (name?.length ?? 0);

    for (const [key, file] of fonts) size += 8 + key.length + file.length;

    for (const page of pages) size += 4 + 3 * page.length;
    const input = new Uint8Array(size);
    const view = new DataView(input.buffer);
    let at = 0;

    function word(value) {
      view.setUint32(at, value, true);
      at += 4;
    }

    function put(bytes) {
      input.set(bytes, at);
      at += bytes.length;
    }

    word(
      (host.deflate ? level : 0) |
        (fonts.length ? withFonts : 0) |
        (events ? withEvents : 0) |
        (broken ? withLone : 0) |
        (next ? pagesOnly : 0),
    );
    word(pages.length);
    word(name === undefined ? absent : name.length);

    if (name) put(name);

    if (fonts.length) word(fonts.length);

    for (const [key, file] of fonts) {
      word(key.length);
      word(file.length);
      put(key);
      put(file);
    }

    for (const page of pages) {
      const { written } = encode.encodeInto(page, input.subarray(at + 4));
      word(written);
      at += written;
    }

    const bytes = requestBytes(
      call,
      "tsdraft_plot",
      input.subarray(0, at),
      Math.min(most, 32768 + at * 2 + pages.length * 1024),
      // A refusal may follow that many bytes of events.
      2 * most,
    );

    if (!bytes) throw new Error("Blood gave no PDF and no reason");

    if (
      bytes.length === 8 &&
      new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true) === large
    )
      return standard(given);
    const text = (part) => (broken ? unlone(decode.decode(part)) : decode.decode(part));

    if (!events && bytes[0] === 0x25) return bytes;

    return host.replay(bytes, text, next ?? finish);
  }

  /** The file of a reply that lists its objects, once the caller's functions have run. */
  const replay = (bytes, options) =>
    new Host(options).replay(bytes, (part) => decode.decode(part), finish);

  return { deflatePDF, document, replay };
}
