// Pictures of imported files have a different input model than authored
// drawings. Keep that distinction at the boundary, including reference maps
// and the dictionary prototypes of the returned picture.
import { isPlainRecord, isString } from "../src/guards.ts";
import { leaderTargets } from "../src/picture-marks.ts";
import { READ_FORMAT } from "../src/read/model.ts";
import { isProxy, readBytes } from "./dwg-snapshot.mjs";
import { outputBytes, documents } from "./export-model.mjs";
import { fileMap } from "./live-output.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const max = 64 * 1024 * 1024;

function asJSON(text) {
  if (!isString(text)) throw new TypeError("Expected JSON text");

  return text.length > 0 && text.length <= max && text.isWellFormed();
}

function picture(data) {
  const result = JSON.parse(decoder.decode(data));

  for (const map of [result.defs, result.notes.notDrawn, result.notes.approximate]) {
    Object.setPrototypeOf(map, null);
  }

  return result;
}

// Set membership is the only behavior used by the two inspectors.
// A custom collection might implement different membership tests.
function inspectionSettings(options, source) {
  if (isProxy?.(options) || !isPlainRecord(options)) return;
  const copy = { ...options };

  for (const key of ["handles", "drawn", "added"]) {
    const set = copy[key];

    if (set === undefined) continue;

    if (
      isProxy?.(set) ||
      !(set instanceof Set) ||
      Object.getPrototypeOf(set) !== Set.prototype ||
      Reflect.ownKeys(set).length ||
      set.size > 100000
    )
      return;
    copy[key] = [...Set.prototype.values.call(set)];
  }

  // Live xrefs may have shared reads, file fonts and binary assets.
  if (copy.xrefs !== undefined) return;

  delete copy._previewTargets;

  if (source && copy.checkLeaderTips) {
    const targets = Object.create(null);

    for (const space of [source.model, ...source.layouts]) {
      for (const entity of space.entities ?? []) {
        const target = leaderTargets.get(entity);

        if (target === undefined) continue;

        if (!entity.handle || Object.hasOwn(targets, entity.handle)) return;
        targets[entity.handle] = target;
      }
    }

    if (Object.keys(targets).length) copy._previewTargets = targets;
  }

  return readBytes(copy, true);
}

export function readSource(value, reference) {
  if (
    !value ||
    isProxy?.(value) ||
    Object.getOwnPropertyDescriptor(value, "format")?.value !== READ_FORMAT
  )
    return;
  const stats = {};
  const bytes = readBytes(value, true, stats);

  // A plain object may contain unknown own properties with undefined
  // values. Omitting them must not turn a malformed read into a valid one.
  if (bytes && (!stats.omitted || reference.checkDrawingRead(value).length === 0)) return bytes;
}

const display = new Set([
  "layout",
  "file",
  "background",
  "ink",
  "view",
  "margin",
  "strokeWidth",
  "drawNoPlot",
  "plotTransparency",
]);

function presentation(options, format, live) {
  if (isProxy?.(options) || !isPlainRecord(options)) return;
  const { xrefs, assets, images, underlays, shx, pageSizes, ...style } = options;

  if (Object.keys(style).some((key) => !display.has(key))) return;

  if (style.layout !== undefined && !isString(style.layout)) return;

  if (style.file !== undefined && !isString(style.file)) return;
  const config = { format, ...style };
  const flags = readBytes(config, true);

  if (!flags || flags.length > 2 * 1024 * 1024) return;

  if (live) {
    if (xrefs !== undefined || assets !== undefined || pageSizes !== undefined) return;

    const files =
      images === undefined && underlays === undefined && shx === undefined
        ? undefined
        : fileMap({ images, underlays, shx });

    return [undefined, config, files, flags];
  }

  if (
    images !== undefined ||
    underlays !== undefined ||
    shx !== undefined ||
    pageSizes !== undefined
  )
    throw new TypeError("Pass image bytes and page sizes via assets JSON");

  if ((xrefs !== undefined && !asJSON(xrefs)) || (assets !== undefined && !asJSON(assets))) return;

  return [xrefs, config, assets, flags];
}

export function importedAPI(call, reference) {
  function render(input, options, svg, live) {
    const format = svg ? "svg-read" : "picture";
    let source, request;

    if (live) {
      try {
        if (
          !input ||
          isProxy?.(input) ||
          Object.getOwnPropertyDescriptor(input, "format")?.value !== READ_FORMAT
        )
          return;
        request = presentation(options, format, true);

        if (request) source = readSource(input, reference);
      } catch {
        return;
      }
    } else {
      if (asJSON(input)) source = input;
      request = presentation(options, format, false);
    }

    if (source && request) {
      const data = outputBytes(call, source, ...request);

      if (data) return svg ? decoder.decode(data) : picture(data);
    }

    if (live) return;
    const { xrefs, assets, ...style } = options;
    const read = JSON.parse(input);
    const config = { ...style, ...documents(xrefs, assets, reference, true) };

    const rendered = reference.readPicture(read, config);

    return svg ? rendered.svg : rendered;
  }

  function inspect(input, options, dimensions, live) {
    const format = dimensions ? "inspect-read-dimensions" : "inspect-read";
    let source, fields;

    try {
      source = live ? readSource(input, reference) : asJSON(input) ? input : undefined;

      if (source) fields = inspectionSettings(options, live && !dimensions ? input : undefined);
    } catch {
      // The original API owns all validation of non-data options.
    }

    if (source && fields) {
      const data = outputBytes(call, source, undefined, { format }, fields, readBytes({ format }));

      if (data) return JSON.parse(decoder.decode(data));
    }

    const inspect = dimensions ? reference.inspectReadDimensions : reference.inspectReadText;

    return inspect(live ? input : JSON.parse(input), options);
  }

  return {
    svgReadJSON(json, options = {}) {
      return render(json, options, true, false);
    },
    readPictureJSON(json, options = {}) {
      return render(json, options, false, false);
    },
    inspectReadDimensionsJSON(json, options = {}) {
      return inspect(json, options, true, false);
    },
    inspectReadTextJSON(json, options = {}) {
      return inspect(json, options, false, false);
    },
    readPicture(read, options = {}) {
      return render(read, options, false, true) ?? reference.readPicture(read, options);
    },
    inspectReadDimensions(read, options = {}) {
      return inspect(read, options, true, true);
    },
    inspectReadText(read, options = {}) {
      return inspect(read, options, false, true);
    },
    importedSVG(read, options = {}) {
      return render(read, options, true, true);
    },
  };
}
