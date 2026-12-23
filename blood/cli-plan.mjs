// Keep the live reads and the projection callback in the worker. The plan
// needs insert keys, limit counters and handles, never the entities' geometry.
import { isObjectOrArray, isString } from "../src/guards.ts";
import { isProxy, plainBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const limit = 16 << 20;
const decoder = new TextDecoder("utf-8", { fatal: true });
const declined = Symbol("CLI plan fallback");

function field(object, key) {
  if (!isObjectOrArray(object) || isProxy?.(object)) throw declined;
  const desc = Object.getOwnPropertyDescriptor(object, key);

  if (!desc) {
    if (key in object) throw declined;

    return;
  }

  if (!("value" in desc)) throw declined;

  return desc.value;
}

// Bound the projection itself, including repeated occurrences of shared
// lists and strings, before producing a snapshot for the ABI.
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
      Object.hasOwn(list, "some") ||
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

function reach(library, read, incoming) {
  const { items, text } = projection();
  const keys = new Map();

  function key(value) {
    const name = text(value);

    if (!keys.has(name)) keys.set(name, text(library.layerKey(name)));

    return keys.get(name);
  }

  function inserts(list, out) {
    for (const e of items(list)) {
      if (field(e, "kind") === "insert") out.push(key(field(e, "block")));
    }
  }

  const blocks = [];
  const model = [];
  const paper = [];

  for (const b of items(field(read, "blocks"))) {
    const row = { key: key(field(b, "name")), inserts: [] };

    inserts(field(b, "entities"), row.inserts);
    blocks.push(row);
  }

  inserts(field(field(read, "model"), "entities") ?? [], model);

  if (!incoming) {
    for (const layout of items(field(read, "layouts")))
      inserts(field(layout, "entities") ?? [], paper);
  }

  return { Reach: { blocks, model, paper } };
}

function hint(read, most, all) {
  const { items, text } = projection();
  const model = field(read, "model");
  const partial = all || field(read, "only") !== undefined;
  const other = partial ? undefined : field(model, "other");
  const count = other == null ? 0 : (field(other, "past the limit") ?? 0);
  const blocks = [];
  const uses = [];
  const layouts = all ? null : [];

  function collect(space) {
    for (const e of items(field(space, "entities") ?? [])) {
      const insert = field(e, "kind") === "insert";
      const key = field(e, insert ? "block" : "blockHandle");

      if (isString(key)) uses.push({ insert, key: text(key) });
    }
  }

  if (partial) {
    for (const b of items(field(read, "blocks"))) {
      const handle = field(b, "handle");

      if (!isString(handle)) continue;
      blocks.push({
        name: text(field(b, "name")),
        handle: text(handle),
        count: field(field(b, "other"), "past the limit") ?? 0,
      });
    }

    // With no truncated definitions there is no need to project any
    // entities, even on a large complete drawing.
    if (blocks.some((block) => block.count !== 0)) {
      collect(model);

      for (const layout of items(field(read, "layouts"))) {
        layouts?.push(text(field(layout, "name")));
        collect(layout);
      }
    }
  }

  return { Hint: { partial, count, blocks, uses, most, layouts } };
}

function decideInput(make) {
  try {
    return make();
  } catch (error) {
    if (error !== declined) throw error;
  }
}

export function cliPlanAPI(call) {
  function decide(request) {
    if (!request) return;
    const input = plainBytes(request, limit);

    if (!input) return;
    const bytes = requestBytes(call, "tsdraft_cli_plan", input, 4096, 4 * limit);

    if (bytes) return JSON.parse(decoder.decode(bytes));
  }

  function together(a, b, most, reference) {
    const whole = a === undefined || b === undefined;

    const result = decide({
      Join: {
        whole,
        empty: a === null,
        a: whole ? [] : (a ?? []),
        b: whole ? [] : (b ?? []),
        limit: most,
      },
    });

    if (!result) return reference(a, b, most);

    if (result === "whole") return;

    if (result === "first") return a;

    if (result === "second") return b;

    if (result.extra) return [...a, ...result.extra.map((i) => b[i])];

    return result.areas;
  }

  function xrefParts(library, read, incoming, reference, join) {
    const result = decide(decideInput(() => reach(library, read, incoming)));

    if (!result) return reference(library, read, incoming);
    const whole = new Set(result.whole);

    return (xref) => {
      if (whole.has(library.layerKey(xref))) return;

      const areas = incoming
        ? library.xrefAreas(read, incoming, xref)
        : read.layouts.flatMap((layout) => library.xrefAreas(read, layout.name, xref));

      return together(null, areas, library.MOST_WINDOWS, join);
    };
  }

  function pastBlocks(read, reference) {
    const result = decide(decideInput(() => hint(read, 500000, true)));

    return result === undefined ? reference(read) : result.blocks;
  }

  function sheetHint(read, most, reference) {
    const result = decide(decideInput(() => hint(read, most, false)));

    if (result === undefined) return reference(read, most);

    return result === "skip" ? undefined : result;
  }

  function reserve(folder, name, layout, taken) {
    if (
      !isString(name) ||
      !isString(layout) ||
      !isString(folder) ||
      name.length + layout.length + folder.length > limit ||
      !isObjectOrArray(taken) ||
      isProxy?.(taken) ||
      Object.getPrototypeOf(taken) !== Set.prototype ||
      Reflect.ownKeys(taken).length
    )
      return;

    // The usual case needs no copy of the directory. Only resolve a suffix
    // when the candidate is occupied. Unicode path casing belongs to JS.
    const prefix = (folder + name + ".layout-").toLowerCase();
    const base = decide({ Stem: { name, layout, prefix, taken: [] } });

    if (!base) return;
    let stem = base.stem;

    if (taken.has((folder + stem).toLowerCase())) {
      if (taken.size > 50000) return;
      const answer = decide({ Stem: { name, layout, prefix, taken: [...taken] } });

      if (!answer) return;
      stem = answer.stem;
    }

    taken.add((folder + stem).toLowerCase());

    return stem;
  }

  function sheetStem(folder, name, layout, taken, reference) {
    const result = isString(folder) ? reserve(folder + "/", name, layout, taken) : undefined;

    return result ?? reference(folder, name, layout, taken);
  }

  function layoutFile(name, layout, taken, reference) {
    return reserve("", name, layout, taken) ?? reference(name, layout, taken);
  }

  function pictureTwin(own, stem, others, reference) {
    const input = decideInput(() => {
      const { items, text } = projection();
      const names = [];

      for (const other of items(others)) {
        // A Greek final sigma can lowercase differently before and after
        // stripping the extension. Leave that case to the host path code.
        if (/[\\/Σ]/u.test(text(other))) throw declined;
        names.push(other.toLowerCase());
      }

      return { Twin: { own: text(own), stem: text(stem).toLowerCase(), others: names } };
    });

    const result = decide(input);

    return result === undefined ? reference(own, stem, others) : result.twin;
  }

  return { together, xrefParts, pastBlocks, sheetHint, sheetStem, layoutFile, pictureTwin };
}
