import { statementCall } from "../src/edit/model.ts";
import { isString } from "../src/guards.ts";
import { drawingBytes, plainBytes } from "./dwg-snapshot.mjs";
import { outputBytes } from "./export-model.mjs";
import { readSource } from "./imported.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();
const max = 64 * 1024 * 1024;
const plans = 16 * 1024 * 1024;
const notes = encoder.encode('{"format":"callouts"}');
const rules = encoder.encode('{"format":"lint-edit"}');

function text(value, limit = max) {
  if (!isString(value)) throw new TypeError("Expected JSON text");

  if (value.length && value.length <= limit && value.isWellFormed()) return value;
}

export function readOperations(call, reference) {
  function action(format, read, request, options) {
    if (!read || !request || (format === "callouts" && !options)) return;

    const data = outputBytes(
      call,
      read,
      options,
      { format },
      request,
      format === "callouts" ? notes : rules,
    );

    if (data) return JSON.parse(decoder.decode(data));
  }

  return {
    placeCalloutsJSON(read, callouts, options) {
      return (
        action("callouts", text(read), text(callouts), text(options)) ??
        reference.placeCallouts(JSON.parse(read), JSON.parse(callouts), JSON.parse(options))
      );
    },
    placeCallouts(read, callouts, options) {
      const config = plainBytes(options, max);

      if (config && (!options?.drawing || drawingBytes(options.drawing))) {
        const result = action(
          "callouts",
          readSource(read, reference),
          plainBytes(callouts, max),
          config,
        );

        if (result) return result;
      }

      return reference.placeCallouts(read, callouts, options);
    },
    lintEditJSON(edit, read) {
      return (
        action("lint-edit", text(read), text(edit, plans)) ??
        reference.lintEdit(JSON.parse(edit), JSON.parse(read))
      );
    },
    lintEdit(edit, read, options) {
      if (
        options === undefined ||
        (plainBytes(options) && options && Object.keys(options).length === 0)
      ) {
        const result = action("lint-edit", readSource(read, reference), plainBytes(edit, plans));

        if (result) {
          for (const item of result) {
            if (item.statement === undefined) continue;
            const site = statementCall(edit, item.statement);

            if (site) item.call = site;
          }

          return result;
        }
      }

      return reference.lintEdit(edit, read, options);
    },
  };
}
