import { isString } from "../src/guards.ts";
import { defineStandard } from "../src/standard/define.ts";
import { requestBytes } from "./response.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 32 * 1024 * 1024;

// A resolved document is ordinary JSON. Leave the original defineStandard
// contract (including frozen objects and their identity) to its object API.
export function standardAPI(call) {
  function native(document, files) {
    if (
      document.length > limit / 2 ||
      !document.isWellFormed() ||
      files.length === 0 ||
      files.length > limit ||
      !files.isWellFormed()
    )
      return;
    const source = encoder.encode(document);
    const library = encoder.encode(files);

    if (source.length > limit / 2 || library.length > limit) return;
    const input = new Uint8Array(8 + source.length + library.length);
    new DataView(input.buffer).setUint32(4, source.length, true);
    input.set(source, 8);
    input.set(library, 8 + source.length);

    const data = requestBytes(
      call,
      "tsdraft_standard",
      input,
      Math.min(limit, input.length * 2 + 8192),
      limit,
    );

    if (data) return decoder.decode(data);
  }

  return {
    standardJSON(document, { files } = {}) {
      if (!isString(document) || (files !== undefined && !isString(files)))
        throw new TypeError("Expected JSON text for the standard and its files");
      const output = native(document, files ?? "{}");

      if (output) return output;

      return JSON.stringify(
        defineStandard(JSON.parse(document), {
          files: files === undefined ? undefined : JSON.parse(files),
        }),
      );
    },
  };
}
