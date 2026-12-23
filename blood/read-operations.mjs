import { base64, base64Length } from "../src/raster.ts";
import { fileOutsideText } from "../src/dimensions.ts";
import { statementCall } from "../src/edit/model.ts";
import { isFunction, isPlainRecord, isString } from "../src/guards.ts";
import { drawingBytes, isProxy, plainBytes, readBytes, readGuardBytes } from "./dwg-snapshot.mjs";
import { outputBytes } from "./export-model.mjs";
import { editInk } from "./edit-ink.mjs";
import { readSource } from "./imported.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();
const max = 64 * 1024 * 1024;
const plans = 16 * 1024 * 1024;
const notes = encoder.encode('{"format":"callouts"}');
const rules = encoder.encode('{"format":"lint-edit"}');

function text(value, limit = max) {
  if (!isString(value)) throw new TypeError("Expected JSON text");

  if (value.length && value.length <= limit && value.isWellFormed()) return value;
}

// A nested file can carry non-JSON style metrics like the host. The
// enclosing snapshot already ruled out getters, proxies and cycles.
function calloutRefs(xrefs, reference, budget = { left: 256 }, depth = 0) {
  if (xrefs === undefined) return true;

  if (depth >= 16 || !isPlainRecord(xrefs)) return false;

  for (const entry of Object.values(xrefs)) {
    if (--budget.left < 0 || !entry || !readSource(entry.read ?? entry, reference)) return false;

    if (entry.read && !calloutRefs(entry.xrefs, reference, budget, depth + 1)) return false;
  }

  return true;
}

// Builder views have a paper() method. The search redeclares the view
// by id and scale and returns the original one on a placed leader.
// A hole, like null, has no id and gets its own bad-input result.
function calloutBytes(list) {
  const direct = plainBytes(list, max);

  if (direct || !isProxy || isProxy(list) || !Array.isArray(list)) return direct;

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
      if (scales.has(id) && scales.get(id) !== scale) return;
      scales.set(id, scale);
      copy.push({ ...note, view: { id, scale } });
    }
  }

  if (Reflect.ownKeys(list).length !== slots + 1) return;

  return plainBytes(copy, max);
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
      format === "callouts" ? notes : rules,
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
      const config = readBytes(options, true, stats);

      if (
        config &&
        (!stats.omitted || (options?.xrefs && plainBytes({ ...options, xrefs: {} }, max))) &&
        (!options?.drawing || drawingBytes(options.drawing)) &&
        calloutRefs(options?.xrefs, reference)
      ) {
        const result = action(
          "callouts",
          readSource(read, reference),
          calloutBytes(callouts),
          config,
        );

        if (result) return linkPlacements(result, callouts);
      }

      return reference.placeCallouts(read, callouts, options);
    },
    lintEditJSON(edit, read) {
      return (
        action("lint-edit", text(read), text(edit, plans)) ??
        reference.lintEdit(JSON.parse(edit), JSON.parse(read))
      );
    },
    lintEdit(edit, read, options) {
      const { data, ink } = lintSource(read, reference);
      const config = lintOptions(options, ink);

      if (config) {
        const result = action("lint-edit", data, plainBytes(edit, plans), config);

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
