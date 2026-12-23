// Pictures of imported files have a different input model than authored
// drawings. Keep that distinction at the boundary, including reference maps
// and the dictionary prototypes of the returned picture.
import { isPlainRecord, isString } from "../src/guards.ts";
import { layerKey } from "../src/layers.ts";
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

const decline = Symbol("live read fallback");
const wrapper = new Set(["read", "xrefs", "images", "underlays", "pageSizes"]);

function dictionary(value) {
  if (!isProxy || isProxy(value) || !isPlainRecord(value)) throw decline;

  return value;
}

// Page lookup uses own keys, including ones JSON would leave out. Check
// the complete map before looking at a single page or its dimensions.
function pages(value, budget) {
  if (value === undefined || !Object.keys(dictionary(value)).length) return;

  const bytes = readBytes(value);

  if (!bytes || (budget && (budget.left -= bytes.length) < 0)) throw decline;

  for (const byPage of Object.values(value)) {
    for (const size of Object.values(dictionary(byPage))) {
      if (
        !Array.isArray(size) ||
        size.length !== 2 ||
        !size.every((n) => Number.isFinite(n) && n > 0)
      )
        throw decline;
    }
  }

  return value;
}

// walkXrefs gives every CLI attachment the entire name dictionary,
// including itself. Only the listed links, minus nested overlays, form
// the picture's tree. A host appearing as an xref is a new conversion.
// Repeated raw reads at the root can share field decisions. Leave cycles
// and shared subtrees to the live identity cache.
function attachments(host, library, reference, mode, sources) {
  if (library === undefined) return;
  const seen = new Map();
  let count = 0;
  const maps = new Map();
  const budget = { left: max };

  function entries(map) {
    if (maps.has(map)) return maps.get(map);
    const names = Object.keys(dictionary(map));

    if (names.length > 256) throw decline;
    const keyed = new Map();

    for (const name of names) {
      if (name.length > 2049) throw decline;
      const key = layerKey(name);

      if (keyed.has(key)) throw decline;
      keyed.set(key, { name, used: false });
    }

    maps.set(map, keyed);

    return keyed;
  }

  function visit(parent, map, depth) {
    if (map === undefined) return;
    const given = entries(map);

    if (!given.size) return;

    if (!parent || !Array.isArray(parent.xrefs)) throw decline;
    const listed = new Set();

    for (const item of parent.xrefs) {
      if (!isString(item.name) || item.name.length > 2049) throw decline;

      const key = layerKey(item.name);

      if (!depth || !item.overlay) listed.add(key);
      else if (mode === "dimensions" && given.has(key)) throw decline;
    }

    const result = Object.create(null);

    for (const [key, match] of given) {
      if (!listed.has(key)) continue;
      match.used = true;
      const { name } = match;
      const entry = dictionary(map[name]);
      const wrapped = Object.hasOwn(entry, "read");

      if (wrapped && Object.keys(entry).some((k) => !wrapper.has(k))) throw decline;
      const read = wrapped ? entry.read : entry;

      if (depth >= 16 || ++count > 256 || (read === host && mode !== "render")) throw decline;
      const prior = seen.get(read);

      if (prior) {
        if (!sources || wrapped || depth || !prior.raw) throw decline;

        // Count every serialized copy against both limits. The source
        // identifier never comes from a caller's wrapper or a file hash.
        if ((budget.left -= prior.length) < 0) throw decline;
        sources[name] = sources[prior.name] = prior.id;
        result[name] = { read };
        continue;
      }

      // Validate each read separately so hidden style metrics and unknown
      // undefined properties in a child cannot disappear into the request.
      const bytes = readSource(read, reference);

      if (!bytes || (budget.left -= bytes.length) < 0) throw decline;

      seen.set(read, { name, id: count, length: bytes.length, raw: !depth && !wrapped });

      if (mode === "text") {
        // Preview targets are keyed by entity identity. The wire format
        // only carries those for the host, whose handles have one scope.
        for (const space of [read.model, ...read.blocks, ...read.layouts])
          if (space.entities?.some((e) => leaderTargets.has(e))) throw decline;
      }

      const child = { read };

      if (wrapped) {
        child.pageSizes = pages(entry.pageSizes, budget);
        child.xrefs = visit(read, entry.xrefs, depth + 1);

        if (mode === "render" && (entry.images !== undefined || entry.underlays !== undefined)) {
          const files = fileMap({ images: entry.images, underlays: entry.underlays });

          if ((budget.left -= files.length) < 0) throw decline;
          Object.assign(child, JSON.parse(files));
        }
      }

      result[name] = child;
    }

    return Object.keys(result).length ? result : undefined;
  }

  const tree = visit(host, library, 0);

  // Unlike display, the dimension check consults every given read for
  // geometry it could not locate, even if an insert never draws it.
  if (mode === "dimensions") {
    for (const map of maps.values())
      for (const entry of map.values()) if (!entry.used) throw decline;
  }

  return tree;
}

