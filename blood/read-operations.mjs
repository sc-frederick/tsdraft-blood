import { base64, base64Length } from "../src/raster.ts";
import { fileOutsideText } from "../src/dimensions.ts";
import { statementCall } from "../src/edit/model.ts";
import { layerKey } from "../src/layers.ts";
import { XREF_DEPTH } from "../src/rules.ts";
import { isFunction, isNumber, isPlainRecord, isString } from "../src/guards.ts";
import {
  drawingBytes,
  editPathBytes,
  isProxy,
  plainBytes,
  readBytes,
  readGuardBytes,
} from "./dwg-snapshot.mjs";
import { outputBytes } from "./export-model.mjs";
import { editInk } from "./edit-ink.mjs";
import { readSource } from "./imported.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();
const max = 64 * 1024 * 1024;
const plans = 16 * 1024 * 1024;
const notes = encoder.encode('{"format":"callouts"}');
const rules = encoder.encode('{"format":"lint-edit"}');
const liveRules = encoder.encode('{"format":"lint-edit","live":true}');

function text(value) {
  if (!isString(value)) throw new TypeError("Expected JSON text");

  if (value.length && value.length <= max && value.isWellFormed()) return value;
}

// A nested file can carry non-JSON style metrics like the host. The
// enclosing snapshot already ruled out getters, proxies and cycles.
function calloutRefs(xrefs, reference, budget = { left: 256 }, depth = 0) {
  if (xrefs === undefined) return true;

  if (depth >= XREF_DEPTH || !isPlainRecord(xrefs)) return false;

  for (const entry of Object.values(xrefs)) {
    if (--budget.left < 0 || !entry || !readSource(entry.read ?? entry, reference)) return false;

    if (entry.read && !calloutRefs(entry.xrefs, reference, budget, depth + 1)) return false;
  }

  return true;
}

// A command can give every attachment the very same dictionary. Unroll
// only listed references. A back edge is present (so it isn't missing)
// but draws nothing inside an attachment, exactly like a nested overlay.
function calloutTree(host, options, reference) {
  if (!isProxy || isProxy(options) || !isPlainRecord(options) || !Object.hasOwn(options, "xrefs"))
    return;
  const library = options.xrefs;

  if (isProxy(library) || !isPlainRecord(library) || !plainBytes({ ...options, xrefs: {} }, max))
    return;
  const entries = Object.entries(library);

  if (!entries.length || entries.length > 256) return;
  const given = new Map();
  let left = max;
  let remaining = 256;

  for (const [name, item] of entries) {
    if (
      name.length > 2049 ||
      isProxy(item) ||
      !isPlainRecord(item) ||
      !Object.hasOwn(item, "xrefs") ||
      item.xrefs !== library ||
      Object.keys(item).length !== 2 ||
      !Object.hasOwn(item, "read")
    )
      return;
    const bytes = readSource(item.read, reference);
    const key = layerKey(name);

    if (!bytes || given.has(key) || (left -= bytes.length) < 0) return;
    given.set(key, { name, item, size: bytes.length });
  }

  const open = new Set();
  let budget = max;

  function visit(read, depth) {
    if (!Array.isArray(read.xrefs) || read.xrefs.length > 256) return;
    const xrefs = Object.create(null);
    const rows = [];

    for (const row of read.xrefs) {
      if (!isString(row?.name) || row.name.length > 2049) return;
      const match = given.get(layerKey(row.name));

      if (!match || (depth && row.overlay)) {
        rows.push(row);
        continue;
      }

      const { name, item, size } = match;

      if (open.has(item)) {
        rows.push({ ...row, overlay: true });
        continue;
      }

      if (depth >= XREF_DEPTH || --remaining < 0 || (budget -= size) < 0) return;
      open.add(item);
      const child = visit(item.read, depth + 1);
      open.delete(item);

      if (!child) return;
      xrefs[name] = child;
      rows.push(row);
    }

    return { read: { ...read, xrefs: rows }, ...(Object.keys(xrefs).length && { xrefs }) };
  }

  const tree = visit(host, 0);

  if (tree) return { ...options, xrefs: tree.xrefs };
}

