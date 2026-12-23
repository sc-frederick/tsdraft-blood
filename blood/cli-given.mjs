// The worker checks library identity before entering this adapter. Keep
// each drawing, declaration and diagnostic in JS, including calls attached
// to the original entity arrays. Pass only names, slots and error text to Blood.
import { isObjectOrArray, isString } from "../src/guards.ts";
import { isProxy, plainBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const limit = 64 << 20;
const decoder = new TextDecoder("utf-8", { fatal: true });
const declined = Symbol("unsupported drawing export");

function record(value) {
  if (!isObjectOrArray(value) || isProxy(value)) throw declined;
  const proto = Object.getPrototypeOf(value);

  if (proto !== Object.prototype && proto !== null) throw declined;
}

function field(value, key) {
  const own = Object.getOwnPropertyDescriptor(value, key);

  if (!own) {
    if (key in value) throw declined;

    return;
  }

  if (!("value" in own) || isProxy(own.value)) throw declined;

  return own.value;
}

function name(value) {
  if (!isString(value) || value.length > 255) throw declined;

  return value;
}

function projection() {
  let left = 200000;

  function charge(count) {
    if ((left -= count) < 0) throw declined;
  }

  function* items(list) {
    if (isProxy(list) || !Array.isArray(list) || Object.getPrototypeOf(list) !== Array.prototype)
      throw declined;
    charge(list.length);

    if (Reflect.ownKeys(list).length !== list.length + 1) throw declined;

    for (let i = 0; i < list.length; i++) yield field(list, i);
  }

  function* entries(map) {
    record(map);
    const keys = Object.keys(map);
    charge(keys.length);

    for (const key of keys) yield [name(key), field(map, key)];
  }

  const known = new WeakMap();

  function declarations(drawing) {
    const saved = known.get(drawing);

    if (saved) return saved;
    record(drawing);
    const refs = [];
    const original = [];
    const blocks = [];

    for (const ref of items(field(drawing, "xrefs") ?? [])) {
      record(ref);
      original.push(ref);
      refs.push([name(field(ref, "name")), field(ref, "attach") === true]);
    }

    for (const block of items(field(drawing, "blocks") ?? [])) {
      record(block);
      blocks.push(name(field(block, "name")));
    }

    const result = { refs, original, blocks };
    known.set(drawing, result);

    return result;
  }

  return { items, entries, declarations, charge };
}

function offers(ask, project, drawing, referenced, previews) {
  const pairs = [...project.entries(referenced)];
  const own = pairs.length;

  for (const pair of project.items(previews)) {
    const values = [...project.items(pair)];

    if (values.length !== 2) throw declined;
    pairs.push([name(values[0]), values[1]]);
  }

  const supplied = Object.create(null);
  const preview = new Set();

  if (pairs.length) {
    const { refs, blocks } = project.declarations(drawing);
    const { slots } = ask({ op: "offers", refs, blocks, names: pairs.map(([key]) => key) });

    for (const slot of slots) {
      const [key, value] = pairs[slot];
      supplied[key] = value;

      if (slot >= own) preview.add(key);
    }
  }

  return { supplied, preview };
}

// A drawing can occur with different child maps. Project each map once,
// including when it points back to itself. The same native traversal as
// drawnXrefs applies attachment, overlay, cycle and global lookup limits.
function tree(ask, project, drawing, offered) {
  const ids = new WeakMap();
  const models = [];
  const mapIds = new WeakMap();
  const sources = [];
  const slots = [];
  const maps = [];

  function model(doc) {
    if (ids.has(doc)) return ids.get(doc);
    const id = models.push({ drawing: doc, ...project.declarations(doc) }) - 1;
    ids.set(doc, id);

    return id;
  }

  function group(map) {
    if (!mapIds.has(map)) mapIds.set(map, sources.push(map));

    return mapIds.get(map);
  }

  function entry(key, value, top) {
    if (!isObjectOrArray(value)) return [key];
    record(value);
    const wrapper = field(value, "drawing");
    const wrapped = Object.hasOwn(value, "drawing");
    const doc = wrapped ? wrapper : value;

    if (!isObjectOrArray(doc)) return [key];
    record(doc);

    if (wrapped && "drawing" in doc) throw declined;

    if (
      !Array.isArray(field(doc, "layers")) ||
      !Array.isArray(field(doc, "entities")) ||
      !isString(field(doc, "units"))
    )
      return [key];

    if (wrapped) {
      for (const property of ["images", "underlays", "xrefs"]) {
        const part = field(value, property);

        if (part !== undefined && !isObjectOrArray(part)) return [key];
      }
    }

    const nested = wrapped ? field(value, "xrefs") : undefined;
    const id = model(doc);

    const slot = slots.push({ id, preview: top && offered.preview.has(key) }) - 1;

    return [key, id, id, nested === undefined ? 0 : group(nested), slot];
  }

  model(drawing);
  group(offered.supplied);

  for (const current of sources) {
    const files = [];

    for (const [key, value] of project.entries(current))
      files.push(entry(key, value, current === offered.supplied));
    maps.push(files);
  }

  const { declarations, edges } = ask({
    op: "tree",
    lists: models.map((m) => m.refs),
    blocks: models.map((m) => m.blocks),
    maps,
  });

  // An integer-like name moves ahead of the other names when the worker
  // enumerates drawnXrefs' returned object. Keep that order at every level.
  const tables = declarations.map(
    (indices, id) => new Map(indices.map((i) => [models[id].refs[i][0], models[id].original[i]])),
  );

  const root = { id: 0, children: Object.create(null) };
  const positions = [root];

  for (const [parent, slot, key] of edges) {
    const owner = positions[parent];
    const xref = owner && tables[owner.id].get(key);

    if (!xref) {
      positions.push(undefined);
      continue;
    }

    const { id, preview } = slots[slot];

    const node = {
      id,
      xref,
      name: key,
      drawing: models[id].drawing,
      preview,
      children: Object.create(null),
    };

    owner.children[key] = node;
    positions.push(node);
  }

  return root.children;
}

function materialize(library, children, linted) {
  const out = new Map();

  for (const { xref, name, drawing, preview, children: below } of Object.values(children)) {
    if (!linted.has(drawing))
      linted.set(
        drawing,
        library.lint(drawing).filter((d) => d.severity === "error"),
      );
    const errors = linted.get(drawing);
    const nested = errors.length ? new Map() : materialize(library, below, linted);
    out.set(xref, { name, drawing, preview, errors, nested });
  }

  return out;
}

function problems(ask, project, given, prefix) {
  const chain = [...project.items(prefix)].map(name);
  const rows = [];
  const originals = [];
  let chars = limit;

  function visit(map, depth) {
    if (
      depth > 16 ||
      !isObjectOrArray(map) ||
      isProxy(map) ||
      Object.getPrototypeOf(map) !== Map.prototype ||
      Reflect.ownKeys(map).length
    )
      throw declined;

    for (const [xref, g] of Map.prototype.entries.call(map)) {
      project.charge(1);
      record(xref);
      record(g);
      const messages = [];

      for (const error of project.items(field(g, "errors"))) {
        record(error);
        const message = field(error, "message");

        if (!isString(message) || (chars -= message.length) < 0) throw declined;
        messages.push(message);
        originals.push({
          rule: field(error, "rule"),
          severity: field(error, "severity"),
          id: field(error, "id"),
          call: field(error, "call"),
        });
      }

      const preview = field(g, "preview");

      if (preview !== true && preview !== false) throw declined;
      rows.push([depth, name(field(xref, "name")), preview, messages]);
      visit(field(g, "nested"), depth + 1);
    }
  }

  visit(given, 0);

  if (!originals.length) return [];
  const formatted = ask({ op: "errors", chain, rows });

  if (formatted.length !== originals.length) throw declined;

  return formatted.map(([xref, message], i) => {
    const { rule, severity, id, call } = originals[i];
    const result = { rule, severity, message, xref };

    if (id !== undefined) result.id = id;

    if (call !== undefined) result.call = call;

    return result;
  });
}

export function cliGivenAPI(call) {
  function ask(request) {
    const input = plainBytes(request, limit);

    if (!input) throw declined;

    const bytes = requestBytes(
      call,
      "tsdraft_cli_given",
      input,
      Math.min(1 << 20, 1024 + input.length),
      limit,
    );

    if (!bytes) throw declined;

    return JSON.parse(decoder.decode(bytes));
  }

  function guard(fn) {
    return (...args) => {
      const fallback = args.pop();

      if (isProxy) {
        try {
          return fn(...args);
        } catch (error) {
          if (error !== declined) throw error;
        }
      }

      return fallback(...args);
    };
  }

  return {
    exportedXrefs: guard(
      (_library, drawing, referenced) =>
        offers(ask, projection(), drawing, referenced, []).supplied,
    ),
    givenDrawings: guard((library, drawing, referenced, previews) => {
      if (!library.drawnXrefs) throw declined;
      const project = projection();
      const offered = offers(ask, project, drawing, referenced, previews);

      if (!Object.keys(offered.supplied).length) return new Map();
      // Never retry an operation after calling the user's library.
      const children = tree(ask, project, drawing, offered);

      return materialize(library, children, new Map());
    }),
    givenErrors: guard((given, chain) => problems(ask, projection(), given, chain)),
  };
}
