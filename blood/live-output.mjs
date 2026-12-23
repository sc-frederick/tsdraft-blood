// One dispatch per document for ordinary data. Never call user code to
// produce a snapshot. On refusal the caller has the original live drawing,
// including its callbacks and any fields that don't travel in JSON.
import { isBoolean, isPlainRecord, isString } from "../src/guards.ts";
import { base64, base64Length } from "../src/raster.ts";
import { drawingBytes, xrefBytes, isProxy } from "./dwg-snapshot.mjs";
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
  "xrefs",
  "images",
  "underlays",
  "fonts",
  "shx",
]);

export function fileMap({ images, underlays, fonts, shx }) {
  let left = libraryLimit;
  let count = 0;
  const unread = Symbol();

  function copy(map, convert) {
    if (map === undefined) return;

    if (isProxy?.(map) || !isPlainRecord(map)) throw unread;
    const result = Object.create(null);

    for (const [name, file] of Object.entries(map)) {
      if (++count > 16384 || !name.isWellFormed() || (left -= name.length + 3) < 0) throw unread;
      result[name] = convert(file);
    }

    return result;
  }

  function encode(file) {
    // The renderer may never use a supplied asset. Reading a shadowed
    // byte range here would invoke user code before the fallback.
    if (!ArrayBuffer.isView(file)) throw unread;
    const proto = Object.getPrototypeOf(file);

    if (proto !== Uint8Array.prototype && proto !== globalThis.Buffer?.prototype) throw unread;

    for (const key of ["buffer", "byteOffset", "byteLength"]) {
      if (Object.hasOwn(file, key)) throw unread;
    }

    if ((left -= base64Length(file.byteLength)) < 0) throw unread;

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

  const data = {
    images: copy(images, encode),
    fonts: copy(fonts, encode),
    underlays: copy(underlays, (pages) => copy(pages, encode)),
    shx: copy(shx, glyphs),
  };

  const raw = JSON.stringify(data);

  if (raw.length > libraryLimit) throw unread;

  return raw;
}

function prepare(drawing, options, format, compress) {
  if (
    isProxy?.(options) ||
    isProxy?.(drawing) ||
    !isPlainRecord(options) ||
    !drawing ||
    Array.isArray(drawing)
  )
    return;

  if (Object.getOwnPropertyDescriptor(drawing, "format")?.value !== 0) return;

  if (format === "dxf") {
    if (Object.getOwnPropertyDescriptor(drawing, "dxf")?.value === "R12") return;

    if (Object.keys(options).some((key) => key !== "version")) return;

    if (options.version !== undefined && options.version !== "R2018") return;
  } else {
    const allowed = format === "pdf" ? pdfFields : svgFields;

    if (Object.keys(options).some((key) => !allowed.has(key))) return;

    if (options.deflate !== undefined && options.deflate !== compress) return;

    if (options.plotTransparency !== undefined && !isBoolean(options.plotTransparency)) return;

    if (options.drawNoPlot !== undefined && !isBoolean(options.drawNoPlot)) return;

    if (options.title !== undefined && !isString(options.title)) return;

    if (options.layout !== undefined && !isString(options.layout)) return;
  }

  const { xrefs, images, underlays, fonts, shx, deflate, version: _version, ...display } = options;
  const settings = { format, ...display, byNameOnly: true, compress: deflate === compress };
  const flags = drawingBytes(settings, { omitUndefined: true, limit: settingsLimit });

  if (!flags) return;
  const omitUndefined = format !== "dxf";

  const checkSharedSplines =
    format === "svg" && xrefs === undefined && options.layout === undefined;

  const source = drawingBytes(drawing, { omitUndefined, checkSharedSplines });

  if (!source) return;

  const refs =
    xrefs === undefined ? undefined : xrefBytes(xrefs, { omitUndefined, limit: libraryLimit });

  if (xrefs !== undefined && !refs) return;

  const assets =
    images === undefined && underlays === undefined && fonts === undefined && shx === undefined
      ? undefined
      : fileMap({ images, underlays, fonts, shx });

  return [source, refs, settings, assets, flags];
}

export function liveOutput(call, compress) {
  return function output(format, drawing, options = {}) {
    let args;

    try {
      args = prepare(drawing, options, format, compress);
    } catch {
      // Let the general writer handle an unreadable option, detached buffer
      // or other object with behavior outside the plain-data contract.
      return;
    }

    if (!args) return;
    const bytes = outputBytes(call, ...args);

    if (!bytes) return;

    return format === "pdf" ? bytes : decoder.decode(bytes);
  };
}
