import { callOf } from "../src/callsite.ts";
import { lintContext } from "./lint-context.mjs";
import { drawingBytes, drawingLimit, isProxy, plainBytes } from "./dwg-snapshot.mjs";
import { outputBytes } from "./export-model.mjs";
import { isRecord, isString } from "../src/guards.ts";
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
export function located(drawing, diagnostics, unique = false) {
  if (!diagnostics.length) return diagnostics;
  let layouts, blocks;
  const attributes = new Map();
  const ambiguous = Symbol();

  // Different definitions may have the same label but different recorded
  // calls. A live reader must defer if the report cannot identify the list.
  function indexed(list, field) {
    const map = new Map();

    for (const [i, item] of list.entries()) {
      const name = item?.[field];
      map.set(name, unique && map.has(name) ? ambiguous : field === "tag" ? i : item);
    }

    return map;
  }

  for (const item of diagnostics) {
    if (item.entity === undefined && item.viewport === undefined && item.attribute === undefined)
      continue;
    let space = drawing;

    if (item.block !== undefined) {
      blocks ??= indexed(drawing.blocks ?? [], "name");
      space = blocks.get(item.block);
    } else if (item.layout !== undefined) {
      layouts ??= indexed(drawing.layouts ?? [], "name");
      space = layouts.get(item.layout);
    }

    if (space === ambiguous) return;

    if (!space) continue;

    let call;

    if (item.entity !== undefined) call = callOf(space.entities, item.entity);
    else if (item.viewport !== undefined) call = callOf(space.viewports, item.viewport);
    else if (item.attribute !== undefined && space.attributes) {
      if (!attributes.has(space)) attributes.set(space, indexed(space.attributes, "tag"));
      const index = attributes.get(space).get(item.attribute);

      if (index === ambiguous) return;

      if (index !== undefined) call = callOf(space.attributes, index);
    }

    if (call) item.call = call;
  }

  return diagnostics;
}

function source(json) {
  if (!isString(json) || json.length > drawingLimit || !json.isWellFormed()) return;
  const bytes = encoder.encode(json);

  if (bytes.length <= drawingLimit) return bytes;
}

// Only named fields which both shape readers and rules treat as missing
// when undefined are safe to omit. A misspelling (even one used on a
// different kind of entity), a dictionary entry and an array slot are not.
const drawingFields = new Set([
  "linetypes",
  "linetypeScale",
  "textStyles",
  "blocks",
  "xrefs",
  "layouts",
  "dimensionStyles",
  "leaderStyles",
  "tableStyles",
  "imageFrame",
  "underlayFrame",
  "wipeoutFrame",
  "patterns",
  "pointStyle",
]);

const shared = ["id", "view", "color", "transparency", "linetype", "lineweight", "linetypeScale"];
const textFields = [...shared, "style", "align", "valign"];

const fieldsByKind = new Map([
  ["line", shared],
  ["circle", shared],
  ["arc", shared],
  ["point", [...shared, "rotation"]],
  ["ellipse", [...shared, "startParameter", "endParameter"]],
  ["polyline", [...shared, "bulges", "width", "widths", "linetypeGeneration"]],
  ["text", textFields],
  ["paragraph", [...textFields, "width", "lineSpacing", "lineSpacingStyle", "columns", "mask"]],
  [
    "image",
    [
      ...shared,
      "path",
      "pixels",
      "at",
      "width",
      "height",
      "rotation",
      "clip",
      "invertClip",
      "transparent",
    ],
  ],
  [
    "underlay",
    [
      ...shared,
      "path",
      "pageSize",
      "at",
      "page",
      "scale",
      "rotation",
      "clip",
      "invertClip",
      "fade",
      "contrast",
      "monochrome",
      "on",
    ],
  ],
  ["insert", ["id", "view", "color", "transparency", "scale", "rotation", "attributes"]],
]);

function liveBytes(drawing) {
  // Revisit keys only when the host can exclude proxies, and only after
  // the bounded snapshot has verified all descriptors, including omissions.
  if (!isProxy) return drawingBytes(drawing);
  const stats = {};
  const input = drawingBytes(drawing, { dictionaries: true, omitUndefined: true, stats });

  if (!input || !stats.omitted) return input;

  if (!isRecord(drawing)) return;
  let left = stats.omitted;

  for (const key of drawingFields) {
    if (Object.hasOwn(drawing, key) && drawing[key] === undefined) left--;
  }

  function count(space) {
    if (!isRecord(space) || !Array.isArray(space.entities)) return;

    for (const entity of space.entities) {
      if (!left) return;

      if (!isRecord(entity)) continue;
      const fields = fieldsByKind.get(entity.kind);

      if (!fields) continue;

      for (const field of fields) {
        if (Object.hasOwn(entity, field) && entity[field] === undefined) left--;
      }
    }
  }

  count(drawing);

  for (const spaces of [drawing.blocks, drawing.layouts]) {
    if (left && Array.isArray(spaces)) for (const space of spaces) count(space);
  }

  if (!left) return input;
}

export function lintAPI(call) {
  const model = modelAPI(call);

  function native(input, options, drawing, strict = false) {
    if (!input || !originalFaces()) return;

    if (options !== undefined) {
      const matched = lintContext(options, drawing);

      if (!matched) return;
      const { discipline, version, standard, context } = matched;

      if (standard !== undefined || version !== undefined || context) {
        const fields = standard === undefined ? undefined : plainBytes(standard);

        if (standard !== undefined && !fields) return;
        const settings = { format: fields ? "lint-standard" : "lint-version", discipline, version };
        const flags = encoder.encode(JSON.stringify(settings));
        const data = outputBytes(call, input, context, settings, fields, flags);

        if (data) return JSON.parse(decoder.decode(data));

        return;
      }
    }

    const output = requestBytes(
      call,
      strict ? "tsdraft_lint" : "tsdraft_lint_input",
      input,
      Math.min(limit, Math.max(4096, input.length * 2)),
      32 * 1024 * 1024,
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
      const result = native(liveBytes(drawing), options, drawing);

      if (result) return located(drawing, result, true) ?? lint(drawing, options);

      return lint(drawing, options);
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

      const input = text ? source(json) : liveBytes(json);
      const diagnostics = native(input, undefined, undefined, true);

      if (!diagnostics) {
        // The strict rules run only after structural validation. Its format
        // diagnostics have no call site, even for an object from a builder.
        // A successful shape check alone cannot stand in for lint.
        if (!text && input && originalFaces()) {
          const data = call("tsdraft_model", input, Math.max(4096, input.length), true);

          if (data) {
            const messages = JSON.parse(decoder.decode(data));

            if (messages.length)
              throw new DrawingError(
                messages.map((message) => ({ rule: "format", severity: "error", message })),
              );
          }
        }

        return model.fromJSON(json);
      }

      const errors = diagnostics.filter((d) => d.severity === "error" || d.rule === "check-capped");

      if (errors.length) {
        const found = text ? errors : located(json, errors, true);

        if (!found) return model.fromJSON(json);
        throw new DrawingError(found);
      }

      return text ? JSON.parse(json) : json;
    },
  };
}
