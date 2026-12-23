import { plainBytes, isProxy } from "./dwg-snapshot.mjs";
import { outputBytes } from "./export-model.mjs";
import { isString, isPlainRecord } from "../src/guards.ts";
import { DrawingError, lint } from "../src/lint.ts";
import { modelAPI } from "./model.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 4 * 1024 * 1024;

// The input drawing is original JSON text. Where a resolved standard is
// supplied as plain data, Blood validates its content hash before use.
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

  function standard(json, options) {
    if (
      json.length > limit ||
      !json.isWellFormed() ||
      isProxy?.(options) ||
      !isPlainRecord(options)
    )
      return;

    if (
      Object.keys(options).some((key) => key !== "standard" && key !== "discipline") ||
      !Object.hasOwn(options, "standard")
    )
      return;
    const { discipline } = options;

    if (
      discipline !== undefined &&
      (!isString(discipline) || discipline.length > 65536 || !discipline.isWellFormed())
    )
      return;
    const fields = plainBytes(options.standard);

    if (!fields) return;
    const settings = { format: "lint-standard", discipline };
    const flags = encoder.encode(JSON.stringify(settings));
    const data = outputBytes(call, json, undefined, settings, fields, flags);

    if (data) return JSON.parse(decoder.decode(data));
  }

  return {
    lintJSON(json, options) {
      if (!isString(json)) return lint(json, options);

      const diagnostics = options === undefined ? native(json) : standard(json, options);

      return diagnostics ?? lint(JSON.parse(json), options);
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
