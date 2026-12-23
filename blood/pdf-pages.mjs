import { isString } from "../src/guards.ts";

// A request is a one-based page number followed by the original PDF bytes.
// Keep the input limit in sync with PDF_INPUT before allocating the copy.
export function pageSizesAPI(call) {
  return {
    pdfPageSize(bytes, page) {
      const wanted = isString(page) && /^[1-9][0-9]{0,14}$/.test(page) ? Number(page) : page;

      if (
        !Number.isSafeInteger(wanted) ||
        wanted < 1 ||
        !(bytes instanceof Uint8Array) ||
        bytes.length < 5 ||
        bytes.length > 128 * 2 ** 20
      )
        return undefined;

      try {
        const input = new Uint8Array(8 + bytes.length);
        new DataView(input.buffer).setBigUint64(0, BigInt(wanted), true);
        input.set(bytes, 8);
        const result = call("tsdraft_pdf_pages", input, 16, true);

        if (result?.length !== 16) return undefined;
        const view = new DataView(result.buffer, result.byteOffset, result.byteLength);

        return [view.getFloat64(0, true), view.getFloat64(8, true)];
      } catch (error) {
        if (error instanceof RangeError) return undefined;
        throw error;
      }
    },
  };
}
