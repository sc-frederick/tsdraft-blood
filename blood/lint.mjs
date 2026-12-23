import { callOf } from "../src/callsite.ts";
import { drawingBytes, plainBytes, isProxy } from "./dwg-snapshot.mjs";
import { outputBytes } from "./export-model.mjs";
import { isString, isPlainRecord } from "../src/guards.ts";
import { DrawingError, lint } from "../src/lint.ts";
import { lintDWG } from "../src/write/dwg/to-dwg.ts";
import { modelAPI } from "./model.mjs";
import { originalFaces } from "./paragraph-faces.mjs";
import { requestBytes } from "./response.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 4 * 1024 * 1024;

// Calls live on the original arrays, not in the interchange format. Build
// the lookup only for names the report needs, once per drawing.
export function located(drawing, diagnostics) {
  if (!diagnostics.length) return diagnostics;
  let layouts, blocks;
  const attributes = new Map();

  for (const item of diagnostics) {
    let space = drawing;

    if (item.block !== undefined) {
      blocks ??= new Map((drawing.blocks ?? []).map((b) => [b.name, b]));
      space = blocks.get(item.block);
    } else if (item.layout !== undefined) {
      layouts ??= new Map((drawing.layouts ?? []).map((s) => [s.name, s]));
      space = layouts.get(item.layout);
    }

    if (!space) continue;

    let call;

    if (item.entity !== undefined) call = callOf(space.entities, item.entity);
    else if (item.viewport !== undefined) call = callOf(space.viewports, item.viewport);
    else if (item.attribute !== undefined && space.attributes) {
      if (!attributes.has(space))
        attributes.set(space, new Map(space.attributes.map((a, i) => [a.tag, i])));
      const index = attributes.get(space).get(item.attribute);

      if (index !== undefined) call = callOf(space.attributes, index);
    }

    if (call) item.call = call;
  }

  return diagnostics;
}

function source(json) {
  if (!isString(json) || json.length > limit || !json.isWellFormed()) return;
  const bytes = encoder.encode(json);

  if (bytes.length <= limit) return bytes;
}

export function lintAPI(call) {
  const model = modelAPI(call);

  function native(input, options) {
    if (!input || !originalFaces()) return;

    if (options !== undefined) {
      if (isProxy?.(options) || !isPlainRecord(options) || !plainBytes(options)) return;
      const { discipline, version, standard } = options;

      if (Object.keys(options).some((key) => !["standard", "discipline", "version"].includes(key)))
        return;

      if (version !== undefined && version !== "R12" && version !== "R2018") return;

      if (
        discipline !== undefined &&
        (!isString(discipline) || discipline.length > 65536 || standard === undefined)
      )
        return;

      if (standard !== undefined || version !== undefined) {
        const fields = standard === undefined ? undefined : plainBytes(standard);

        if (standard !== undefined && !fields) return;
        const settings = { format: fields ? "lint-standard" : "lint-version", discipline, version };
        const flags = encoder.encode(JSON.stringify(settings));
        const data = outputBytes(call, input, undefined, settings, fields, flags);

        if (data) return JSON.parse(decoder.decode(data));

        return;
      }
    }

    const output = call(
      "tsdraft_lint",
      input,
      Math.min(limit, Math.max(4096, input.length * 2)),
      true,
    );

    if (output) return JSON.parse(decoder.decode(output));
  }

  function dwg(input) {
    if (!input || !originalFaces()) return;

    const result = requestBytes(
      call,
      "tsdraft_lint_dwg",
      input,
      Math.min(limit, Math.max(4096, input.length)),
      32 * 1024 * 1024,
    );

    if (result) return JSON.parse(decoder.decode(result));
  }

  return {
    lintJSON(json, options) {
      if (!isString(json)) return lint(json, options);

      return native(source(json), options) ?? lint(JSON.parse(json), options);
    },

    lint(drawing, options) {
      const result = native(drawingBytes(drawing), options);

      return result ? located(drawing, result) : lint(drawing, options);
    },

    lintDWGJSON(json) {
      if (!isString(json)) throw new TypeError("Expected drawing JSON");

      return dwg(source(json))?.issues ?? lintDWG(JSON.parse(json));
    },

    lintDWG(drawing) {
      const result = dwg(drawingBytes(drawing));

      if (!result) return lintDWG(drawing);

      return result.calls ? located(drawing, result.issues) : result.issues;
    },

    fromJSON(json) {
      const text = isString(json);
      const diagnostics = native(text ? source(json) : drawingBytes(json));

      if (!diagnostics) return model.fromJSON(json);
      const errors = diagnostics.filter((d) => d.severity === "error" || d.rule === "check-capped");

      if (errors.length) throw new DrawingError(text ? errors : located(json, errors));

      return text ? JSON.parse(json) : json;
    },
  };
}
