// One dispatch per document for ordinary data. Never call user code to
// produce a snapshot. On refusal the caller has the original live drawing,
// including its callbacks and any fields that don't travel in JSON.
import { isBoolean, isFunction, isObjectOrArray, isPlainRecord, isString } from "../src/guards.ts";
import { base64, base64Length } from "../src/raster.ts";
import { drawingBytes, xrefBytes, isProxy } from "./dwg-snapshot.mjs";
import { sheetSnapshots } from "./live-pdf.mjs";
import { liveView, mediaSnapshot } from "./live-svg.mjs";
import { outputBytes } from "./export-model.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const settingsLimit = 2 * 1024 * 1024;
const libraryLimit = 64 * 1024 * 1024;

const svgFields = new Set([
  "background",
  "ink",
  "margin",
  "strokeWidth",
  "layout",
  "view",
  "drawNoPlot",
  "plotTransparency",
  "xrefs",
  "images",
  "underlays",
  "shx",
]);

const pdfFields = new Set([
  "layouts",
  "title",
  "plotTransparency",
  "deflate",
  "missing",
  "xrefs",
  "images",
  "underlays",
  "fonts",
  "shx",
]);

const unread = Symbol();
const xrefFields = new Set(["drawing", "xrefs", "images", "underlays"]);

function fileRecords({ images, underlays, fonts, shx }, budget = { left: libraryLimit, count: 0 }) {
  // Change only our private copies, and only when an identity repeats.
  // Keep the bytes in both slots so no tag can redirect a file lookup.
  function remember(known, key, files, name) {
    const first = known.get(key);

    if (!first) {
      known.set(key, { files, name });

      return;
    }

    if (!budget.live) throw unread;

    if (first.id === undefined) {
      first.id = budget.next++;
      first.files[first.name] = [first.id, first.files[first.name]];
    }

    files[name] = [first.id, files[name]];
  }

  function copy(map, convert, media = false) {
    if (map === undefined || (media && budget.allowMissingMap && !isObjectOrArray(map))) return;

    if (isProxy?.(map) || !isPlainRecord(map)) throw unread;
    const result = [];

    for (const [name, file] of Object.entries(map)) {
      if (++budget.count > 16384 || !name.isWellFormed() || (budget.left -= name.length + 3) < 0)
        throw unread;

      // Raster lookups use an own Uint8Array value. A primitive
      // placeholder in a live file map is exactly a missing entry.
      if (media && budget.live && !isObjectOrArray(file) && !isFunction(file)) continue;
      result.push([name, convert(file)]);
    }

    return Object.fromEntries(result);
  }

  function encode(file) {
    // The renderer may never use a supplied asset. Reading a shadowed
    // byte range here would invoke user code before the fallback.
    if (!ArrayBuffer.isView(file)) throw unread;
    const proto = Object.getPrototypeOf(file);

    if (proto !== Uint8Array.prototype && proto !== globalThis.Buffer?.prototype) throw unread;

    for (const key of ["buffer", "byteOffset", "byteLength", "length"]) {
      if (Object.hasOwn(file, key)) throw unread;
    }

    if ((budget.left -= base64Length(file.byteLength)) < 0) throw unread;

    return base64(new Uint8Array(file.buffer, file.byteOffset, file.byteLength));
  }

  const known = new Map();
  let index = 0;

  function glyphs(file) {
    const i = index++;

    if (known.has(file)) return known.get(file);
    known.set(file, i);

    return encode(file);
  }

  function pages(map) {
    const files = copy(map, encode, true);

    if (files && budget.pageBytes) {
      for (const name of Object.keys(files)) remember(budget.pageBytes, map[name], files, name);
    }

    return files;
  }

  const pictures = copy(images, encode, true);

  if (pictures && budget.imageMaps) {
    let paths = budget.imageMaps.get(images);

    if (!paths) budget.imageMaps.set(images, (paths = new Map()));

    for (const path of Object.keys(pictures)) remember(paths, path, pictures, path);
  }

  return {
    images: pictures,
    fonts: copy(fonts, encode),
    underlays: copy(underlays, pages, true),
    shx: copy(shx, glyphs),
  };
}

