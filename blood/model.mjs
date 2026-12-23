import { isString } from "../src/guards.ts";
import { fromJSON } from "../src/json.ts";
import { DrawingError, lint } from "../src/lint.ts";
import { drawingLimit } from "./dwg-snapshot.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export function modelAPI(call) {
  return {
    fromJSON(json) {
      // A JS value may contain getters, holes, cycles and shared subtrees.
      // Never serialize it. TextEncoder also replaces lone surrogate code units.
      if (!isString(json) || json.length > drawingLimit || !json.isWellFormed()) {
        return fromJSON(json);
      }

      const input = encoder.encode(json);

      if (input.length > drawingLimit) return fromJSON(json);
      const output = call("tsdraft_model", input, Math.max(4096, input.length), true);

      // Keep the host parser's exact syntax errors. A surrogate escape, excessive
      // nesting or more diagnostics than fit in the buffer also takes this path.
      if (!output) return fromJSON(json);
      const messages = JSON.parse(decoder.decode(output));

      if (messages.length) {
        throw new DrawingError(
          messages.map((message) => ({ rule: "format", severity: "error", message })),
        );
      }

      const drawing = JSON.parse(json);

      const errors = lint(drawing).filter(
        (d) => d.severity === "error" || d.rule === "check-capped",
      );

      if (errors.length) throw new DrawingError(errors);

      return drawing;
    },
  };
}
