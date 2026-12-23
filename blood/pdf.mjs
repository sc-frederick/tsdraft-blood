import { pageVectors } from "./page.mjs";
import { pageContent } from "./operators.mjs";
import { parsePath } from "./path.mjs";
import { parseSVG } from "./svg-parser.mjs";

// One call per document. Object numbers can arrive out of order and a zero-byte
// stream is distinct from an object without a stream.
export function pdfAssembly(encode, call, outside) {
  const records = [];
  let size = 12;

  return {
    outside,
    vectors(body, root, next, faces, layers) {
      return pageVectors(call, body, root, next, faces, layers);
    },
    content(limit) {
      return pageContent(call, limit);
    },
    parseSVG(svg) {
      return parseSVG(svg, call);
    },
    parsePath(value, scale) {
      return parsePath(value, scale, call);
    },
    object(number, body, stream) {
      size += 12 + body.length + (stream?.length ?? 0);

      if (size > 2_000_000_000) throw new RangeError("PDF objects exceed the file size limit");
      records.push({ number, body, stream });
    },
    finish(catalog, info) {
      const input = new Uint8Array(size);
      const view = new DataView(input.buffer);
      let at = 0;

      function word(value) {
        view.setUint32(at, value, true);
        at += 4;
      }

      word(records.length);
      word(catalog);
      word(info);

      for (const { number, body, stream } of records) {
        word(number);
        word(body.length);
        word(stream?.length ?? 0xffffffff);

        // Match ascii() in the TypeScript writer. Streams are already binary.
        for (let i = 0; i < body.length; i++) input[at++] = body.charCodeAt(i);

        if (stream) {
          input.set(stream, at);
          at += stream.length;
        }
      }

      // Each object adds up to ten digits, delimiters and a 20-byte xref row.
      // The header, free entry and trailer fit in 256 bytes.
      return encode(input, Math.min(2_000_000_000, size + 64 * records.length + 256));
    },
  };
}
