import * as blocks from "../src/blocks.ts";
import { STANDARD_FONT } from "../src/fonts.ts";
import { isNumber, isObjectOrArray, isString } from "../src/guards.ts";
import { layerKey } from "../src/layers.ts";
import * as layouts from "../src/layouts.ts";
import { fromPaper } from "../src/paper.ts";
import { isProxy, plainBytes, readBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 32 << 20;
const decline = Symbol("layout fallback");

const fields = [
  "layer",
  "style",
  "width",
  "align",
  "valign",
  "lineSpacing",
  "lineSpacingStyle",
  "at",
  "height",
  "rotation",
  "value",
];

// Probe only the data properties used by the operation. In particular,
// reading a block's name must not enumerate the entities of that block.
function property(object, key, own = false) {
  if (!isObjectOrArray(object) || isProxy?.(object)) throw decline;
  const field = Object.getOwnPropertyDescriptor(object, key);

  if (field === undefined) {
    if (!own && key in object) throw decline;

    return;
  }

  if (!("value" in field)) throw decline;

  return field;
}

function get(object, key) {
  return property(object, key)?.value;
}

function optional(object, key) {
  return object == null ? undefined : get(object, key);
}

function* items(list, strict = false) {
  if (list == null && !strict) return;

  if (
    isProxy?.(list) ||
    !Array.isArray(list) ||
    Object.getPrototypeOf(list) !== Array.prototype ||
    Object.hasOwn(list, Symbol.iterator) ||
    Object.hasOwn(list, "map") ||
    Object.hasOwn(list, "filter") ||
    Object.hasOwn(list, "find") ||
    list.length > 500000
  )
    throw decline;

  for (let i = 0; i < list.length; i++) {
    const item = property(list, i);

    if (!item) {
      if (strict) throw decline;

      return;
    }

    yield item.value;
  }
}

function names(list, strict = false) {
  const result = [];

  for (const item of items(list, strict)) {
    const name = get(item, "name");

    if (!isString(name)) throw decline;
    result.push(name);
  }

  return result;
}

function protect(fn, standard) {
  return (...args) => {
    try {
      return fn(...args);
    } catch (error) {
      if (error !== decline) throw error;

      return standard(...args);
    }
  };
}

// A drawing, its declarations and a caller's supplied map have independent
// identities. Record each once, including when a map points to itself.
function references(drawing, given) {
  const drawingIds = new WeakMap(),
    listIds = new WeakMap(),
    mapIds = new WeakMap();

  const lists = [],
    maps = [],
    sources = [],
    slots = [];

  let serial = 0;
  let budget = 200000;

  function drawingId(doc) {
    if (!drawingIds.has(doc)) drawingIds.set(doc, serial++);

    return drawingIds.get(doc);
  }

  function listId(doc) {
    const list = get(doc, "xrefs");

    if (isObjectOrArray(list) && listIds.has(list)) return listIds.get(list);
    const declarations = [];
    const id = lists.push(declarations) - 1;

    if (!isObjectOrArray(list)) return id;
    listIds.set(list, id);

    for (const item of items(list)) {
      if (--budget < 0) throw decline;
      const name = optional(item, "name");

      if (isString(name) && name.length <= 255)
        declarations.push([name, get(item, "attach") === true]);
    }

    return id;
  }

  function mapId(value) {
    if (mapIds.has(value)) return mapIds.get(value);
    const id = sources.push(value) - 1;
    mapIds.set(value, id);

    return id;
  }

  function entry(name, value) {
    if (!isObjectOrArray(value)) return [name];
    const nested = property(value, "drawing");
    const doc = nested ? nested.value : value;

    if (
      !isObjectOrArray(doc) ||
      !Array.isArray(get(doc, "layers")) ||
      !Array.isArray(get(doc, "entities")) ||
      !isString(get(doc, "units"))
    )
      return [name];
    const inner = nested ? get(value, "xrefs") : undefined;
    const images = nested ? get(value, "images") : undefined;
    const underlays = nested ? get(value, "underlays") : undefined;

    if ([inner, images, underlays].some((x) => x !== undefined && !isObjectOrArray(x)))
      return [name];
    const slot = slots.push({ drawing: doc, images, underlays }) - 1;

    return [
      name,
      drawingId(doc),
      inner === undefined ? 0 : listId(doc),
      inner === undefined ? 0 : mapId(inner) + 1,
      slot,
    ];
  }

  if (!isObjectOrArray(given)) return { lists: [[]], maps: [[]], slots };

  if (!isObjectOrArray(drawing)) throw decline;
  drawingId(drawing);
  listId(drawing);
  mapId(given);

  for (const source of sources) {
    if (isProxy?.(source)) throw decline;
    const files = [];

    for (const name of Object.keys(source)) {
      if (name.length > 255) continue;

      if (--budget < 0) throw decline;
      files.push(entry(name, get(source, name)));
    }

    maps.push(files);
  }

  return { lists, maps, slots };
}

function restore(tree, slots) {
  const children = [[]];

  for (const [parent, slot, name] of tree) {
    const { drawing, images, underlays } = slots[slot];
    const pairs = [];
    children.push(pairs);
    children[parent].push([name, { drawing, pairs, images, underlays }]);
  }

  function group(pairs) {
    return Object.fromEntries(
      pairs.map(([name, item]) => {
        const { drawing, images, underlays } = item;

        if (!item.pairs.length && images === undefined && underlays === undefined)
          return [name, drawing];
        const body = { drawing };

        if (item.pairs.length) body.xrefs = group(item.pairs);

        if (images !== undefined) body.images = images;

        if (underlays !== undefined) body.underlays = underlays;

        return [name, body];
      }),
    );
  }

  return group(children[0]);
}

export function layoutAPI(call) {
  function ask(op, data) {
    let payload;

    if (op <= 4) {
      if (!isString(data) || data.length > limit || !data.isWellFormed()) throw decline;
      payload = encoder.encode(data);
    } else payload = plainBytes(data, 1024) ?? readBytes(data, true);

    if (!payload || payload.length > limit) throw decline;
    const input = new Uint8Array(payload.length + 1);
    input[0] = op;
    input.set(payload, 1);

    const bytes = requestBytes(
      call,
      "tsdraft_layout",
      input,
      Math.min(2 << 20, 256 + 2 * input.length),
      64 << 20,
    );

    if (!bytes) throw decline;
    const response = JSON.parse(decoder.decode(bytes));

    if (response.error) throw new RangeError(response.error);

    return response.value;
  }

  function handle(op, standard) {
    return protect((name, tag) => {
      if (!isString(name) || !isString(tag)) throw decline;

      return ask(op, { name, tag });
    }, standard);
  }

  function find(op, key, standard) {
    return protect((drawing, name) => {
      if (!isString(name)) throw decline;
      const list = get(drawing, key);
      const index = ask(op, { name, names: names(list) });

      return index === null ? undefined : list[index];
    }, standard);
  }

  function drawingLayers(drawing) {
    const layers = get(drawing, "layers");
    const xrefs = get(drawing, "xrefs");
    const frozen = [];
    const refs = [];

    if (optional(xrefs, "length")) {
      const sheets = get(drawing, "layouts");

      if (optional(sheets, "length")) {
        for (const name of names(xrefs, true)) refs.push(name);

        for (const sheet of items(sheets)) {
          for (const viewport of items(get(sheet, "viewports"))) {
            for (const name of items(get(viewport, "frozenLayers"))) {
              if (!isString(name)) throw decline;
              frozen.push(name);

              if (frozen.length > 500000) throw decline;
            }
          }
        }
      }
    }

    const [order, extra] = ask(10, { layers: names(layers, true), xrefs: refs, frozen });

    return order.map((i) => layers[i]).concat(extra);
  }

  function drawnXrefs(drawing, given) {
    const { lists, maps, slots } = references(drawing, given);

    return restore(ask(11, { lists, maps }), slots);
  }

  function paperLength(length, paper, view) {
    const units = get(view, "units");
    const ratio = get(view, "ratio");

    if (!isString(paper) || !isString(units) || !isNumber(length) || !isNumber(ratio))
      throw decline;
    const value = ask(12, { length, paper, ratio, units });

    if (value.problem) throw new Error(value.problem);

    return value;
  }

  function viewportView(view, paper, units) {
    if (!isString(paper) || !isString(units) || isProxy?.(view) || Array.isArray(view))
      throw decline;
    const data = { paper, units };

    for (const key of ["corner", "width", "height", "center", "ratio", "twist", "frozenLayers"]) {
      const v = get(view, key);

      if (v !== undefined) data[key] = v;
    }

    const result = ask(13, data);

    if (result.problem) throw new RangeError(result.problem);

    if (result.twist === 0) result.center = result.displayCenter;

    return result;
  }

  function placeAttribute(definition, style, insert, base) {
    const tag = get(definition, "tag");

    if (!isString(tag)) throw decline;
    const attributes = get(insert, "attributes");
    const set = attributes === undefined ? undefined : property(attributes, tag, true);
    const value = set ? set.value : get(definition, "value");
    const paragraph = get(definition, "kind") === "paragraph";
    const width = paragraph ? get(definition, "width") : undefined;

    const input = {
      at: get(insert, "at"),
      scale: get(insert, "scale") ?? [1, 1],
      rotation: get(insert, "rotation") ?? 0,
      point: get(definition, "at"),
      height: get(definition, "height"),
      angle: get(definition, "rotation"),
      base: base === undefined ? [0, 0] : base,
      paragraph,
      factor: paragraph ? 1 : (optional(style, "widthFactor") ?? 1),
      slant: paragraph ? 0 : (optional(style, "obliqueAngle") ?? 0),
    };

    if (isNumber(width)) input.width = width;
    const geometry = ask(14, input);

    if (geometry.paragraph) {
      const p = geometry.paragraph;
      geometry.paragraph = {
        width: p.width ?? undefined,
        value: p.prefix + (isString(value) ? value : ""),
        uneven: p.uneven,
      };
    }

    return {
      tag,
      value,
      layer: get(definition, "layer"),
      at: geometry.at,
      mirrored: geometry.mirrored,
      definition,
      height: geometry.height,
      rotation: geometry.rotation,
      widthFactor: geometry.widthFactor,
      obliqueAngle: geometry.obliqueAngle,
      ...(paragraph && { paragraph: geometry.paragraph }),
    };
  }

  function attributeTextStart(definition, style, placed) {
    const from = (key) => optional(placed, key) ?? get(definition, key);

    return ask(15, {
      at: from("at"),
      height: from("height"),
      rotation: from("rotation"),
      valign: get(definition, "valign") ?? "top",
      font: optional(style, "font") ?? STANDARD_FONT,
    });
  }

  function attributeParagraph(placed) {
    const paragraph = get(placed, "paragraph");

    if (!paragraph) {
      ask(16, { paragraph: false });

      return;
    }

    const definition = get(placed, "definition");
    const width = get(paragraph, "width");
    let own = 0;

    for (let i = 0; i < 7; i++) if (property(definition, fields[i], true)) own |= 1 << i;
    const order = ask(16, { paragraph: true, own, width: width !== undefined });
    const result = { kind: "paragraph" };

    for (const i of order) {
      const key = fields[i];

      if (key === "width") result.width = width;
      else if (key === "value") result.value = get(paragraph, "value");
      else result[key] = get(i < 7 ? definition : placed, key);
    }

    return result;
  }

  return {
    layerKey: protect((name) => ask(1, name), layerKey),
    blockHandle: protect((name) => ask(2, name), blocks.blockHandle),
    attributesEndHandle: protect((name) => ask(3, name), blocks.attributesEndHandle),
    layoutHandles: protect((name) => ask(4, name), layouts.layoutHandles),
    attributeDefinitionHandle: handle(5, blocks.attributeDefinitionHandle),
    attributeHandle: handle(6, blocks.attributeHandle),
    findBlock: find(7, "blocks", blocks.findBlock),
    findXref: find(8, "xrefs", blocks.findXref),
    findLayout: find(9, "layouts", layouts.findLayout),
    drawingLayers: protect(drawingLayers, layouts.drawingLayers),
    drawnXrefs: protect(drawnXrefs, blocks.drawnXrefs),
    fromPaper: protect(paperLength, fromPaper),
    viewportView: protect(viewportView, layouts.viewportView),
    placeAttribute: protect(placeAttribute, blocks.placeAttribute),
    attributeTextStart: protect(attributeTextStart, blocks.attributeTextStart),
    attributeParagraph: protect(attributeParagraph, blocks.attributeParagraph),
  };
}
