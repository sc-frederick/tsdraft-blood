// The host retains box identity, filesystem resolution and the original
// Map. Project only fields needed to decide which appearances to report.
import { isObjectOrArray, isString } from "../src/guards.ts";
import { isProxy, plainBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const declined = Symbol("workbook fallback");
const mb = 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

function property(object, key) {
  if (!isObjectOrArray(object) || isProxy?.(object)) throw declined;
  const field = Object.getOwnPropertyDescriptor(object, key);

  if (field && "value" in field) return field.value;

  if (field || key in object) throw declined;
}

function list(items, maximum) {
  if (
    isProxy?.(items) ||
    !Array.isArray(items) ||
    Object.getPrototypeOf(items) !== Array.prototype ||
    items.length > maximum ||
    ["some", "at", Symbol.iterator].some((key) => Object.hasOwn(items, key))
  )
    throw declined;

  return items;
}

function kind(entity) {
  const object = property(entity, "object");

  return object == null ? "" : (property(object, "kind") ?? "");
}

function kinds(read) {
  const pairs = [];

  function space(owner, required = false) {
    const entities = property(owner, "entities");

    if (entities == null && !required) return;
    list(entities, 500000 - pairs.length / 2);

    for (let i = 0; i < entities.length; i++) {
      const entity = property(entities, i);
      pairs.push(property(entity, "kind") ?? "", kind(entity));
    }
  }

  space(property(read, "model"));

  for (const key of ["layouts", "blocks"]) {
    const spaces = list(property(read, key), 100000);

    for (let i = 0; i < spaces.length; i++) space(property(spaces, i), key === "blocks");
  }

  return pairs;
}

function entries(found) {
  if (
    !found ||
    isProxy?.(found) ||
    Object.getPrototypeOf(found) !== Map.prototype ||
    [Symbol.iterator, "get", "size"].some((key) => Object.hasOwn(found, key))
  )
    throw declined;

  try {
    if (found.size > 100000) throw declined;

    return [...found];
  } catch {
    throw declined;
  }
}

function run(call, request, svg = "") {
  if (!isString(svg) || svg.length > 32 * mb || !svg.isWellFormed()) throw declined;
  const json = plainBytes(request, 16 * mb);

  if (!json) throw declined;
  const picture = encoder.encode(svg);

  if (picture.length > 32 * mb) throw declined;
  const input = new Uint8Array(4 + json.length + picture.length);
  new DataView(input.buffer).setUint32(0, json.length, true);
  input.set(json, 4);
  input.set(picture, 4 + json.length);

  const bytes = requestBytes(
    call,
    "tsdraft_cli_workbook",
    input,
    Math.min(input.length + 128, 65536),
    32 * mb + 4096,
  );

  if (!bytes) throw declined;
  const text = decoder.decode(bytes);

  if (text.startsWith("crop:")) return text.slice(5);
  const result = JSON.parse(text);

  if (result.problem) throw new Error(result.problem);

  return result;
}

function views(call, file, found, shown) {
  if (!shown) return run(call, { op: "views" });

  if (!isString(file)) throw declined;
  const paths = entries(found);
  const items = list(property(shown, "entities"), 100000);
  const entities = [];

  for (let i = 0; i < items.length; i++) {
    const e = property(items, i);
    const xrefs = property(e, "xrefs");
    const handle = property(e, "handle") ?? "";

    if (!isString(handle)) throw declined;
    entities.push({
      object: kind(e),
      handle,
      xrefs: xrefs === undefined ? null : list(xrefs, 100000),
    });
  }

  const data = run(call, {
    op: "views",
    file,
    found: paths,
    shown: { entities, capped: property(shown, "capped") },
  });

  return {
    views: data.views.map(([index, holder]) => {
      const e = items[index];
      const object = property(e, "object");
      const viewport = property(e, "viewport");
      const source = property(object, "source");

      return {
        file: holder === 0 ? file : paths[holder - 1][1],
        handle: e.handle,
        box: property(e, "box"),
        ...(viewport !== undefined && { viewport }),
        linked: property(object, "linked"),
        ...(source !== undefined && { source }),
      };
    }),
    incomplete: data.incomplete,
  };
}

function adapt(fn) {
  return (...args) => {
    const reference = args[fn.length];

    try {
      return fn(...args);
    } catch (error) {
      if (error !== declined) throw error;

      if (!reference) throw new TypeError("Unsupported workbook request");

      return reference(...args.slice(0, fn.length));
    }
  };
}

export function cliWorkbookAPI(call) {
  return {
    hasWorkbook: adapt((read) => run(call, { op: "has", kinds: kinds(read) }).has),
    workbookViews: adapt((file, found, shown) => views(call, file, found, shown)),
    workbookCrop: adapt((svg, frame) => {
      const handle = property(frame, "handle");

      if (!isString(handle)) throw declined;

      return run(call, { op: "crop", box: property(frame, "box"), handle }, svg);
    }),
    workbookKey(frame, realPath, reference) {
      try {
        const file = property(frame, "file");
        const handle = property(frame, "handle");

        if (!isString(file) || !isString(handle)) throw declined;

        return run(call, { op: "key", file: realPath(file), handle }).key;
      } catch (error) {
        if (error !== declined) throw error;

        if (!reference) throw new TypeError("Unsupported workbook key");

        return reference(frame);
      }
    },
  };
}
