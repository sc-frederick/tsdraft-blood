import { parseShx, SHX_FILE_LENGTH } from "../src/shapes.ts";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });

export function shxReader(call) {
  return function read(file) {
    if (
      ArrayBuffer.isView(file) &&
      file instanceof Uint8Array &&
      file.byteLength > 0 &&
      file.byteLength <= SHX_FILE_LENGTH
    ) {
      const data = requestBytes(
        call,
        "tsdraft_shx",
        file,
        Math.min(8 * 1024 * 1024, 4096 + file.byteLength * 16),
      );

      if (data) return JSON.parse(decoder.decode(data));
    }

    // Keep the shape-specific RangeError diagnostics for refused data.
    return parseShx(file);
  };
}
