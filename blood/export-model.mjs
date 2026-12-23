// Accept source text explicitly. A live drawing can hold getters, shared
// records and cycles. Never serialize or cache one behind the caller's back.
import { isBoolean, isRecord, isString } from "../src/guards.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 256 * 1024 * 1024;

function references(text, engine) {
  if (text === undefined) return;

  function load(map, depth) {
    if (depth > 32 || !isRecord(map)) {
      throw new RangeError("Expected an xref object with at most 32 nesting levels");
    }

    const drawings = Object.create(null);

    for (const [name, value] of Object.entries(map)) {
      if (value && Object.hasOwn(value, "drawing")) {
        drawings[name] = { drawing: engine.fromJSON(value.drawing) };

        if (Object.hasOwn(value, "xrefs")) drawings[name].xrefs = load(value.xrefs, depth + 1);
      } else {
        drawings[name] = engine.fromJSON(value);
      }
    }

    return drawings;
  }

  return load(JSON.parse(text), 1);
}

export function outputAPI(call, engine) {
  function output(json, refs, settings) {
    if (!isString(json) || (refs !== undefined && !isString(refs))) {
      throw new TypeError("Expected drawing and external references as JSON strings");
    }

    const library = refs ?? "{}";

    if (
      json.length > 4 * 1024 * 1024 ||
      library.length > 64 * 1024 * 1024 ||
      !json.isWellFormed() ||
      !library.isWellFormed() ||
      !library.length
    )
      return;

    const options = encoder.encode(JSON.stringify(settings));

    if (options.length > 2 * 1024 * 1024) return;

    // Encode directly into one request. The two lengths are in UTF-8 bytes.
    const n = Math.min(4 * 1024 * 1024, json.length * 3);
    const r = refs === undefined ? 0 : Math.min(64 * 1024 * 1024, library.length * 3);
    const request = new Uint8Array(8 + n + r + options.length);
    const header = new DataView(request.buffer);
    const model = encoder.encodeInto(json, request.subarray(8, 8 + n));

    if (model.read !== json.length) return;
    header.setUint32(0, model.written, true);
    let at = 8 + model.written;

    if (refs !== undefined) {
      const map = encoder.encodeInto(refs, request.subarray(at, at + r));

      if (map.read !== refs.length) return;
      header.setUint32(4, map.written, true);
      at += map.written;
    }

    request.set(options, at);
    const input = request.subarray(0, at + options.length);

    const factor =
      settings.format === "svg" ? 4 : settings.format === "dxf" ? 3 : settings.compress ? 0.5 : 1.5;

    const size = Math.min(limit, 65536 + Math.ceil(factor * model.written));
    let bytes = call("tsdraft_output", input, size, true);

    if (bytes?.length === 4) {
      const required = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);

      if (required <= size || required > limit) return;
      bytes = call("tsdraft_output", input, required, true);

      if (bytes?.length !== required) return;
    }

    return bytes;
  }

  return {
    dxfJSON(json) {
      const data = output(json, undefined, { format: "dxf" });

      return data ? decoder.decode(data) : engine.toDXF(engine.fromJSON(json));
    },
    svgJSON(json, { layout, xrefs } = {}) {
      if (layout !== undefined && !isString(layout)) throw new TypeError("Expected a layout name");
      const data = output(json, xrefs, { format: "svg", layout });

      return data
        ? decoder.decode(data)
        : engine.toSVG(engine.fromJSON(json), { layout, xrefs: references(xrefs, engine) });
    },
    plotJSON(json, { layouts, xrefs, title, compress = false } = {}) {
      if (title !== undefined && !isString(title)) throw new TypeError("Expected a PDF title");

      if (!isBoolean(compress)) throw new TypeError("Expected a boolean for compress");

      if (layouts !== undefined && !Array.isArray(layouts))
        throw new TypeError("Expected an array of layout names");
      const names = layouts === undefined ? undefined : [...layouts];

      if (names?.some((value) => !isString(value))) throw new TypeError("Expected layout names");
      const data = output(json, xrefs, { format: "pdf", layouts: names, title, compress });

      return (
        data ??
        engine.toPDF(engine.fromJSON(json), {
          layouts: names,
          title,
          xrefs: references(xrefs, engine),
          deflate: compress ? engine.deflatePDF : undefined,
        })
      );
    },
  };
}
