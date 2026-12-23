import * as fills from "../src/fills.ts";
import { isNumber, isString, isPlainRecord } from "../src/guards.ts";
import * as images from "../src/images.ts";
import { layerKey } from "../src/layers.ts";
import { filled, isFinitePoint } from "../src/shape.ts";
import * as pages from "../src/underlays.ts";
import { isProxy, readBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const limit = 32 << 20;
const symbol = "tsdraft_media";
const declined = Symbol("declined");

// The numeric calls never read a getter or run a caller's iterator
// before deciding whether to use the original implementation.
function point(p) {
  return !isProxy?.(p) && isFinitePoint(p) && Object.getPrototypeOf(p) === Array.prototype;
}

function color(c) {
  if (
    isProxy?.(c) ||
    !Array.isArray(c) ||
    Object.getPrototypeOf(c) !== Array.prototype ||
    c.length !== 3 ||
    Reflect.ownKeys(c).length !== 4
  )
    return false;

  return [0, 1, 2].every((i) => Number.isFinite(Object.getOwnPropertyDescriptor(c, i)?.value));
}

function snapshot(value) {
  const bytes = readBytes(value, true);

  if (bytes && bytes.length <= limit) return bytes;
}

function lists(drawing) {
  return [
    drawing.entities,
    ...filled(drawing.layouts ?? []).map((s) => s.entities),
    ...filled(drawing.blocks ?? []).map((s) => s.entities),
  ];
}

export function mediaAPI(call) {
  function packet(op, payload) {
    if (!payload || payload.length > limit) return declined;
    const bytes = new Uint8Array(1 + payload.length);
    bytes[0] = op;
    bytes.set(payload, 1);

    const result = requestBytes(
      call,
      symbol,
      bytes,
      Math.min(8 << 20, 128 + bytes.length * 2),
      128 << 20,
    );

    if (!result) return declined;

    return JSON.parse(decoder.decode(result)).v;
  }

  const ask = (op, value) => packet(op, snapshot(value));

  const text = (op, s) =>
    isString(s) && s.length <= limit && s.isWellFormed() ? packet(op, encoder.encode(s)) : declined;

  function unary(op, fn) {
    return (value) => {
      const input = value === undefined && [39, 42, 43, 44].includes(op) ? null : value;
      const result = op <= 20 ? text(op, op < 15 ? "" : value) : ask(op, input);

      if (result === declined) return fn(value);

      return result ?? undefined;
    };
  }

  function numeric(op, values, size) {
    const bytes = new Uint8Array(1 + 8 * values.length);
    const input = new DataView(bytes.buffer);
    bytes[0] = op;

    for (let i = 0; i < values.length; i++) input.setFloat64(1 + i * 8, values[i], true);
    const out = call(symbol, bytes, size * 8, true);

    if (out?.length !== 8 * size) return;
    const view = new DataView(out.buffer, out.byteOffset, out.length);

    return Array.from({ length: size }, (_, i) => view.getFloat64(i * 8, true));
  }

  function transform(op, fn) {
    return (...points) => {
      if (points.length === (op <= 2 ? 5 : 4) && points.every(point)) {
        const result = numeric(op, points.flat(), 2);

        if (result) return result;
      }

      return fn(...points);
    };
  }

  function underlayColor(rgb, look) {
    if (
      color(rgb) &&
      !isProxy?.(look) &&
      isPlainRecord(look) &&
      Number.isFinite(look.fade) &&
      Number.isFinite(look.contrast)
    ) {
      const result = numeric(5, [...rgb, look.fade, look.contrast, look.monochrome ? 1 : 0], 3);

      if (result) return result;
    }

    return pages.underlayColor(rgb, look);
  }

  function rgbNumber(rgb) {
    return (color(rgb) && numeric(6, rgb, 1))?.[0] ?? fills.rgbNumber(rgb);
  }

  function tintColor(rgb, tint) {
    if (color(rgb) && Number.isFinite(tint)) {
      const result = numeric(7, [...rgb, tint], 3);

      if (result) return result;
    }

    return fills.tintColor(rgb, tint);
  }

  // Only the kinds are needed to walk a space. A drawing can contain
  // large curves, tables and image clips that need never cross the ABI.
  function kindsOf(source) {
    if (
      isProxy?.(source) ||
      Object.getPrototypeOf(source) !== Array.prototype ||
      Object.hasOwn(source, Symbol.iterator) ||
      source.length > 500000
    )
      return;

    const kinds = [];

    for (let i = 0; i < source.length; i++) {
      const e = Object.getOwnPropertyDescriptor(source, i)?.value;

      if (!e || isProxy?.(e)) return;
      const field = Object.getOwnPropertyDescriptor(e, "kind");

      if (!isString(field?.value)) return;
      kinds.push(field.value);
    }

    return kinds;
  }

  function* selected(drawing, op, kind) {
    for (const list of lists(drawing)) {
      const source = filled(list ?? []);
      const kinds = kindsOf(source);
      const hits = kinds && ask(op, kinds);

      if (!hits || hits === declined) {
        for (const item of source) if (item.kind === kind) yield item;
        continue;
      }

      if (!hits.length) continue;

      yield source[hits[0]];
      // Between yields an edit can replace a later entity or append one.
      // Use the native result for unchanged kinds and recheck edited ones.
      let next = 1;

      for (let i = hits[0] + 1; i < source.length; i++) {
        const item = source[i];
        const current = item.kind;
        const matched = i === hits[next];

        if (matched) next++;

        if (current === kinds[i] ? matched : current === kind) yield item;
      }
    }
  }

  const generated = new WeakSet();

  function drawing(op, kind) {
    return (drawing) => {
      const it = selected(drawing, op, kind);
      generated.add(it);

      return it;
    };
  }

  function wipeoutCount(drawing) {
    let count = 0;

    for (const list of lists(drawing)) {
      const source = filled(list ?? []);
      const kinds = kindsOf(source);
      const n = kinds ? ask(26, kinds) : declined;

      if (n === declined) {
        for (const item of source) if (item.kind === "wipeout") count++;
      } else count += n;
    }

    return count;
  }

  // User iterators can change or invalidate a yielded object on resume.
  // Only consume known generators or ordinary collections ahead of time.
  function definitions(op, fn) {
    return (items) => {
      if (isProxy?.(items)) return fn(items);
      let list = items;

      if (
        generated.has(items) ||
        (items instanceof Set &&
          Object.getPrototypeOf(items) === Set.prototype &&
          !Object.hasOwn(items, Symbol.iterator))
      )
        list = Array.from(items);

      if (!Array.isArray(list)) return fn(items);
      const result = ask(op, list);

      return result === declined ? fn(list) : result;
    };
  }

  function imageClip(image) {
    const result = ask(29, image);

    if (result === declined) return images.imageClip(image);

    // A polygon closed by the writer repeats its first point by reference.
    if (result.type === 2 && result.points.length > image.clip.length)
      result.points[result.points.length - 1] = result.points[0];

    return result;
  }

  function wholeImageClip(type, points, pixels) {
    const result = ask(35, { type, points, pixels });

    return result === declined ? images.wholeImageClip(type, points, pixels) : result;
  }

  function underlayDefinitionHandle(path, page) {
    const result = ask(21, [path, page]);

    return result === declined ? pages.underlayDefinitionHandle(path, page) : result;
  }

  function patternFinder(patterns) {
    const list = patterns ?? [];

    if (!snapshot(list) || !Array.isArray(list)) return fills.patternFinder(patterns);

    const keys = ask(
      47,
      list.map((p) => p?.name),
    );

    if (keys === declined) return fills.patternFinder(patterns);
    const named = new Map();

    keys.forEach((key, i) => {
      if (!named.has(key)) named.set(key, list[i]);
    });

    return (name) => {
      const key = text(20, name);

      return named.get(key === declined ? layerKey(name) : key);
    };
  }

  function hatchLines(hatch, patternOf) {
    if (!snapshot(hatch) || !hatch) return fills.hatchLines(hatch, patternOf);
    const choice = hatch.pattern;
    const named = !isNumber(choice?.spacing) && isString(choice?.name);

    // The callback runs after reading angle and origin and before scale.
    const pattern = named
      ? {
          name: choice.name,
          angle: choice.angle,
          origin: Array.isArray(choice.origin) ? choice.origin.slice() : choice.origin,
        }
      : choice;

    const definition = named ? patternOf(pattern.name) : undefined;

    if (named && definition !== undefined) pattern.scale = choice.scale;
    const result = ask(48, { pattern, definition });

    if (result === declined) return fills.hatchLines({ pattern }, () => definition);

    if (!result) return;

    // Both user-defined families start at the very same origin.
    if (result.crossed) result.lines[1].base = result.lines[0].base;

    return result;
  }

  return {
    toImagePixels: transform(1, images.toImagePixels),
    fromImagePixels: transform(2, images.fromImagePixels),
    toPage: transform(3, pages.toPage),
    fromPage: transform(4, pages.fromPage),
    underlayColor,
    rgbNumber,
    tintColor,
    imageDictionaryHandle: unary(8, images.imageDictionaryHandle),
    rasterVariablesHandle: unary(9, images.rasterVariablesHandle),
    underlayDictionaryHandle: unary(10, pages.underlayDictionaryHandle),
    underlayFrameVariableHandle: unary(11, pages.underlayFrameVariableHandle),
    wipeoutVariablesHandle: unary(12, fills.wipeoutVariablesHandle),
    variableDictionaryHandle: unary(13, fills.variableDictionaryHandle),
    wipeoutFrameVariableHandle: unary(14, fills.wipeoutFrameVariableHandle),
    writtenImagePath: unary(15, images.writtenImagePath),
    imagePathKey: unary(16, images.imagePathKey),
    underlayPathKey: unary(17, pages.underlayPathKey),
    imageDefinitionHandle: unary(18, images.imageDefinitionHandle),
    imageReactorHandle: unary(19, images.imageReactorHandle),
    underlayDefinitionHandle,
    imageDefinitions: definitions(22, images.imageDefinitions),
    underlayDefinitions: definitions(23, pages.underlayDefinitions),
    drawingImages: drawing(24, "image"),
    drawingUnderlays: drawing(25, "underlay"),
    wipeoutCount,
    imageVectors: unary(27, images.imageVectors),
    imageCorners: unary(28, images.imageCorners),
    imageClip,
    imageFrame: unary(30, images.imageFrame),
    underlayVectors: unary(31, pages.underlayVectors),
    underlayCorners: unary(32, pages.underlayCorners),
    underlayClip: unary(33, pages.underlayClip),
    underlayFrame: unary(34, pages.underlayFrame),
    wholeImageClip,
    pageOf: unary(36, pages.pageOf),
    missingLines: unary(37, pages.missingLines),
    underlayFlags: unary(38, pages.underlayFlags),
    underlayFrameValue: unary(39, pages.underlayFrameValue),
    wipeoutPicture: unary(40, fills.wipeoutPicture),
    wipeoutClip: unary(41, fills.wipeoutClip),
    maskOf: unary(42, fills.maskOf),
    dimensionMask: unary(43, fills.dimensionMask),
    gradientWritten: unary(44, fills.gradientWritten),
    gradientPicture: unary(45, fills.gradientPicture),
    loopBulged: unary(46, fills.loopBulged),
    patternFinder,
    hatchLines,
  };
}
