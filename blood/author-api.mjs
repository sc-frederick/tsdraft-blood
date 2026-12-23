// A builder callback can read its own work, catch an error and continue.
// Issue each command inside the original handle transaction. The backend
// only sees plain inputs and never calls the user's code or holds references.
import { DrawingBuilder as StandardBuilder, registerGeometry } from "../src/drawing.ts";
import { isNumber, isObjectOrArray, isString } from "../src/guards.ts";
import { idKey } from "../src/rules.ts";
import { MADE } from "../src/standard/made.ts";
import { textFontOf } from "../src/text-font.ts";
import { dimensionRules } from "./dimension-api.mjs";
import { layoutAPI } from "./layout-api.mjs";
import { isProxy, plainBytes, readBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const prototypes = new WeakSet();
const unavailable = Symbol("unavailable");
const inks = ["color", "transparency"];
const strokes = ["linetypeScale", "linetype", "lineweight", "pen"];
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

export function authoredPrototype(prototype) {
  return (
    prototypes.has(prototype) &&
    Object.getPrototypeOf(prototype) === StandardBuilder.prototype &&
    !Object.hasOwn(prototype, "build")
  );
}

function field(o, key) {
  if (!isObjectOrArray(o) || isProxy?.(o)) return unavailable;
  const prop = Object.getOwnPropertyDescriptor(o, key);

  if (!prop) return key in o ? unavailable : undefined;

  return "value" in prop ? prop.value : unavailable;
}

// A declared view carries a paper() method and stays with its builder.
// Once the builder has checked identity, send the resulting style and
// paper sizes with the other data properties, without reading any getter.
function resolvedOptions(options, resolved) {
  if (options === undefined) return resolved;

  if (!isProxy || !isObjectOrArray(options) || isProxy(options)) return;
  const proto = Object.getPrototypeOf(options);

  if (proto !== Object.prototype && proto !== null) return;

  if (Object.getOwnPropertySymbols(options).length) return;
  const result = Object.create(null);

  for (const key of Object.getOwnPropertyNames(options)) {
    const value = field(options, key);

    if (value === unavailable) return;

    if (key !== "view" && key !== "role") result[key] = value;
  }

  return Object.assign(result, resolved);
}

function textChoice(options, resolve) {
  const name = field(options, "style");

  if (name === undefined) return;

  if (!isString(name)) return unavailable;
  const style = resolve(name);

  return style && textFontOf(style) ? unavailable : style;
}

function point(view, offset, p) {
  if (isProxy?.(p) || !Array.isArray(p) || p.length !== 2) return false;
  const x = field(p, 0);
  const y = field(p, 1);

  if (!isNumber(x) || !isNumber(y)) return false;
  view.setFloat64(offset, x, true);
  view.setFloat64(offset + 8, y, true);

  return true;
}

// Fixed-width records keep the per-segment cost independent of the
// number of digits in a coordinate. Nothing here coerces a JS value.
function primitive(call, op, dxf, layer, args, options) {
  const data = new Uint8Array(64);
  const view = new DataView(data.buffer);

  if (!point(view, 8, args[op === 135 ? 1 : 0])) return;
  let start;
  let end;
  const radius = args[1];

  if (op === 129) {
    if (!point(view, 24, args[1])) return;
  } else if (op === 130 || op === 131) {
    if (!isNumber(radius)) return;
    view.setFloat64(24, radius, true);

    if (op === 131) {
      if (!isNumber(args[2]) || !isNumber(args[3])) return;
      view.setFloat64(32, args[2], true);
      view.setFloat64(40, args[3], true);
    }
  } else if (op === 132) {
    const rotation = field(options, "rotation");

    if (rotation !== undefined && !isNumber(rotation)) return;
    view.setFloat64(24, rotation ?? 0, true);
  } else if (op === 135) {
    if (field(options, "view") !== undefined) return;
    const scale = field(options, "scale");
    const rotation = field(options, "rotation") ?? 0;

    if (!isNumber(rotation)) return;

    if (isNumber(scale) || scale === undefined) {
      view.setFloat64(24, scale ?? 1, true);
      view.setFloat64(32, scale ?? 1, true);
    } else if (!point(view, 24, scale)) {
      return;
    }

    view.setFloat64(40, rotation, true);
  } else {
    if (!point(view, 24, args[1]) || !isNumber(args[2])) return;
    view.setFloat64(40, args[2], true);
    start = field(options, "startParameter");
    end = field(options, "endParameter");

    if (start !== undefined || end !== undefined) {
      if (!isNumber(start) || !isNumber(end)) return;
      op = 134;
      view.setFloat64(48, start, true);
      view.setFloat64(56, end, true);
    }
  }

  data[0] = op;
  data[1] = dxf === "R12" ? 1 : 0;
  const answer = call("tsdraft_author", data, 16, true);

  if (answer?.length !== 16) return;
  const result = new DataView(answer.buffer, answer.byteOffset, answer.byteLength);
  const center = [view.getFloat64(8, true), view.getFloat64(16, true)];

  if (op === 130) return { kind: "circle", layer, center, radius };
  start = result.getFloat64(0, true);

  if (op === 132) {
    const dot = { kind: "point", layer, at: center };

    return start === 0 ? dot : { ...dot, rotation: start };
  }

  end = result.getFloat64(8, true);

  if (op === 131) return { kind: "arc", layer, center, radius, startAngle: start, endAngle: end };
  const axis = [view.getFloat64(24, true), view.getFloat64(32, true)];

  if (op === 129) return { kind: "line", layer, from: center, to: axis };

  if (op === 135) {
    const insert = { kind: "insert", layer, block: args[0], at: center };

    if (start !== 0) insert.scale = axis;

    if (end !== 0) insert.rotation = end;

    return insert;
  }

  const ellipse = { kind: "ellipse", layer, center, majorAxis: axis, ratio: args[2] };

  return op === 133 ? ellipse : { ...ellipse, startParameter: start, endParameter: end };
}

const compact = { line: 129, circle: 130, arc: 131, point: 132, ellipse: 133, insert: 135 };

export function authorAPI(call) {
  class DrawingBuilder extends StandardBuilder {}

  function createDrawing(options) {
    return new DrawingBuilder(options);
  }

  function make(op, dxf, layer, args, options, context) {
    const code = compact[op];

    if (context?.resolved) {
      options = resolvedOptions(options, context.resolved);

      if (!options) return;
    }

    if (code) return primitive(call, code, dxf, layer, args, options);
    const req = { op, dxf, layer, args, options };

    if (context?.pattern) {
      const name = field(field(options, "pattern"), "name");

      if (isString(name)) {
        const pattern = context.pattern(name);

        if (!pattern) return;
        req.registeredPattern = pattern;
      }
    } else if (context?.textStyle) {
      const style = textChoice(options, context.textStyle);

      if (style === unavailable) return;

      if (style) req.textStyle = style;
    } else if (context?.dimensionStyle) {
      req.options = options ?? {};
      req.dimensionStyle = context.dimensionStyle;
    } else if (context?.leaderStyle) {
      const name = field(options, "style");

      if (!isString(name)) return;
      const style = context.leaderStyle(name);

      if (!style) return;
      req.leaderStyle = style;
      req.textStyles = context.textStyles;
    } else if (context?.tableStyle) {
      req.tableStyle = context.tableStyle;
      req.blocks = context.blocks;
      req.textStyles = context.textStyles;
    }

    // An explicitly undefined table-cell field is visible to the schema.
    const bytes = readBytes(req, op !== "table", undefined, 1024);

    if (!bytes || bytes.length > 32 << 20) return;

    const answer = requestBytes(
      call,
      "tsdraft_author",
      bytes,
      Math.max(bytes.length, 1024),
      64 << 20,
    );

    if (!answer) return;

    try {
      const entity = JSON.parse(decoder.decode(answer));

      if (entity?.layer === layer && isString(entity.kind)) return entity;
    } catch {
      return;
    }
  }

  // Only inspect data records. Accessors and proxies must be read exactly
  // as the public constructor or layer method would read them.
  function record(request, limit = 16384) {
    if (!isProxy) return;
    const input = plainBytes(request, limit);

    if (!input) return;
    const reply = requestBytes(call, "tsdraft_author", input, 512, limit * 4);

    if (reply) return JSON.parse(decoder.decode(reply));
  }

  // Each stage reads only its own data fields. A coordinate getter may
  // change the next stage's inputs. Plain unstyled entities need no call.
  function style(dxf, o, op, keys, pens) {
    if (!isProxy || !isObjectOrArray(o) || isProxy(o)) return;
    const prototype = Object.getPrototypeOf(o);

    if (prototype !== Object.prototype && prototype !== null) return;
    let options;

    for (const key of keys) {
      if (!(key in o)) continue;
      const value = field(o, key);

      if (value === unavailable) return;

      if (value !== undefined) {
        if (key === "pen" && !pens) return;
        options ??= {};
        options[key] = value;
      }
    }

    if (options && pens) {
      const request = { op: "penStroke", dxf, options, bind: true };

      if (isString(options.pen)) {
        const weight = pens.get(idKey(options.pen));

        if (weight === undefined) return;
        request.penWeight = weight;
      }

      return record(request);
    }

    if (options) return record({ op, dxf, options, bind: op === "stroke" });

    return op === "stroke" ? { fields: {} } : {};
  }

  prototypes.add(DrawingBuilder.prototype);
  registerGeometry(DrawingBuilder, {
    fromPaper: layoutAPI(call).fromPaper,
    identity(id) {
      if (!isString(id) || id.length > 4096) return;
      const input = encoder.encode("\0" + id);
      input[0] = 128;
      const reply = call("tsdraft_author", input, 128, true);

      if (!reply?.length || reply.length === 4) return;
      const value = decoder.decode(reply);

      if (value[0] === "!") return value.slice(1);

      return { handle: value.slice(0, 14), key: value.slice(14) };
    },
    textRole(id, role, discipline) {
      return record({ op: "textRole", id, role, ...(discipline !== undefined && { discipline }) });
    },
    attribute(block, tag, layer, at, options, resolve) {
      if (!isString(tag) || !isProxy || !isObjectOrArray(options) || isProxy(options)) return;
      const request = { op: "attribute", block, tag, layer, at, options };
      const style = textChoice(options, resolve);

      if (style === unavailable) return;

      if (style) request.textStyle = style;

      return record(request, 2 << 20);
    },
    block(name, options) {
      if (!isString(name) || !isProxy) return;
      const base = options == null ? undefined : field(options, "base");

      if (base === unavailable) return;

      return record({ op: "block", name, ...(base !== undefined && { base }) });
    },
    xref(name, path, attach) {
      if (!isString(name) || !isString(path)) return;

      return record(
        { op: "xref", name, path, ...(attach !== undefined && { attach }) },
        256 * 1024,
      );
    },
    zone(request) {
      const zone = record({ op: "zone", ...request }, 1024 * 1024);

      if (zone) return Object.freeze(zone);
    },
    fillScale(tags, scaleTags, attributes, labels) {
      return record({ op: "fillScale", tags, scaleTags, attributes, labels }, 4 * 1024 * 1024);
    },
    titleBlocks({ blockName: name, block: { blocks = [], textStyles = [] } }) {
      const plan = record(
        { op: "titleBlocks", name, drawing: { blocks, textStyles } },
        16 * 1024 * 1024,
      );

      if (!plan) return;
      const definitions = new Map(blocks.map((b) => [b.name, b]));
      const styles = new Map(textStyles.map((style) => [style.name, style]));

      return {
        blocks: plan.blocks.map(({ name, ...item }) => ({ ...item, block: definitions.get(name) })),
        styles: plan.styles.map(({ name, ...item }) => ({ ...item, style: styles.get(name) })),
      };
    },
    title(name, single, fields, defaults, values = {}) {
      if (!isProxy || !isObjectOrArray(values) || isProxy(values) || Array.isArray(values)) return;

      return record({ op: "title", name, single, fields, defaults, values }, 4 * 1024 * 1024);
    },
    layout(name) {
      if (isString(name)) return record({ op: "layout", name });
    },
    paper(paper, plotStyle) {
      if (!isString(paper) || (plotStyle !== undefined && !isString(plotStyle))) return;

      return record({ op: "paper", paper, ...(plotStyle !== undefined && { plotStyle }) });
    },
    link(at, options) {
      if (!isProxy || !isObjectOrArray(options) || isProxy(options)) return;

      return record({ op: "link", at, options }, 2 << 20);
    },
    viewport(given, paper, units, layers, xrefs, audited) {
      const limit = 4 * 1024 * 1024;
      const plan = record({ op: "viewport", paper, units, ...given }, limit);

      if (!plan?.lookup) return plan;

      // The engine supplies folded keys. Read only the corresponding names
      // from the live tables, never a copy of the entire drawing or xref.
      for (const row of plan.lookup) {
        const layer = layers.get(row.key);

        if (layer) row.layer = field(layer, "name");
        else if (Object.hasOwn(row, "xref")) {
          const source = xrefs.get(row.xref);

          if (source) row.source = field(source, "name");
        }

        if (Object.hasOwn(row, "audit") && audited.has(row.audit))
          row.first = audited.get(row.audit);
      }

      return record({ op: "frozenLayers", layers: plan.lookup }, limit);
    },
    insertValues(insert, base, defs, values, resolve) {
      if (!isProxy || (values !== undefined && isProxy(values))) return;

      const definitions = defs.map((definition) => {
        const textStyle = definition.style === undefined ? undefined : resolve(definition.style);

        return textStyle ? { definition, textStyle } : { definition };
      });

      return record(
        { op: "insertValues", insert, ...(base && { base }), definitions, values: values ?? {} },
        4 * 1024 * 1024,
      );
    },
    settings(options) {
      if (!isProxy) return;

      const standard = field(options, "standard");

      // Foreign standards must first be adopted and checked by the host.
      // Never substitute a deserialized copy for a live standard.
      if (standard !== undefined) {
        if (!MADE.has(standard)) return;
        const result = record({ op: "adopt", options }, 1024 * 1024);

        if (!result) return;
        const { fields, discipline, ...settings } = result;

        return { ...settings, drawn: { standard, fields, discipline } };
      }

      if (field(options, "linetypes") === unavailable) return;

      return record({ op: "begin", options });
    },
    layer(dxf, layer, options, existing) {
      return record({
        op: "layer",
        dxf,
        layer,
        options,
        bind: true,
        ...(existing && { existing }),
      });
    },
    annotation: (op, definition, first, arrows, fonts) =>
      record({ op, definition, first, arrows, fonts }, 256 << 10),
    patterns: (file) => record({ op: "patterns", file }, 16 << 20),
    linetype: (definition) => record({ op: "linetype", definition }),
    textStyle: (definition) => record({ op: "textStyle", definition }),
    ink: (dxf, options) => style(dxf, options, "ink", inks),
    stroke: (dxf, options, pens) => style(dxf, options, "stroke", strokes, pens),
    make,
    ...dimensionRules(call),
    calls: [createDrawing, DrawingBuilder],
  });

  return { createDrawing, DrawingBuilder };
}