const inspection = new Set([
  "xrefs",
  "pageSizes",
  "file",
  "images",
  "underlays",
  "shx",
  "drawNoPlot",
  "handles",
  "drawn",
  "added",
  "scale",
  "units",
  "checkLeaderTips",
  "leaderTipTolerance",
  "warnOnScreening",
]);

// Set membership is the only behavior used by the two inspectors.
// A custom collection might implement different membership tests.
export function inspectionSettings(options, source, reference, dimensions) {
  if (isProxy?.(options) || !isPlainRecord(options)) return;
  const copy = { __proto__: null, ...options };

  if (Object.keys(copy).some((key) => !inspection.has(key))) return;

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

  copy.xrefs = attachments(source, copy.xrefs, reference, dimensions ? "dimensions" : "text");

  if (!dimensions && copy.xrefs) {
    // The text walk ends at the host's direct references. Geometry
    // checks can still see nested attachments through those inserts.
    for (const entry of Object.values(copy.xrefs)) {
      if (!entry.xrefs) continue;

      if (
        copy.scale ||
        copy.checkLeaderTips ||
        source.layouts.some((l) => l.entities?.length || l.viewports?.length)
      )
        throw decline;
      delete entry.xrefs;
    }
  }

  copy.pageSizes = pages(copy.pageSizes);

  // The CLI passes its render options to both inspectors. Neither uses
  // image bytes or shape files to judge the drawing.
  delete copy.images;
  delete copy.underlays;
  delete copy.shx;
  delete copy._previewTargets;

  if (source && !dimensions && copy.checkLeaderTips) {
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

export function presentation(options, format, source, reference) {
  if (isProxy?.(options) || !isPlainRecord(options)) return;

  const { xrefs, assets, images, underlays, shx, pageSizes, ...style } = {
    __proto__: null,
    ...options,
  };

  if (Object.keys(style).some((key) => !display.has(key))) return;

  for (const key of ["layout", "file"]) {
    if (Object.hasOwn(style, key) && style[key] !== undefined && !isString(style[key])) return;
  }

  if (source && assets !== undefined) return;
  const config = { format, ...style };
  const sources = Object.create(null);
  const library = source && attachments(source, xrefs, reference, "render", sources);

  if (Object.keys(sources).length) config.fieldSources = sources;
  const flags = readBytes(config, true);

  if (!flags || flags.length > 2 * 1024 * 1024) return;

  if (source) {
    const refs = library && readBytes(library, true);

    if (library && !refs) return;
    const sizes = pages(pageSizes);
    let files;

    if (images !== undefined || underlays !== undefined || shx !== undefined)
      files = fileMap({ images, underlays, shx });

    if (sizes) {
      files = readBytes({ ...(files && JSON.parse(files)), pageSizes: sizes });

      if (!files) return;
    }

    return [refs, config, files, flags];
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
        source = readSource(input, reference);

        if (source) request = presentation(options, format, input, reference);
      } catch {
        return;
      }
    } else {
      if (asJSON(input)) source = input;
      request = presentation(options, format);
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

      if (source)
        fields = inspectionSettings(options, live ? input : undefined, reference, dimensions);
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
