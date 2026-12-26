// Accept source text explicitly. A live drawing can hold getters, shared
// records and cycles. Never serialize or cache one behind the caller's back.
import { originalFaces } from "./paragraph-faces.mjs";
import { BufferAllocationError } from "./calls.mjs";
import { drawingLimit, inspectionBytes } from "./dwg-snapshot.mjs";
import { origins } from "./origins.mjs";
import { requestBytes } from "./response.mjs";
import { fromBase64 } from "../src/raster.ts";
import { isBoolean, isRecord, isString } from "../src/guards.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 256 * 1024 * 1024;
const pictureReserve = 32 * 1024 * 1024;

// Decode only when the host renderer is needed. The native path gets each
// source as supplied, without a JS base64 decode and a second encode.
function assetsOf(source, imported = false) {
  if (source === undefined) return {};

  if (!isRecord(source)) throw new RangeError("Expected an object of images or underlays");

  function entries(map, convert) {
    if (!isRecord(map)) throw new RangeError("Expected an object of supplied files or pages");
    const result = Object.create(null);

    for (const [key, value] of Object.entries(map)) result[key] = convert(value);

    return result;
  }

  function decode(value) {
    const bytes = isString(value) && fromBase64(value);

    if (!bytes) throw new RangeError("Expected base64 asset bytes");

    return bytes;
  }

  const files = {};

  if (imported && Object.hasOwn(source, "pageSizes")) files.pageSizes = source.pageSizes;

  if (Object.hasOwn(source, "shx")) {
    const loaded = [];

    files.shx = entries(source.shx, (item) => {
      const bytes = Number.isInteger(item) ? loaded[item] : decode(item);

      if (!bytes) throw new RangeError("Expected an earlier SHX entry index");
      loaded.push(bytes);

      return bytes;
    });
  }

  if (Object.hasOwn(source, "fonts")) files.fonts = entries(source.fonts, decode);

  if (Object.hasOwn(source, "images")) files.images = entries(source.images, decode);

  if (Object.hasOwn(source, "underlays"))
    files.underlays = entries(source.underlays, (pages) => entries(pages, decode));

  return files;
}

export function documents(xrefs, assets, engine, imported = false) {
  return {
    xrefs: references(xrefs, engine, imported),
    ...assetsOf(assets === undefined ? undefined : JSON.parse(assets), imported),
  };
}

function references(text, engine, imported) {
  if (text === undefined) return;

  const key = imported ? "read" : "drawing";
  const parse = imported ? (read) => read : engine.fromJSON;

  function load(map, depth) {
    if (depth > 32 || !isRecord(map)) {
      throw new RangeError("Expected an xref object with at most 32 nesting levels");
    }

    const drawings = Object.create(null);

    for (const [name, value] of Object.entries(map)) {
      if (value && Object.hasOwn(value, key)) {
        drawings[name] = { [key]: parse(value[key]), ...assetsOf(value, imported) };

        if (Object.hasOwn(value, "xrefs")) drawings[name].xrefs = load(value.xrefs, depth + 1);
      } else {
        drawings[name] = parse(value);
      }
    }

    return drawings;
  }

  return load(JSON.parse(text), 1);
}

export function outputBytes(call, json, refs, settings, assets, options, expanded = 0) {
  if (!originalFaces()) return;

  // Independent byte lengths prevent truncated JSON from absorbing a
  // following document. The text encoder writes straight into the request.
  function span(value, cap) {
    if (value === undefined) return 0;

    return isString(value) ? Math.min(cap, value.length * 3) : value.length;
  }

  const read = [
    "picture",
    "svg-read",
    "inspect-read",
    "inspect-read-dimensions",
    "callouts",
    "lint-edit",
  ].includes(settings.format);

  const n = span(json, read ? 64 * 1024 * 1024 : drawingLimit);
  const r = span(refs, 64 * 1024 * 1024);
  const a = span(assets, 64 * 1024 * 1024);
  const request = new Uint8Array(12 + n + r + a + options.length);
  const header = new DataView(request.buffer);
  let at = 12;

  function write(text, capacity, offset) {
    if (text === undefined) return true;

    if (!isString(text)) {
      header.setUint32(offset, text.length, true);
      request.set(text, at);
      at += text.length;

      return true;
    }

    const { read, written } = encoder.encodeInto(text, request.subarray(at, at + capacity));

    if (read !== text.length) return false;
    header.setUint32(offset, written, true);
    at += written;

    return true;
  }

  if (!write(json, n, 0) || !write(refs, r, 4) || !write(assets, a, 8)) return;

  request.set(options, at);
  const input = request.subarray(0, at + options.length);

  if (origins.has(json)) origins.set(input, origins.get(json));

  // Model space and every viewport can repeat the same paths. Reserve
  // for their expansion, with a cap on the speculative first allocation.
  const factor =
    settings.format === "picture"
      ? 5
      : settings.format === "pictures"
        ? 12
        : settings.format === "svg" || settings.format === "svg-read"
          ? 4
          : settings.format === "dxf"
            ? 3
            : settings.compress && !settings.events
              ? 0.5
              : 1.5;

  const estimate = Math.ceil(factor * header.getUint32(0, true));
  const overhead = 65536 + header.getUint32(8, true);

  const size = Math.min(
    settings.format === "pictures" ? pictureReserve : limit,
    overhead + Math.max(expanded, estimate),
  );

  // A large picture can repeat the whole model in the SVG and the editable
  // fragments. Doubling smaller buffers costs more on repeated single-pass draws.
  if (
    settings.format === "picture" &&
    estimate >= 8 * 1024 * 1024 &&
    settings.layout === undefined &&
    settings.view === undefined
  ) {
    const larger = Math.min(limit, overhead + Math.min(2 * estimate, pictureReserve));

    if (larger > size) {
      try {
        return requestBytes(call, "tsdraft_output", input, larger, limit);
      } catch (error) {
        // A failed exact-size retry has a different capacity.
        if (!(error instanceof BufferAllocationError) || error.capacity !== larger) throw error;
      }
    }
  }

  return requestBytes(call, "tsdraft_output", input, size, limit);
}

