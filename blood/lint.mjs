import { callOf } from "../src/callsite.ts";
import { compactSource } from "./lint-copies.mjs";
import { lintPacket, lintSource, repeats, restoreHalves } from "./lint-host.mjs";
import { representable } from "./lint-live.mjs";
import { lintContext } from "./lint-context.mjs";
import { drawingBytes, drawingLimit, isProxy, plainBytes } from "./dwg-snapshot.mjs";
import { outputBytes } from "./export-model.mjs";
import { isObjectOrArray, isPlainRecord, isRecord, isString } from "../src/guards.ts";
import { DrawingError, lint } from "../src/lint.ts";
import { lintDWG } from "../src/write/dwg/to-dwg.ts";
import { fromJSON as readJSON } from "../src/json.ts";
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
  const capped = unique && diagnostics.some((d) => d.rule === "check-capped");

  // Different definitions may have the same label but different recorded
  // calls. A live reader must defer if the report cannot identify the list.
  function indexed(list, field) {
    const map = new Map();

    for (let i = 0; i < list.length && i in list; i++) {
      const item = list[i];
      const name = item?.[field];

      if (field === "tag") {
        if (!unique || !map.has(name)) map.set(name, { first: i, duplicates: [], next: 0 });
        else map.get(name).duplicates.push(i);
      } else if (!unique || !map.has(name)) map.set(name, item);
    }

    return map;
  }

  for (const item of diagnostics) {
    const { definition } = item;
    delete item.definition;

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

    if (!space) continue;

    let call;

    if (item.entity !== undefined) call = callOf(space.entities, item.entity);
    else if (item.viewport !== undefined) call = callOf(space.viewports, item.viewport);
    else if (item.attribute !== undefined && space.attributes) {
      if (!attributes.has(space)) attributes.set(space, indexed(space.attributes, "tag"));
      const tag = attributes.get(space).get(item.attribute);

      if (!tag) continue;
      let index = definition ?? tag.first;

      // A complete duplicate-tag report visits every definition after
      // the first in order. Other rules cannot identify which one failed.
      if (definition === undefined && tag.duplicates.length) {
        if (capped || item.rule !== "duplicate-attribute") return;
        index = tag.duplicates[tag.next++];

        if (index === undefined) return;
      }

      call = callOf(space.attributes, index);
    }

    if (call) item.call = call;
  }

  return diagnostics;
}

// Whether a report may give a malformed record that many places hold more than once.
function repeated(drawing, diagnostics) {
  return diagnostics.some((item) => item.severity === "error") && repeats(drawing);
}

// The definition a problem of an attribute is about finds its call. A text has no calls.
function unlocated(diagnostics) {
  for (const item of diagnostics ?? []) delete item.definition;

  return diagnostics;
}

function source(json) {
  if (!isString(json) || json.length > drawingLimit || !json.isWellFormed()) return;
  const bytes = encoder.encode(json);

  if (bytes.length <= drawingLimit) return bytes;
}