export function fileMap(files, budget) {
  const raw = JSON.stringify(fileRecords(files, budget));

  if (raw.length > libraryLimit) throw unread;

  return raw;
}

// A live xref may carry raster bytes next to its drawing. Encode only
// those maps and leave the drawing itself for xrefBytes, including its
// checks for hidden font metrics and accessors. Keep a single budget even
// when the same nested library occurs under many names.
function referencedFiles(host, xrefs, budget) {
  const ancestors = new Set([host]);

  function visit(map, depth) {
    if (depth > 32 || isProxy?.(map) || !isPlainRecord(map)) throw unread;
    const pairs = [];

    for (const name of Object.keys(map)) {
      if (++budget.count > 16384 || (budget.left -= name.length + 3) < 0) throw unread;
      const entry = map[name];

      if (isProxy?.(entry) || !isPlainRecord(entry)) throw unread;
      const wrapped = Object.hasOwn(entry, "drawing");
      const drawing = wrapped ? entry.drawing : entry;

      // JSON cannot retain the object identity used to break cycles.
      if (ancestors.has(drawing)) throw unread;

      if (!wrapped) {
        pairs.push([name, drawing]);
        continue;
      }

      if (Object.keys(entry).some((key) => !xrefFields.has(key))) throw unread;
      const child = { drawing, ...fileRecords(entry, budget) };

      if (entry.xrefs !== undefined) {
        ancestors.add(drawing);
        child.xrefs = visit(entry.xrefs, depth + 1);
        ancestors.delete(drawing);
      }

      pairs.push([name, child]);
    }

    return Object.fromEntries(pairs);
  }

  return visit(xrefs, 1);
}

function prepare(drawing, options, format, compress) {
  if (isProxy?.(options) || isProxy?.(drawing) || !isPlainRecord(options) || !drawing) return;

  const sheets = Array.isArray(drawing);

  if (sheets && format !== "pdf") return;

  if (!sheets && Object.getOwnPropertyDescriptor(drawing, "format")?.value !== 0) return;

  if (format === "dxf") {
    if (Object.keys(options).some((key) => key !== "version")) return;
    const made = Object.getOwnPropertyDescriptor(drawing, "dxf")?.value;

    if (options.version === undefined ? made === "R12" : options.version !== "R2018") return;
  } else {
    const allowed = format === "pdf" ? pdfFields : svgFields;

    if (Object.keys(options).some((key) => !allowed.has(key))) return;

    if (options.deflate !== undefined && !isFunction(options.deflate)) return;

    if (options.missing !== undefined && !isFunction(options.missing)) return;

    if (options.plotTransparency !== undefined && !isBoolean(options.plotTransparency)) return;

    if (options.drawNoPlot !== undefined && !isBoolean(options.drawNoPlot)) return;

    if (options.title !== undefined && !isString(options.title)) return;

    if (options.layout !== undefined && !isString(options.layout)) return;
  }

  const { xrefs, images, underlays, fonts, shx, deflate, missing, version, ...display } = options;

  const settings = {
    format,
    ...display,
    byNameOnly: true,
    compress: deflate !== undefined,
  };

  // For a drawing that was made for R12.
  if (format === "dxf" && version) settings.version = version;

  const live = format === "svg" || format === "pdf";

  if (live) settings.live = true;

  // The caller's own functions run on the objects of the file.
  if (missing || (deflate && deflate !== compress)) settings.events = true;

  if (sheets) settings.sheets = true;

  if (format === "svg") {
    if (settings.view !== undefined) settings.view = liveView(settings.view, settingsLimit);

    // A layout uses the sheet's plot style and lineweights.
    if (settings.layout !== undefined) {
      delete settings.background;
      delete settings.ink;
      delete settings.strokeWidth;
    }
  }

  let flags = drawingBytes(settings, { omitUndefined: true, limit: settingsLimit });

  if (!flags) return;

  if (sheets) {
    if (xrefs !== undefined || options.layouts !== undefined) return;
    const source = sheetSnapshots(drawing, { images, underlays, shx }, prepare);

    if (!source) return;
    const assets = fonts === undefined ? undefined : fileMap({ fonts });

    return [source, undefined, settings, assets, flags];
  }

  const omitUndefined = format !== "dxf";

  const svg = format === "svg" || format === "pictures";
  const checkSharedSplines = svg && xrefs === undefined && options.layout === undefined;
  const picture = svg ? { inserts: 0 } : undefined;
  const capture = { omitUndefined, checkSharedSplines, picture };
  let source = drawingBytes(drawing, capture);

  if (!source && live) {
    const copy = mediaSnapshot(drawing, format === "svg", settings);

    if (!copy) return;

    if (settings.liveFaces) {
      flags = drawingBytes(settings, { omitUndefined: true, limit: settingsLimit });

      if (!flags) return;
    }

    if (picture) picture.inserts = 0;
    source = drawingBytes(copy, capture);
  }

  if (!source) return;

  const snapshot = { omitUndefined, limit: libraryLimit };
  let refs;
  let budget;
  let library;

  if (xrefs !== undefined) {
    // Never let user-supplied arrays or strings in an xref masquerade
    // as the adapter's own tagged files, even when they are valid JSON.
    if (!live) refs = xrefBytes(xrefs, snapshot);

    if (!refs && (live || svg)) {
      budget = {
        left: libraryLimit,
        count: 0,
        imageMaps: new Map(),
        pageBytes: new Map(),
        next: 0,
        live,
      };
      library = referencedFiles(drawing, xrefs, budget);
    }
  }

  if (live && (images !== undefined || underlays !== undefined)) {
    budget ??= { left: libraryLimit, count: 0, pageBytes: new Map(), next: 0 };
    budget.allowMissingMap = format === "svg";
    budget.live = true;
  }

  const assets =
    images === undefined && underlays === undefined && fonts === undefined && shx === undefined
      ? undefined
      : fileMap({ images, underlays, fonts, shx }, budget);

  // The host can share an identity first seen in a sibling or nested
  // reference. Serialize the library after recording those last uses.
  if (library) refs = xrefBytes(library, snapshot);

  if (xrefs !== undefined && !refs) return;

  // A small block definition can become thousands of paths. Reserve up
  // to 4 MiB for placements so the first call needn't render twice.
  const expanded = picture ? Math.min(4 * 1024 * 1024, picture.inserts * 4096) : 0;

  return [source, refs, settings, assets, flags, expanded];
}

