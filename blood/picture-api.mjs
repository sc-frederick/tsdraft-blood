// Reattach reader identities, symbols and binary assets to the public
// Drawing. None of these can be represented by JSON properties on a read.
import { FONT_METRICS_RANGES } from "../src/font-metrics.ts";
import { isPlainRecord, isString } from "../src/guards.ts";
import { layerKey } from "../src/layers.ts";
import { leaderPicture } from "../src/leaders.ts";
import { paperInfo } from "../src/papers.ts";
import {
  CELL_TEXT,
  IMAGE_FADE,
  LAYER_TRUE_COLOR,
  MODEL_DASHES,
  OLE_BITMAP,
  OWN_LINETYPE_SCALE,
  READ_INSERT_CLIP,
  READ_PAPER,
  READ_PLOT_SCALE,
  READ_SOURCES,
  frameObjects,
  leaderTargets,
} from "../src/picture-marks.ts";
import { checkDrawingRead } from "../src/read/check.ts";
import { pictureDrawing } from "../src/read/picture.ts";
import { textFontOf, textInk, withFace } from "../src/text-font.ts";
import { isProxy, readBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const decline = Symbol("picture fallback");

const scaled = new Set([
  "line",
  "mline",
  "polyline",
  "circle",
  "arc",
  "ellipse",
  "spline",
  "text",
  "hatch",
]);

function record(value) {
  if (isProxy?.(value) || !isPlainRecord(value)) throw decline;

  return value;
}

// File contents stay in the host. The read converter only needs page
// dimensions and the tree of attachments. A shared or cyclic tree needs
// the reference's identity cache.
function references(list, seen) {
  const refs = Object.create(null);

  if (list === undefined) return refs;

  for (const [name, given] of Object.entries(record(list))) {
    record(given);

    if (seen.has(given) || seen.size >= 256 || name.length > 2049) throw decline;
    seen.add(given);
    const wrapped = Object.hasOwn(given, "read");
    const read = wrapped ? given.read : given;
    refs[name] = {
      read,
      supplied: supplied(record(read)),
      xrefs: wrapped ? references(given.xrefs, seen) : {},
      pageSizes: wrapped ? given.pageSizes : undefined,
    };
  }

  return refs;
}

function supplied(read) {
  const list = Object.getOwnPropertyDescriptor(read, "textStyles")?.value;

  if (isProxy?.(list) || !Array.isArray(list) || list.length > 100000) throw decline;
  const faces = new Map();

  for (let i = 0; i < list.length; i++) {
    const font = textFontOf(Object.getOwnPropertyDescriptor(list, i)?.value);

    if (!font) continue;

    if (!faces.has(font)) {
      if (faces.size >= 128) throw decline;
      const ink = textInk(font);
      const rows = [];

      for (const [first, last] of FONT_METRICS_RANGES)
        for (let code = first; code <= last; code++) {
          const row = rows.length;
          const odd = /[\p{Sk}∅]/u.test(String.fromCharCode(code));
          rows.push([
            ink.heads[row],
            ink.advances[row],
            ink.tails[row],
            Number(ink.available[row]) + 256 * Number(odd),
          ]);
        }

      faces.set(font, { styles: [], rows });
    }

    faces.get(font).styles.push(i);
  }

  return [...faces.values()];
}

function check(read) {
  for (const group of [read.layers, read.textStyles, read.linetypes, read.blocks, read.xrefs]) {
    if (!Array.isArray(group)) throw decline;

    for (const item of group) if (!isString(item?.name) || item.name.length > 2049) throw decline;
  }
}

// The checked snapshot has ruled out proxies and accessors. Keep an
// invalid read present under its own name so Blood can decide whether
// the host actually needs it and report it separately from a missing one.
function checkRefs(refs) {
  let changed = false;

  for (const entry of Object.values(refs)) {
    if (checkDrawingRead(entry.read).length) {
      entry.read = null;
      changed = true;
      continue;
    }

    check(entry.read);

    if (checkRefs(entry.xrefs)) changed = true;
  }

  return changed;
}

function paper(layout, sheet) {
  if (layout._media === undefined) layout[READ_PAPER] = paperInfo(layout.paper);
  else {
    const { _media: media, _in: inches, _turn: turned, _w: width, _h: height } = layout;
    layout[READ_PAPER] = {
      media,
      units: inches ? "in" : "mm",
      width,
      height,
      medium: {
        width: turned ? height : width,
        height: turned ? width : height,
        rotation: turned ? 1 : 0,
      },
      printable: [0, 0, width, height],
    };

    for (const key of ["_media", "_in", "_turn", "_w", "_h"]) delete layout[key];
  }

  if (sheet.plotScale !== undefined) layout[READ_PLOT_SCALE] = sheet.plotScale;

  for (const v of layout.viewports) {
    if (!v.twist) delete v.twist;

    if (!v.frozenLayers?.length) delete v.frozenLayers;
  }
}

function tables(drawing, read) {
  if (drawing._modelDashes) {
    drawing[MODEL_DASHES] = true;
    delete drawing._modelDashes;
  }

  for (const layer of drawing.layers) {
    if (layer.trueColor !== undefined || layer._held) layer[LAYER_TRUE_COLOR] = layer.trueColor;
    delete layer.trueColor;
    delete layer._held;
  }

  for (const style of drawing.textStyles) {
    if (style._source === undefined) continue;
    withFace(style, read.textStyles[style._source]);
    delete style._source;
  }

  for (let i = 0; i < drawing.linetypes.length; i++) {
    const line = drawing.linetypes[i];
    const source = read.linetypes[i];
    line.pattern = source.pattern;

    for (let k = 0; k < (line.marks?.length ?? 0); k++) {
      if (line.marks[k].offset !== undefined) line.marks[k].offset = source.marks[k].offset;
    }
  }
}

// A block leader's gap depends on the finished block's bounds, including
// its labels. Fit only after the content blocks and their faces exist.
function fit(leader, style, source, lookup) {
  const axis = leader.side === "left" || leader.side === "right" ? 0 : 1;
  const sign = leader.side === "left" || leader.side === "below" ? -1 : 1;
  const target = source.block?.at ?? source.textAt;
  const corrected = (placed, s) => Math.max(0, s.gap + (target[axis] - placed[axis]) * sign);

  if (!source.block) {
    const font = lookup.styles.get(layerKey(style.textStyle));
    const placed = leaderPicture(leader, style, font).location;
    const gap = corrected(placed, style);

    if (Number.isFinite(gap)) style.gap = gap;

    return;
  }

  const find = (name) => lookup.blocks.get(layerKey(name));

  let best = Infinity,
    chosen;

  for (const blockConnection of ["extents", "insertion"]) {
    const trial = { ...style, blockConnection };
    const at = leaderPicture(leader, trial, undefined, find).block?.at;

    if (!at) continue;
    trial.gap = corrected(at, trial);
    const placed = leaderPicture(leader, trial, undefined, find).block?.at ?? at;
    const miss = Math.hypot(target[0] - placed[0], target[1] - placed[1]);

    if (miss < best) {
      best = miss;
      chosen = trial;
    }
  }

  if (chosen) Object.assign(style, chosen);
}

function media(entity, source, pages) {
  if (entity._path !== undefined) {
    entity.path = entity._path;
    delete entity._path;
  }

  if (entity._ole !== undefined) {
    entity[OLE_BITMAP] = source.bitmap;
    delete entity._ole;
    delete entity._rgb;
  }

  if (!entity.rotation) delete entity.rotation;

  if (!entity.transparent) delete entity.transparent;

  if (!entity.invertClip) delete entity.invertClip;

  if (entity.kind === "underlay") {
    if (entity.on) delete entity.on;

    if (!entity.monochrome) delete entity.monochrome;
    entity.pageSize = pages[entity.path][entity.page];

    return;
  }

  if (entity.fade > 0) entity[IMAGE_FADE] = entity.fade;
  delete entity.fade;
}

function restoreEntity(e, source, lookup, cells) {
  if (e.layer?.length > 2049 || e.linetype?.length > 2049 || e.style?.length > 2049) throw decline;

  // A converted primitive retains the reader's arrays. In particular, the
  // fitted endpoint and an insert array's translated origin can differ from at.
  if (source && source.kind === e.kind) {
    switch (e.kind) {
      case "line":
        e.from = source.from;
        e.to = source.to;
        break;
      case "polyline":
      case "wipeout":
        e.points = source.points;

        if (e.bulges) e.bulges = source.bulges;

        if (e.widths) e.widths = source.widths;
        break;
      case "circle":
      case "arc":
      case "ellipse":
        e.center = source.center;

        if (e.majorAxis) e.majorAxis = source.majorAxis;
        break;
      case "spline":
        for (const key of [
          "controlPoints",
          "fitPoints",
          "knots",
          "weights",
          "startTangent",
          "endTangent",
        ])
          if (e[key]) e[key] = source[key];
        break;
      case "point":
        e.at = source.at;
        break;
      case "insert":
        if (!source.array) e.at = source.at;

        if (source.scale) e.scale = source.scale;
        break;
      case "text":
        if (source.alignAt && (source.align === "fit" || source.align === "aligned"))
          e.at = source.stored;
        else e.at = source.startFrom === "alignment" && source.alignAt ? source.alignAt : source.at;
        break;
    }
  }

  // A block leader without a root becomes an insert. Both forms retain
  // the same attribute dictionary, including the reader's null prototype.
  if (source?.kind === "multileader" && source.block) {
    if (e.kind === "insert") e.at = source.block.at;

    if ((e.kind === "insert" || e.kind === "leader") && source.block.attributes !== undefined)
      e.attributes = source.block.attributes;
  }

  if (source?.kind === "mtext" && e.kind === "paragraph") {
    e.at = source.at;

    if (e.columns) e.columns = source.columns;
  }

  if (
    source?.kind === "text" &&
    e.kind === "insert" &&
    source.linetypeScale !== undefined &&
    source.linetypeScale !== 1
  )
    e[OWN_LINETYPE_SCALE] = source.linetypeScale;

  if (e.linetypeScale !== undefined) {
    if (
      e.linetypeScale !== 1 &&
      (scaled.has(source?.kind) ||
        (source?.kind === "ole-frame" && e.kind === "polyline") ||
        (source?.kind === "underlay" && e.kind === "text"))
    )
      e[OWN_LINETYPE_SCALE] = e.linetypeScale;
    delete e.linetypeScale;
  }

  switch (e.kind) {
    case "insert":
      if (e._clip) {
        e[READ_INSERT_CLIP] = source.clip;
        delete e._clip;
      }

      if ((source?.kind === "image" || source?.kind === "underlay") && !e.rotation)
        delete e.rotation;
      break;
    case "polyline":
      if (!e.linetypeGeneration) delete e.linetypeGeneration;
      break;
    case "spline":
      if (!e.closed) delete e.closed;

      if (e.closed) {
        delete e.startTangent;
        delete e.endTangent;
      }

      break;
    case "paragraph":
      if (e.align === "left") delete e.align;

      if (e.valign === "top") delete e.valign;

      if (e.lineSpacing === 1) delete e.lineSpacing;

      if (e.lineSpacingStyle === "at-least") delete e.lineSpacingStyle;

      if (cells && source) e[CELL_TEXT] = true;
      break;
    case "leader": {
      const style = lookup.leaders.get(e.style);

      if (style.shaft !== "curved") delete style.shaft;

      if (e._plain) {
        Object.assign(style, { arrowhead: "closed-filled", landing: 0, gap: 0 });
        delete e._plain;
        delete e.text;
        break;
      }

      delete style._target;

      if (!(e.width > 0)) delete e.width;
      delete e._noShaft;
      const target = leaderTargets.get(source);

      if (target !== undefined) e.target = target;

      if (source.block || textFontOf(lookup.styles.get(layerKey(style.textStyle))))
        lookup.fits.push([e, style, source]);
      break;
    }

    case "hatch":
      e.loops = e.loops.map(({ points, bulges }) => (bulges ? { points, bulges } : { points }));

      if (e.gradient) {
        if (e.gradient.angle === 0) delete e.gradient.angle;

        if (e.gradient.centered) delete e.gradient.centered;
      }

      break;
    case "image":
    case "underlay":
      media(e, source, lookup.pages);
      break;
  }
}

function indexed(items) {
  return new Map(items.map((item) => [layerKey(item.name), item]));
}

function restore(drawing, library, read, options, handles) {
  tables(drawing, read);

  const lookup = {
    leaders: new Map(drawing.leaderStyles.map((style) => [style.name, style])),
    styles: indexed(drawing.textStyles),
    blocks: indexed(drawing.blocks),
    fits: [],
    pages: options.pageSizes,
  };

  function space(entities, original, cells = false) {
    const sources = [];
    let last;

    for (const e of entities) {
      const index = e._index;
      const source = original?.entities?.[index];
      // After a single insert come its attributes, which have their own placement.
      const attribute = source?.kind === "insert" && !source.array && last?.index === index;

      if (index !== undefined) {
        if (!source) throw decline;

        if (last?.index !== index)
          last = { index, ...(source.handle !== undefined && { handle: source.handle }) };
        sources.push(last);

        if (e.handle !== undefined) handles.set(e, e.handle);

        if (source.kind === "ole-frame" && source.object) frameObjects.set(e, source.object);
        delete e.handle;
        delete e._index;
      }

      restoreEntity(e, attribute ? undefined : source, lookup, cells);
    }

    return sources;
  }

  for (let i = 0; i < drawing.blocks.length; i++) {
    const block = drawing.blocks[i];

    if (block.attributes) {
      const original = lookup.blocks.get(layerKey(block.name.slice(0, -8)));

      if (!original) throw decline;
      block.entities = original.entities;

      for (const a of block.attributes) {
        restoreEntity(a, undefined, lookup, false);

        if (a.kind === "text") delete a.kind;
      }
    } else space(block.entities, read.blocks[i], block._cells);
    delete block._cells;
  }

  const model = space(drawing.entities, read.model);

  const layouts = drawing.layouts.map((l, i) => {
    paper(l, read.layouts[i]);

    return space(l.entities, read.layouts[i]);
  });

  for (const [leader, style, source] of lookup.fits) fit(leader, style, source, lookup);

  const xrefs = Object.create(null);

  for (const [name, child] of Object.entries(library)) {
    const entry = options.xrefs[name];
    const reader = entry.read ?? entry;
    const nested = restore(child.drawing, child.xrefs, reader, entry, handles);
    const layered = child.drawing;
    layered[READ_SOURCES] = nested.sources;
    const linked = Object.keys(nested.xrefs).length > 0;
    const images = entry.read ? entry.images : undefined;
    const underlays = entry.read ? entry.underlays : undefined;
    xrefs[name] =
      linked || images !== undefined || underlays !== undefined
        ? {
            drawing: layered,
            ...(linked && { xrefs: nested.xrefs }),
            ...(images !== undefined && { images }),
            ...(underlays !== undefined && { underlays }),
          }
        : layered;
  }

  return { drawing, sources: { model, layouts }, xrefs, handles };
}

export function pictureAPI(call) {
  function convert(read, options) {
    record(read);
    record(options);
    const { layout, file, pageSizes = {}, xrefs } = options;

    if ((layout !== undefined && !isString(layout)) || (file !== undefined && !isString(file)))
      throw decline;
    const refs = references(xrefs, new Set());

    const input = { read, layout, file, pageSizes, xrefs: refs, supplied: supplied(read) };
    let data = readBytes(input, true);

    if (!data) throw decline;
    check(read);

    if (checkRefs(refs)) {
      data = readBytes(input, true);

      if (!data) throw decline;
    }

    const result = requestBytes(
      call,
      "tsdraft_picture",
      data,
      Math.min(2 << 20, 1024 + data.length),
      128 << 20,
    );

    if (!result) throw decline;
    const { drawing, xrefs: library, notes } = JSON.parse(decoder.decode(result));
    Object.setPrototypeOf(notes.approximate, null);
    Object.setPrototypeOf(notes.notDrawn, null);

    return { ...restore(drawing, library, read, options, new WeakMap()), notes };
  }

  return {
    pictureDrawing(read, options = {}) {
      try {
        return convert(read, options);
      } catch (error) {
        if (error !== decline) throw error;

        return pictureDrawing(read, options);
      }
    },
  };
}
