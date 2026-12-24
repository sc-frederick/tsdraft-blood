import { isFunction, isObjectOrArray, isPlainRecord, isString } from "../src/guards.ts";
import { base64, base64Length } from "../src/raster.ts";
import { isProxy, plainBytes } from "./dwg-snapshot.mjs";

const limit = 64 * 1024 * 1024;
const supported = new Set(["standard", "discipline", "version", "sheets", "shx", "xrefs"]);

// Aliases of one byte array share a parse and expansion budget. Two
// buffers of equal contents are still separate files for that purpose.
function library(files) {
  if (isProxy?.(files) || !isPlainRecord(files)) return;
  const keys = Object.keys(files);

  if (keys.length > 16384) return;
  const slots = new Map();
  const pairs = [];
  let left = limit;

  for (const [index, name] of keys.entries()) {
    const bytes = files[name];

    if ((left -= name.length + 4) < 0 || !name.isWellFormed()) return;

    if (slots.has(bytes)) {
      pairs.push([name, slots.get(bytes)]);
      continue;
    }

    if (isProxy?.(bytes) || !ArrayBuffer.isView(bytes)) return;
    const proto = Object.getPrototypeOf(bytes);

    if (proto !== Uint8Array.prototype && proto !== globalThis.Buffer?.prototype) return;

    if (!(bytes instanceof Uint8Array)) return;

    if (
      ["buffer", "byteLength", "byteOffset", "length", "subarray"].some((key) =>
        Object.hasOwn(bytes, key),
      )
    )
      return;

    if ((left -= base64Length(bytes.byteLength)) < 0) return;
    slots.set(bytes, index);
    pairs.push([name, base64(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))]);
  }

  return Object.fromEntries(pairs);
}

// Check only after plainBytes has verified every descriptor and bounded the
// expanded tree. Referencing a drawing already on this path is observable
// by identity and cannot be preserved by ordinary JSON.
function repeatsAncestor(files, path) {
  if (!isObjectOrArray(files)) return false;

  for (const value of Object.values(files)) {
    if (!isObjectOrArray(value)) continue;
    const wrapped = Object.hasOwn(value, "drawing");
    const drawing = wrapped ? value.drawing : value;

    if (!isObjectOrArray(drawing)) continue;

    if (path.has(drawing)) return true;

    if (!wrapped || !Object.hasOwn(value, "xrefs")) continue;
    path.add(drawing);

    if (repeatsAncestor(value.xrefs, path)) return true;
    path.delete(drawing);
  }

  return false;
}

// In live calls two otherwise identical drawings may be different objects.
// Annotate a private snapshot only where JSON would erase that distinction.
// The root has identity zero. Blood decides which paths actually reach it.
function withIdentities(context, files, root) {
  const copy = JSON.parse(new TextDecoder().decode(context));
  const ids = new Map([[root, 0]]);

  function label(given, target) {
    if (!isObjectOrArray(given)) return;

    for (const [key, value] of Object.entries(given)) {
      if (!isObjectOrArray(value) || Array.isArray(value)) continue;
      const wrapped = Object.hasOwn(value, "drawing");
      const drawing = wrapped ? value.drawing : value;

      if (!isObjectOrArray(drawing)) continue;

      if (!ids.has(drawing)) ids.set(drawing, ids.size);
      target[key].xrefIdentity = ids.get(drawing);

      if (wrapped && Object.hasOwn(value, "xrefs")) label(value.xrefs, target[key].xrefs);
    }
  }

  label(files, copy.xrefs);
  copy.identities = true;

  return plainBytes(copy, limit);
}