// Builder views have a paper() method. The search redeclares the view
// by id and scale and returns the original one on a placed leader.
// A hole, like null, has no id and gets its own bad-input result.
export function calloutList(list, context) {
  if (!isProxy || isProxy(list) || !Array.isArray(list)) return;

  if (Object.getPrototypeOf(list) !== Array.prototype || list.length > 1000) return;
  const scales = new Map();
  let slots = 0;
  const copy = [];

  for (let i = 0; i < list.length; i++) {
    const field = Object.getOwnPropertyDescriptor(list, i);

    if (!field) {
      if (i in list) return;
      copy.push(null);
      continue;
    }

    if (!field.enumerable || !("value" in field)) return;
    slots++;
    const note = field.value;

    if (note === null) {
      copy.push(null);
      continue;
    }

    if (isProxy(note) || !isPlainRecord(note)) return;
    const view = Object.getOwnPropertyDescriptor(note, "view")?.value;

    if (view === undefined) copy.push(note);
    else {
      if (isProxy(view) || !isPlainRecord(view)) return;

      if (!Object.hasOwn(view, "paper") || !isFunction(view.paper)) return;

      if (!Object.hasOwn(view, "id") || !Object.hasOwn(view, "scale")) return;
      const { id, scale } = view;

      if (!isString(id) || !isString(scale)) return;

      // The builder reuses its first declaration for a given id.
      if (!context && scales.has(id) && scales.get(id) !== scale) return;
      scales.set(id, scale);
      // A caller's builder checks the identity even when the id matches.
      copy.push({ ...note, view: context && !context.declared(view) ? { id } : { id, scale } });
    }
  }

  if (Reflect.ownKeys(list).length !== slots + 1) return;

  return copy;
}

function calloutBytes(list) {
  const direct = plainBytes(list, max);

  if (direct) return direct;
  const copy = calloutList(list);

  if (!copy) return;
  const stats = {};
  const bytes = drawingBytes(copy, { limit: max, liveLint: true, stats });

  if (!bytes || !stats.exceptional) return bytes;
  // Only the fields that reject a non-finite number, and missing lines
  // which fail the string check, admit the live validator's encoding.
  let count = 0;

  for (const note of copy) {
    if (!note) continue;

    for (const key of ["width", "textHeight", "arrowSize", "landing", "gap", "within"]) {
      if (isNumber(note[key]) && !Number.isFinite(note[key])) count++;
    }

    if (Array.isArray(note.text) && note.text.length <= 64) {
      for (let i = 0; i < note.text.length; i++) {
        if (note.text[i] === undefined) count++;
      }
    }
  }

  if (count === stats.exceptional) return bytes;
}

function linkPlacements(placements, list) {
  for (const [i, { leader, path }] of placements.entries()) {
    if (!leader) continue;

    if (leader.view !== undefined) leader.view = list[i].view;

    // The path and the leader share the actual tip, bends and connection.
    const shaft = Array.isArray(leader.to[0]) ? leader.to[0] : [leader.to];

    for (const [j, point] of shaft.entries()) path[j] = point;
    path[shaft.length] = leader.at;
  }

  return placements;
}

// Copy just the bytes of each supplied view. A shadowed method or range
// can run caller code, so leave it to the reference function untouched.
function lintTables(files) {
  if (!isProxy || isProxy(files) || !isPlainRecord(files)) return;
  const names = Object.keys(files);

  if (names.length > 16384) return;
  const result = Object.create(null);
  let left = 32 * 1024 * 1024;

  for (const name of names) {
    const file = files[name];

    if (!ArrayBuffer.isView(file)) return;
    const proto = Object.getPrototypeOf(file);

    if (proto !== Uint8Array.prototype && proto !== globalThis.Buffer?.prototype) return;

    for (const key of ["length", "buffer", "byteOffset", "byteLength", "subarray", "constructor"]) {
      if (Object.hasOwn(file, key)) return;
    }

    if (!(file.buffer instanceof ArrayBuffer)) return;
    // An oversized file is present but unreadable, like an empty override.
    const size = file.byteLength > 1048576 ? 0 : file.byteLength;
    left -= name.length + 6 + base64Length(size);

    if (left < 0) return;
    result[name] = base64(new Uint8Array(file.buffer, file.byteOffset, size));
  }

  return result;
}