function parseSource(json) {
  try {
    return JSON.parse(json);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new DrawingError([
      { rule: "format", severity: "error", message: "The JSON cannot be parsed: " + detail },
    ]);
  }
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

const optionalFields = [
  ["layers", ["linetype", "lineweight", "off", "frozen", "locked", "plot"]],
  ["textStyles", ["widthFactor", "obliqueAngle"]],
  ["layouts", ["plotStyle", "links"]],
  ["blocks", ["base", "attributes"]],
  ["patterns", ["description"]],
  ["xrefs", ["attach"]],
];

const fieldsByKind = new Map([
  ["line", shared],
  ["hatch", [...shared, "pattern", "gradient"]],
  ["wipeout", shared],
  [
    "table",
    [
      "id",
      "color",
      "transparency",
      "rotation",
      "title",
      "titleHeight",
      "header",
      "headerHeight",
      "rowHeights",
    ],
  ],
  [
    "leader",
    [
      "target",
      "id",
      "color",
      "transparency",
      "view",
      "text",
      "block",
      "attributes",
      "side",
      "attachment",
      "verticalAttachment",
      "width",
      "frame",
      "mask",
      "shaft",
      "farShafts",
      "textStyle",
      "textHeight",
      "arrowSize",
      "landing",
      "gap",
    ],
  ],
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

// Sharing a list can change the repeated work charged by lint and by
// extents. Only expand a small drawing where every occurrence fits well
// inside the base 500,000-unit allowance. Count occurrences, not identities.
// There is no branching insert tree within these block definitions, and
// no list or string long enough to trigger the large-list or text charges.
function smallDrawing(drawing, options) {
  if (
    options !== undefined &&
    (isProxy(options) ||
      !isPlainRecord(options) ||
      Object.keys(options).some((key) => key !== "version" && key !== "discipline"))
  )
    return;
  const input = plainBytes(drawing, 24 * 1024);

  if (!input || !isRecord(drawing)) return;

  let objects = 512;

  function short(value, depth) {
    if (isString(value)) return value.length <= 128;

    if (!isObjectOrArray(value)) return true;

    if (depth > 12 || --objects < 0) return false;
    const keys = Object.keys(value);

    return (
      keys.length < 64 && keys.every((key) => key.length <= 128 && short(value[key], depth + 1))
    );
  }

  if (!short(drawing, 0)) return;
  const { entities, layouts = [], blocks = [], textStyles = [], dimensionStyles = [] } = drawing;

  if (
    !Array.isArray(entities) ||
    !Array.isArray(layouts) ||
    !Array.isArray(blocks) ||
    blocks.length > 8
  )
    return;
  let placed = entities.length;

  for (const sheet of layouts) {
    if (!isRecord(sheet) || !Array.isArray(sheet.entities)) return;
    placed += sheet.entities.length;
  }

  if (placed > 64) return;

  let definitions = 0;

  for (const block of blocks) {
    if (!isRecord(block) || !Array.isArray(block.entities)) return;
    const attributes = block.attributes ?? [];

    if (!Array.isArray(attributes)) return;
    definitions += block.entities.length + attributes.length;

    if (definitions > 16) return;
    let inserts = 0;

    for (const entity of block.entities) {
      if (!isRecord(entity) || entity.kind === "table") return;

      if (entity.kind === "insert" && ++inserts > 1) return;
    }
  }

  // These two lists can carry reader-only metrics outside their JSON.
  if (drawingBytes({ textStyles, dimensionStyles })) return input;
}

function liveBytes(drawing, options, liveLint = false) {
  // Revisit keys only when the host can exclude proxies, and only after
  // the bounded snapshot has verified all descriptors, including omissions.
  if (!isProxy) return drawingBytes(drawing);
  const stats = {};
  const input = drawingBytes(drawing, { dictionaries: true, omitUndefined: true, stats, liveLint });

  if (!input) return smallDrawing(drawing, options);

  if (stats.exceptional && !representable(drawing, stats.exceptional)) return;

  if (!stats.omitted) return input;

  if (!isRecord(drawing)) return;
  let left = stats.omitted;

  function fields(item, keys) {
    for (const key of keys) {
      if (Object.hasOwn(item, key) && item[key] === undefined) left--;
    }
  }

  fields(drawing, drawingFields);

  for (const [name, keys] of optionalFields) {
    const items = drawing[name];

    if (!left || !Array.isArray(items)) continue;

    for (const item of items) {
      if (!left) break;

      if (isRecord(item)) fields(item, keys);
    }
  }

  function count(space) {
    if (!isRecord(space) || !Array.isArray(space.entities)) return;

    for (const entity of space.entities) {
      if (!left) return;

      if (!isRecord(entity)) continue;
      const keys = fieldsByKind.get(entity.kind);

      if (keys) fields(entity, keys);
    }
  }

  count(drawing);

  for (const spaces of [drawing.blocks, drawing.layouts]) {
    if (left && Array.isArray(spaces)) for (const space of spaces) count(space);
  }

  if (!left) return input;
}

export function lintAPI(call) {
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

  // A drawing that JSON cannot carry, read as the rules read it.
  function tolerant(drawing, options) {
    if (!originalFaces()) return;
    const found = lintSource(drawing, drawingLimit);
    const settings = lintContext(options, drawing);

    if (!found || !settings) return;
    const { standard, discipline, version, context } = settings;
    let input = found.bytes;

    if (found.irregular.length || found.shared || options !== undefined) {
      const fields = standard === undefined ? undefined : plainBytes(standard);

      if (standard !== undefined && !fields) return;
      const { irregular, shared, twice } = found;
      const plain = { irregular, shared, twice, version, discipline };
      input = lintPacket(input, plain, { standard: fields, context });
    }

    const output = requestBytes(
      call,
      "tsdraft_lint_input",
      input,
      Math.min(limit, Math.max(4096, input.length * 2)),
      32 * 1024 * 1024,
    );

    if (!output) return;
    const result = JSON.parse(decoder.decode(output));

    return found.broken ? restoreHalves(result) : result;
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

      return unlocated(native(source(json), options)) ?? lint(JSON.parse(json), options);
    },

    lint(drawing, options) {
      let result = native(liveBytes(drawing, options, options === undefined), options, drawing);

      if (result && repeated(drawing, result)) result = undefined;
      result ??= tolerant(drawing, options);

      return (result && located(drawing, result, true)) ?? lint(drawing, options);
    },

    lintDWGJSON(json) {
      if (!isString(json)) throw new TypeError("Expected drawing JSON");

      return unlocated(dwg(source(json))?.issues) ?? lintDWG(JSON.parse(json));
    },

    lintDWG(drawing) {
      const result = dwg(liveBytes(drawing));

      if (!result || repeated(drawing, result.issues)) return lintDWG(drawing);

      if (!result.calls) return unlocated(result.issues);

      return located(drawing, result.issues, true) ?? lintDWG(drawing);
    },

    fromJSON(json) {
      const text = isString(json);

      let input = text ? source(json) : liveBytes(json);
      let model = input;
      let parsed;

      // The source can exceed the wire limit in either UTF-8 or UTF-16.
      // Parse it once, and only compact a bounded amount of original text.
      if (text && !input && json.length > drawingLimit / 3 && json.length <= 4 * drawingLimit) {
        parsed = parseSource(json);
        const compact = compactSource(parsed);

        if (compact) ({ input, model } = compact);
      }

      const diagnostics = native(input, undefined, undefined, true);

      if (!diagnostics) {
        // The strict rules run only after structural validation. Its format
        // diagnostics have no call site, even for an object from a builder.
        // A successful shape check alone cannot stand in for lint.
        if (model && originalFaces()) {
          const data = call("tsdraft_model", model, Math.max(4096, model.length), true);

          if (data) {
            const messages = JSON.parse(decoder.decode(data));

            if (messages.length)
              throw new DrawingError(
                messages.map((message) => ({ rule: "format", severity: "error", message })),
              );
          }
        }

        // Preserve host syntax errors. A parsed JSON string itself must
        // still be judged as a value, never parsed as a second document.
        if (text && parsed === undefined && input) parsed = parseSource(json);

        return readJSON(parsed === undefined || isString(parsed) ? json : parsed);
      }

      const errors = diagnostics.filter((d) => d.severity === "error" || d.rule === "check-capped");

      if (errors.length) {
        const found = text ? unlocated(errors) : located(json, errors, true);

        if (!found) return readJSON(json);
        throw new DrawingError(found);
      }

      return text ? (parsed ?? JSON.parse(json)) : json;
    },
  };
}