export function outputAPI(call, engine) {
  function output(json, refs, settings, assets) {
    if (!isString(json) || (refs !== undefined && !isString(refs))) {
      throw new TypeError("Expected drawing and external references as JSON strings");
    }

    if (assets !== undefined && !isString(assets))
      throw new TypeError("Expected assets as a JSON string");
    const library = refs ?? "{}";
    const files = assets ?? "{}";

    if (
      json.length > drawingLimit ||
      library.length > 64 * 1024 * 1024 ||
      !json.isWellFormed() ||
      !library.isWellFormed() ||
      !library.length ||
      files.length > 64 * 1024 * 1024 ||
      !files.length ||
      !files.isWellFormed()
    )
      return;

    const options = encoder.encode(JSON.stringify(settings));

    if (options.length > 2 * 1024 * 1024) return;

    return outputBytes(call, json, refs, settings, assets, options);
  }

  function inspect(format, json, options, reference) {
    if (!isString(json)) throw new TypeError("Expected drawing JSON");
    let data;

    if (options === undefined) data = output(json, undefined, { format });
    else if (json.length <= drawingLimit && json.isWellFormed()) {
      const fields = inspectionBytes(options);

      if (fields)
        data = outputBytes(
          call,
          json,
          undefined,
          { format },
          fields,
          encoder.encode(JSON.stringify({ format })),
        );
    }

    return data ? JSON.parse(decoder.decode(data)) : reference(engine.fromJSON(json), options);
  }

  return {
    inspectTextJSON(json, options) {
      return inspect("inspect", json, options, engine.inspectText);
    },
    inspectDimensionsJSON(json, options) {
      return inspect("inspect-dimensions", json, options, engine.inspectDimensions);
    },
    checkIntentJSON(json, intent) {
      if (!isString(intent)) throw new TypeError("Expected intent JSON");
      const data = output(json, undefined, { format: "intent" }, intent);

      return data
        ? JSON.parse(decoder.decode(data))
        : engine.checkIntent(engine.fromJSON(json), JSON.parse(intent));
    },
    dxfJSON(json) {
      const data = output(json, undefined, { format: "dxf" });

      return data ? decoder.decode(data) : engine.toDXF(engine.fromJSON(json));
    },
    svgJSON(
      json,
      {
        layout,
        xrefs,
        assets,
        background,
        ink,
        view,
        margin,
        strokeWidth,
        drawNoPlot,
        plotTransparency,
      } = {},
    ) {
      if (layout !== undefined && !isString(layout)) throw new TypeError("Expected a layout name");

      function numbers(value, length) {
        if (value === undefined) return;

        if (!Array.isArray(value) || value.length !== length)
          throw new TypeError("Expected an array of " + length + " numbers");
        const items = [...value];

        if (items.length !== length || !items.every(Number.isFinite))
          throw new TypeError("Expected finite numbers");

        return items;
      }

      if (
        (margin !== undefined && !Number.isFinite(margin)) ||
        (strokeWidth !== undefined && !Number.isFinite(strokeWidth))
      )
        throw new TypeError("Expected a finite margin and stroke width");

      if (
        (drawNoPlot !== undefined && !isBoolean(drawNoPlot)) ||
        (plotTransparency !== undefined && !isBoolean(plotTransparency))
      )
        throw new TypeError("Expected boolean display options");

      const options = {
        layout,
        background: numbers(background, 3),
        ink: numbers(ink, 3),
        view: numbers(view, 4),
        margin,
        strokeWidth,
        drawNoPlot,
        plotTransparency,
      };

      const data = output(json, xrefs, { format: "svg", ...options }, assets);

      return data
        ? decoder.decode(data)
        : engine.toSVG(engine.fromJSON(json), { ...options, ...documents(xrefs, assets, engine) });
    },
    plotJSON(json, { layouts, xrefs, assets, title, compress = false, plotTransparency } = {}) {
      if (plotTransparency !== undefined && !isBoolean(plotTransparency))
        throw new TypeError("Expected a boolean for plotTransparency");

      if (title !== undefined && !isString(title)) throw new TypeError("Expected a PDF title");

      if (!isBoolean(compress)) throw new TypeError("Expected a boolean for compress");

      if (layouts !== undefined && !Array.isArray(layouts))
        throw new TypeError("Expected an array of layout names");
      const names = layouts === undefined ? undefined : [...layouts];

      if (names?.some((value) => !isString(value))) throw new TypeError("Expected layout names");

      const data = output(
        json,
        xrefs,
        { format: "pdf", layouts: names, title, compress, plotTransparency },
        assets,
      );

      return (
        data ??
        engine.toPDF(engine.fromJSON(json), {
          layouts: names,
          title,
          plotTransparency,
          ...documents(xrefs, assets, engine),
          deflate: compress ? engine.deflatePDF : undefined,
        })
      );
    },
  };
}