// Carry the original styles' hidden measurements alongside this read.
// The read guard checks every key and descriptor without losing a
// dimension rule or treating an unknown undefined field as absent.
function lintSource(read, reference) {
  const data = readSource(read, reference);

  if (data) return { data };

  const guarded = isProxy && read && readGuardBytes(read);

  if (
    !guarded ||
    !Array.isArray(read.dimensionStyles) ||
    read.dimensionStyles.some((s) => fileOutsideText.has(s))
  )
    return {};

  const ink = editInk(read.textStyles);

  if (!ink?.length || reference.checkDrawingRead(read).length) return {};

  return { data: guarded, ink };
}

function lintOptions(options, ink) {
  if (options === undefined && !ink) return new Uint8Array();

  if (options === undefined) options = {};

  if (isProxy?.(options) || !isPlainRecord(options)) return;
  const out = {};

  for (const key of Object.keys(options)) {
    const value = options[key];

    if (value === undefined) continue;

    if (key === "plotStyleTables") {
      try {
        const tables = lintTables(value);

        if (!tables) return;
        out.plotStyleTables = tables;
      } catch {
        // A view can already be detached.
        return;
      }
    } else if (key === "format") {
      if (value !== "dxf" && value !== "dwg") return;
      out.format = value;
    } else if ((key === "most" || key === "maxPlotGray") && Number.isFinite(value)) {
      out[key] = value;
    } else return;
  }

  if (ink) out.textInk = ink;

  return drawingBytes(out, { limit: 32 * 1024 * 1024, dictionaries: true });
}

export function readOperations(call, reference) {
  function action(format, read, request, options) {
    if (!read || !request || (format === "callouts" && !options)) return;

    const data = outputBytes(
      call,
      read,
      options,
      { format },
      request,
      format === "callouts" ? notes : request[0] === 0 ? liveRules : rules,
    );

    if (data) return JSON.parse(decoder.decode(data));
  }

  return {
    placeCalloutsJSON(read, callouts, options) {
      return (
        action("callouts", text(read), text(callouts), text(options)) ??
        reference.placeCallouts(JSON.parse(read), JSON.parse(callouts), JSON.parse(options))
      );
    },
    placeCallouts(read, callouts, options) {
      const stats = {};
      const source = readSource(read, reference);
      let settings = options;
      let config = readBytes(settings, true, stats);

      if (source && !config) {
        settings = calloutTree(read, options, reference);

        if (settings) config = readBytes(settings, true, stats);
      }

      if (
        config &&
        (!stats.omitted || (settings?.xrefs && plainBytes({ ...settings, xrefs: {} }, max))) &&
        (!options?.drawing || drawingBytes(options.drawing)) &&
        calloutRefs(settings?.xrefs, reference)
      ) {
        const result = action("callouts", source, calloutBytes(callouts), config);

        if (result) return linkPlacements(result, callouts);
      }

      return reference.placeCallouts(read, callouts, options);
    },
    // TypeScript owns the checks of an edit and its preview. See owners.md.
    lintEditJSON(edit, read) {
      if (!isString(edit) || !isString(read)) throw new TypeError("Expected JSON text");

      return reference.lintEdit(JSON.parse(edit), JSON.parse(read));
    },
    editPreviewJSON(read, edit) {
      if (!isString(read) || !isString(edit)) throw new TypeError("Expected read and edit JSON");
      const original = JSON.parse(read);

      return reference.editPreview(original, JSON.parse(edit));
    },
    lintEdit(edit, read, options) {
      const { data, ink } = lintSource(read, reference);
      const config = lintOptions(options, ink);

      if (config) {
        const request = plainBytes(edit, plans) ?? editPathBytes(edit);
        const result = action("lint-edit", data, request, config);

        if (result) {
          for (const item of result) {
            if (item.statement === undefined) continue;
            const site = statementCall(edit, item.statement);

            if (site) item.call = site;
          }

          return result;
        }
      }

      return reference.lintEdit(edit, read, options);
    },
  };
}