// A supplied { drawing, xrefs } wrapper can point back to itself through
// another file. Preserve its drawing identity, but stop copying at that edge.
// Blood checks overlay, shape, ancestry and depth before entering its xrefs.
// Refuse other cycles and shared maps instead of expanding a graph of aliases.
function finiteReferences(files) {
  const maps = new Set();
  const active = new Set();
  let remaining = 4096;
  let cycle = false;

  function copy(map) {
    if (active.size > 16 || maps.has(map) || isProxy(map) || !isPlainRecord(map)) return;
    maps.add(map);
    const entries = Object.entries(map);

    if ((remaining -= entries.length) < 0) return;

    for (const entry of entries) {
      const value = entry[1];

      if (isProxy(value) || !isPlainRecord(value)) return;

      if ((remaining -= Object.keys(value).length) < 0) return;

      if (!Object.hasOwn(value, "drawing") || !Object.hasOwn(value, "xrefs")) continue;

      if (active.has(value)) {
        if (isProxy(value.drawing) || !isPlainRecord(value.drawing)) return;
        cycle = true;
        entry[1] = { ...value, xrefs: {} };
        continue;
      }

      active.add(value);
      const nested = copy(value.xrefs);
      active.delete(value);

      if (!nested) return;
      entry[1] = { ...value, xrefs: nested };
    }

    return Object.fromEntries(entries);
  }

  const result = copy(files);

  if (cycle) return result;
}

// The snapshot writes a shared list again each time a reference holds it, while
// the host reads it once. Leave a map that mostly repeats long lists to the host.
function repeatsLists(files) {
  if (!isProxy || isProxy(files) || !isPlainRecord(files)) return false;
  const seen = new Set();
  let repeated = 0;

  for (const given of Object.values(files)) {
    if (isProxy(given) || !isPlainRecord(given)) continue;
    const drawing = Object.hasOwn(given, "drawing") ? given.drawing : given;

    if (isProxy(drawing) || !isPlainRecord(drawing)) continue;

    for (const list of Object.values(drawing)) {
      if (isProxy(list) || !Array.isArray(list) || list.length < 64) continue;

      if (!seen.has(list)) seen.add(list);
      else if ((repeated += list.length) > 262144) return true;
    }
  }

  return false;
}

export function lintContext(options, drawing) {
  // Any other value without fields asks for nothing either.
  if (!isObjectOrArray(options) && !isFunction(options)) return {};

  try {
    if (isProxy?.(options) || !isPlainRecord(options)) return;

    for (const key of supported) if (key in options && !Object.hasOwn(options, key)) return;
    const { standard, version, xrefs, shx, sheets } = options;
    // Without a standard there are no discipline-specific rules.
    const discipline = standard === undefined ? undefined : options.discipline;

    if (version !== undefined && version !== "R12" && version !== "R2018") return;

    if (
      discipline !== undefined &&
      (!isString(discipline) || !discipline.isWellFormed() || discipline.length > 65536)
    )
      return;
    const settings = { standard, discipline, version };

    if (xrefs === undefined && shx === undefined && sheets === undefined) return settings;
    const data = {};

    if (sheets !== undefined) data.sheets = sheets;

    if (xrefs !== undefined) {
      if (repeatsLists(xrefs)) return;

      // The loader builds dictionaries without a prototype. Copy only the
      // outer map, after verifying every property is a plain data property.
      // Keep the actual drawings for the ancestry comparison below.
      if (
        isProxy &&
        !isProxy(xrefs) &&
        isObjectOrArray(xrefs) &&
        Object.getPrototypeOf(xrefs) === null
      ) {
        if (!isPlainRecord(xrefs) || Object.keys(xrefs).length > 16384) return;
        data.xrefs = { ...xrefs };
      } else data.xrefs = xrefs;
    }

    if (shx !== undefined) {
      const records = library(shx);

      if (!records) return;
      data.shx = records;
    }

    let context = plainBytes(data, limit);

    if (!context && isProxy && xrefs !== undefined) {
      const files = finiteReferences(xrefs);

      if (!files) return;
      data.xrefs = files;
      context = plainBytes(data, limit);
    }

    if (!context) return;

    if (repeatsAncestor(data.xrefs, new Set([drawing]))) {
      context = withIdentities(context, data.xrefs, drawing);

      if (!context) return;
    }

    return { ...settings, context };
  } catch {
    // A detached buffer or an exotic option stays on the original path.
  }
}
