// The worker checks library identity before entering this adapter. Keep
// object identity here, and pass only insert names and given-map bindings
// to Blood. None of the geometry, images or file paths need to be opened.
import { isObjectOrArray, isString } from "../src/guards.ts";
import { isProxy, plainBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 64 * 1024 * 1024;
const declined = Symbol("unsupported listing");

function field(object, key) {
  if (!isObjectOrArray(object) || isProxy?.(object)) throw declined;
  const property = Object.getOwnPropertyDescriptor(object, key);

  if (!property) {
    if (key in object) throw declined;

    return;
  }

  if (!("value" in property)) throw declined;

  return property.value;
}

function projection() {
  let left = 500000;
  let chars = limit;

  function* items(list) {
    if (
      isProxy?.(list) ||
      !Array.isArray(list) ||
      Object.getPrototypeOf(list) !== Array.prototype ||
      Object.hasOwn(list, Symbol.iterator) ||
      Object.hasOwn(list, "map") ||
      Object.hasOwn(list, "flatMap") ||
      Object.hasOwn(list, "find") ||
      (left -= list.length) < 0
    )
      throw declined;

    for (let i = 0; i < list.length; i++) yield field(list, i);
  }

  function text(value) {
    if (!isString(value) || (chars -= value.length) < 0) throw declined;

    return value;
  }

  return { items, text };
}

function sizes(units, layouts, ratio, paperUnits, minimum, issueSize) {
  const { items } = projection();
  const sheets = [];

  for (const layout of items(layouts)) {
    const viewports = [];

    for (const view of items(field(layout, "viewports"))) {
      const value = field(view, "ratio");

      if (!Number.isFinite(value)) throw declined;
      viewports.push({ ratio: value });
    }

    sheets.push({ viewports });
  }

  return {
    op: "sizes",
    units,
    layouts: sheets,
    ...(ratio !== undefined && { ratio }),
    ...(paperUnits !== undefined && { paperUnits }),
    ...(minimum !== undefined && { minimum }),
    ...(issueSize !== undefined && { issueSize }),
  };
}

function bindings(drawing, given) {
  const { items, text } = projection();
  const models = [];
  const groups = [];
  const known = new WeakMap();
  let remaining = 500000;

  function inserts(space) {
    const entities = [];

    for (const e of items(field(space, "entities"))) {
      if (field(e, "kind") === "insert")
        entities.push({ kind: "insert", block: text(field(e, "block")) });
    }

    return entities;
  }

  function model(root) {
    const saved = known.get(root);

    if (saved) return saved;

    const refs = [...items(field(root, "xrefs") ?? [])];
    const xrefs = [];
    const blocks = [];
    const layouts = [];
    const units = text(field(root, "units"));

    if (new Set(refs).size !== refs.length) throw declined;

    for (const x of refs)
      xrefs.push({
        name: text(field(x, "name")),
        path: text(field(x, "path")),
        attach: field(x, "attach") === true,
      });

    if (refs.length) {
      for (const block of items(field(root, "blocks") ?? [])) {
        blocks.push({ name: text(field(block, "name")), entities: inserts(block) });
      }

      if (root === drawing) {
        for (const layout of items(field(root, "layouts") ?? []))
          layouts.push({ entities: inserts(layout) });
      }
    }

    const id = models.length;
    models.push({ units, blocks, layouts, xrefs, entities: refs.length ? inserts(root) : [] });
    const result = { id, refs };
    known.set(root, result);

    return result;
  }

  // A supplied map is keyed by the original declaration object, never by
  // spelling. Different edges to one drawing may bind different children.
  function visit(root, map, depth) {
    if (
      depth > 16 ||
      (depth > 0 && root === drawing) ||
      !isObjectOrArray(map) ||
      isProxy?.(map) ||
      Object.getPrototypeOf(map) !== Map.prototype ||
      Object.hasOwn(map, "get")
    )
      throw declined;
    const { id, refs } = model(root);

    if ((remaining -= refs.length + 1) < 0) throw declined;
    const children = [];

    for (const x of refs) {
      const found = Map.prototype.get.call(map, x);

      if (found === undefined) {
        children.push(null);
        continue;
      }

      const nested = field(found, "drawing");
      const errors = field(found, "errors");

      if (isProxy?.(errors) || !Array.isArray(errors)) throw declined;
      children.push(
        errors.length
          ? text(field(nested, "units"))
          : visit(nested, field(found, "nested"), depth + 1),
      );
    }

    groups.push({ model: id, children });

    return groups.length - 1;
  }

  visit(drawing, given, 0);

  return { op: "refs", models, groups };
}

export function cliListedAPI(call) {
  function ask(build) {
    let input;

    try {
      input = plainBytes(build(), limit);
    } catch (error) {
      if (error !== declined && !(error instanceof TypeError)) throw error;
    }

    if (!input) return;
    const capacity = Math.min(limit, Math.max(65536, 2 * input.length));
    const bytes = requestBytes(call, "tsdraft_cli_listed", input, capacity, limit);

    if (bytes) return JSON.parse(decoder.decode(bytes));
  }

  function textSizes(library, units, layouts, ratio, paperUnits, minimum, issueSize, fallback) {
    const result = ask(() => sizes(units, layouts, ratio, paperUnits, minimum, issueSize));

    if (result !== undefined) return result.textSizes;

    return fallback(library, units, layouts, ratio, paperUnits, minimum, issueSize);
  }

  function xrefSummaries(library, drawing, given, fallback) {
    return ask(() => bindings(drawing, given)) ?? fallback(library, drawing, given);
  }

  return { textSizes, xrefSummaries };
}
