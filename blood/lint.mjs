import { isString } from "../src/guards.ts";
import { DrawingError, lint } from "../src/lint.ts";
import { modelAPI } from "./model.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 4 * 1024 * 1024;

// Only accept original JSON text. In particular, never enumerate an arbitrary
// drawing (or its options), invoke toJSON, or cache a result by object identity.
export function lintAPI(call) {
  const model = modelAPI(call);

  function native(json) {
    if (!isString(json) || json.length > limit || !json.isWellFormed()) return;
    const input = encoder.encode(json);

    if (input.length > limit) return;

    const output = call(
      "tsdraft_lint",
      input,
      Math.min(limit, Math.max(4096, input.length * 2)),
      true,
    );

    if (output) return JSON.parse(decoder.decode(output));
  }

  return {
    lintJSON(json, options) {
      if (!isString(json)) return lint(json, options);

      if (options === undefined) {
        const diagnostics = native(json);

        if (diagnostics) return diagnostics;
      }

      return lint(JSON.parse(json), options);
    },

    fromJSON(json) {
      const diagnostics = native(json);

      if (!diagnostics) return model.fromJSON(json);
      const errors = diagnostics.filter((d) => d.severity === "error" || d.rule === "check-capped");

      if (errors.length) throw new DrawingError(errors);

      return JSON.parse(json);
    },
  };
}