// A set uses a single snapshot, including references and picture files.
// Lengths count UTF-8 bytes, which may include non-ASCII sheet names.
function pictures(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;

  function length() {
    const n = data.getUint32(at, true);
    at += 4;

    return n;
  }

  function string() {
    const n = length();

    if (n > bytes.length - at) throw new RangeError("Incomplete SVG set");
    const text = decoder.decode(bytes.subarray(at, at + n));
    at += n;

    return text;
  }

  const count = length();
  const model = string();
  const layouts = [];

  for (let i = 0; i < count; i++) layouts.push({ name: string(), svg: string() });

  if (at !== bytes.length) throw new RangeError("Unexpected bytes after SVG set");

  return { model, layouts };
}

export function liveOutput(call, plots = {}) {
  return function output(format, drawing, options = {}) {
    let args;

    try {
      args = prepare(drawing, options, format, plots.deflatePDF);
    } catch {
      // Let the general writer handle an unreadable option, detached buffer
      // or other object with behavior outside the plain-data contract.
      return;
    }

    if (!args) return;
    const bytes = outputBytes(call, ...args);

    if (!bytes) return;

    if (format === "pictures") return pictures(bytes);

    const { events } = args[2];

    // An error starts with {"ra, which is no object's number.
    if (format === "pdf" && !(bytes[0] === 0x7b && bytes[3] === 0x61))
      return events ? plots.replay(bytes, options) : bytes;

    // Sheets before the one at fault may have something to say to the caller.
    if (events) return;
    const result = decoder.decode(bytes);

    if ((format === "svg" || format === "pdf") && result.startsWith("{")) {
      const failure = JSON.parse(result);

      if (isString(failure.rangeError)) throw new RangeError(failure.rangeError);

      return;
    }

    return result;
  };
}
