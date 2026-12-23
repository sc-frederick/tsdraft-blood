import { toJSON } from "../src/json.ts";
import { drawingBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 16 * 1024 * 1024;

export function canonicalAPI(call) {
  return {
    toJSON(drawing) {
      const bytes = drawingBytes(drawing, { omitUndefined: true, dictionaries: true, limit });

      if (bytes) {
        const reply = requestBytes(
          call,
          "tsdraft_canonical",
          bytes,
          Math.max(4, bytes.length),
          limit,
        );

        if (reply) return decoder.decode(reply);
      }

      return toJSON(drawing);
    },
  };
}
