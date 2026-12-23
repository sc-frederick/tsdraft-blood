// All operations use the same two-slice ABI. A call owns the returned bytes.
// Nothing in this module depends on Node or modifies the global tsdraft API.
import { DEFAULT_PAGE_SIZE } from "../src/write/dwg/container.ts";
import { writeDwg } from "../src/write/dwg/writer.ts";
import { readDWGDocument } from "../src/read/dwg/reader.ts";
import { toDXFR12 } from "./dxf-r12.mjs";
import { pdfAssembly } from "./pdf.mjs";
import { plotPDF, plotPictures } from "../src/pdf.ts";
import * as tsdraft from "../src/index.ts";

const capacity = DEFAULT_PAGE_SIZE + 4 + Math.ceil((DEFAULT_PAGE_SIZE - 18) / 255);

export const symbols = [
  "tsdraft_compress_page",
  "tsdraft_decompress_page",
  "tsdraft_decompress_stored",
  "tsdraft_dxf_r12",
  "tsdraft_pdf",
];

export function createEngine(call) {
  function compressPage(page) {
    if (!(page instanceof Uint8Array) || page.length < 4 || page.length > DEFAULT_PAGE_SIZE) {
      throw new RangeError("Expected a DWG data page of 4 to 29,696 bytes");
    }

    return call("tsdraft_compress_page", page, capacity);
  }

  function decompressPage(encoded, expectedLength) {
    if (
      !(encoded instanceof Uint8Array) ||
      !encoded.length ||
      !Number.isInteger(expectedLength) ||
      expectedLength < 1 ||
      expectedLength > DEFAULT_PAGE_SIZE
    ) {
      throw new RangeError("Invalid DWG data page or expected length");
    }

    // Bytes after the terminator are ignored. Even single literal runs and
    // the shortest matches cannot use twice as many bytes as they produce.
    const input = encoded.subarray(0, 2 * expectedLength + 1);

    return call("tsdraft_decompress_page", input, expectedLength);
  }

  function storedPage(encoded, size) {
    if (size !== DEFAULT_PAGE_SIZE || encoded.length < 3 || encoded.length > 2 * size + 3) {
      return undefined;
    }

    // The standard reader still handles short final pages, extra padding and
    // detailed diagnostics. Only claim a full page with the exact trailer.
    return call("tsdraft_decompress_stored", encoded, size, true);
  }

  function r12(drawing) {
    return toDXFR12(drawing, (input, size) => call("tsdraft_dxf_r12", input, size));
  }

  function assembly() {
    return pdfAssembly((input, size) => call("tsdraft_pdf", input, size));
  }

  return {
    ...tsdraft,
    compressPage,
    decompressPage,
    toDWG(drawing) {
      return writeDwg(drawing, { compressPage });
    },
    async readDWG(input, options) {
      const { read } = await readDWGDocument(input, options, undefined, storedPage);

      return read;
    },
    toDXFR12: r12,
    toDXF(drawing, options = {}) {
      const version = options.version === undefined ? drawing?.dxf : options.version;

      return version === "R12" ? r12(drawing) : tsdraft.toDXF(drawing, options);
    },
    toPDF(drawing, options = {}) {
      return plotPDF(drawing, options, assembly());
    },
    svgToPDF(pictures, options = {}) {
      return plotPictures(pictures, options, assembly());
    },
  };
}

export function result(symbol, output, written, optional) {
  if (written === 0 && optional) return undefined;

  if (!written || written > output.length) throw new RangeError("Blood refused " + symbol);

  return output.slice(0, written);
}
