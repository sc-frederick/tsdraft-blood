import { FONT_METRICS_RANGES } from "../src/font-metrics.ts";
import { designUnit, STANDARD_FONT } from "../src/fonts.ts";
import { written } from "../src/format.ts";
import { isNumber, isString } from "../src/guards.ts";
import { fontMetrics, layoutText, measureText, textStartOffset } from "../src/measure.ts";
import { MIDDLE_INK } from "../src/middle-ink.ts";
import { textInk } from "../src/text-font.ts";

const glyphSize = 56;
const faceSize = 40 + 192 * glyphSize;
const headerSize = 72;
const resultSize = 144;
const packed = new WeakMap();

export function faceTable(metrics, font, supplied) {
  const found = packed.get(metrics);

  if (found) return found;

  const bytes = new Uint8Array(faceSize);
  const view = new DataView(bytes.buffer);
  const ink = supplied ? undefined : MIDDLE_INK[font];

  view.setFloat64(0, metrics.below, true);

  if (ink) {
    view.setFloat64(8, designUnit(font), true);
    view.setFloat64(16, ink.tilde[0], true);
    view.setFloat64(24, ink.tilde[1], true);
  }

  bytes[32] = supplied ? 2 : font.endsWith(".shx") ? 1 : 0;

  let i = 0;

  for (const [first, last] of FONT_METRICS_RANGES) {
    for (let code = first; code <= last; code++, i++) {
      const character = String.fromCharCode(code);
      const row = 40 + i * glyphSize;
      view.setFloat64(row, metrics.heads[i], true);
      view.setFloat64(row + 8, metrics.advances[i], true);
      view.setFloat64(row + 16, metrics.tails[i], true);

      if (supplied) {
        view.setFloat64(row + 24, metrics.low[i], true);
        view.setFloat64(row + 32, metrics.high[i], true);
        bytes[row + 48] = Number(metrics.available[i]);
        bytes[row + 49] = Number(/[\p{Sk}∅]/u.test(character));
      } else {
        view.setFloat64(row + 24, ink.bottoms[character] ?? metrics.bottoms[i], true);
        view.setFloat64(row + 32, metrics.stackTops[i], true);
        view.setFloat64(row + 40, metrics.tops[i], true);
        bytes[row + 48] = 1;
        bytes[row + 49] = Number(ink.last.includes(character));
      }
    }
  }

  packed.set(metrics, bytes);

  return bytes;
}

const alignments = ["left", "center", "right", "middle"];
const vertical = ["baseline", "top", "middle", "bottom"];

function record(text, place, faces) {
  const { value, height, widthFactor, obliqueAngle, fileFont, font, align, valign } = text;

  // Retain JS coercions and errors on inputs outside the public types.
  if (!isString(value) || !isNumber(height)) return undefined;
  const at = place ? (text.at ?? [0, 0]) : [0, 0];

  if (!Array.isArray(at) || !isNumber(at[0]) || !isNumber(at[1])) return undefined;
  const supplied = textInk(fileFont);
  const { known, metrics } = supplied ? { known: true, metrics: supplied } : fontMetrics(font);

  if (!faces.has(metrics)) {
    const name = known ? (font ?? STANDARD_FONT) : STANDARD_FONT;
    faces.set(metrics, { index: faces.size, bytes: faceTable(metrics, name, supplied) });
  }

  const rotation = place ? (text.rotation ?? 0) : 0;
  const turn = ((Number.isInteger(rotation) ? rotation : written(rotation)) * Math.PI) / 180;

  return {
    value,
    face: faces.get(metrics).index,
    align: Math.max(0, alignments.indexOf(align)),
    valign: Math.max(0, vertical.indexOf(valign)),
    unknown: !known || (fileFont !== undefined && !supplied),
    height,
    width: widthFactor ?? 1,
    tangent: Math.tan(((obliqueAngle ?? 0) * Math.PI) / 180),
    x: at[0],
    y: at[1],
    cos: Math.cos(turn),
    sin: Math.sin(turn),
  };
}

// A batch crosses the ABI once, with one copy of each distinct face. Keep
// UTF-16 code units intact so Blood can distinguish pairs and lone surrogates.
function batch(call, records, faces) {
  let size = 8 + faces.size * faceSize;

  for (const r of records) size += headerSize + 2 * r.value.length;
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, records.length, true);
  view.setUint32(4, faces.size, true);
  let pos = 8;

  for (const { bytes: face } of faces.values()) {
    bytes.set(face, pos);
    pos += faceSize;
  }

  for (const r of records) {
    view.setUint32(pos, r.value.length, true);
    view.setUint32(pos + 4, r.face, true);
    bytes[pos + 8] = r.align;
    bytes[pos + 9] = r.valign;
    bytes[pos + 10] = Number(r.unknown);
    view.setFloat64(pos + 16, r.height, true);
    view.setFloat64(pos + 24, r.width, true);
    view.setFloat64(pos + 32, r.tangent, true);
    view.setFloat64(pos + 40, r.x, true);
    view.setFloat64(pos + 48, r.y, true);
    view.setFloat64(pos + 56, r.cos, true);
    view.setFloat64(pos + 64, r.sin, true);
    pos += headerSize;

    for (let i = 0; i < r.value.length; i++, pos += 2) {
      view.setUint16(pos, r.value.charCodeAt(i), true);
    }
  }

  const result = call("tsdraft_measure", bytes, resultSize * records.length);

  return new DataView(result.buffer, result.byteOffset, result.byteLength);
}

function placed(view, pos) {
  const point = (i) => [view.getFloat64(pos + i, true), view.getFloat64(pos + i + 8, true)];

  return {
    length: view.getFloat64(pos + 64, true),
    corners: [point(72), point(88), point(104), point(120)],
    descent: view.getFloat64(pos + 48, true),
    approximate: view.getFloat64(pos + 56, true) !== 0,
  };
}

export function measureAPI(call) {
  function layout(text) {
    const faces = new Map();
    const r = record(text, false, faces);

    return r && batch(call, [r], faces);
  }

  function measureTexts(texts) {
    const faces = new Map();
    const records = [];
    const indices = [];
    const results = new Array(texts.length);

    for (let i = 0; i < texts.length; i++) {
      const r = record(texts[i], true, faces);

      if (r) {
        indices.push(i);
        records.push(r);
      } else {
        results[i] = measureText(texts[i]);
      }
    }

    if (records.length) {
      const view = batch(call, records, faces);

      for (let i = 0; i < indices.length; i++) results[indices[i]] = placed(view, i * resultSize);
    }

    return results;
  }

  return {
    measureTexts,
    measureText(text) {
      return measureTexts([text])[0];
    },
    layoutText(text) {
      const view = layout(text);

      if (!view) return layoutText(text);

      return {
        start: view.getFloat64(0, true),
        end: view.getFloat64(8, true),
        advance: view.getFloat64(16, true),
        advances: view.getFloat64(24, true),
        baseline: view.getFloat64(32, true),
        lean: view.getFloat64(40, true),
        descent: view.getFloat64(48, true),
        approximate: view.getFloat64(56, true) !== 0,
      };
    },
    textStartOffset(text) {
      const view = layout(text);

      if (!view) return textStartOffset(text);

      return view.getFloat64(56, true)
        ? undefined
        : [view.getFloat64(136, true), view.getFloat64(32, true)];
    },
    lineSpacing(height) {
      const bytes = new Uint8Array(16);
      new DataView(bytes.buffer).setFloat64(8, height, true);
      const result = call("tsdraft_measure", bytes, 8);

      return new DataView(result.buffer, result.byteOffset, result.byteLength).getFloat64(0, true);
    },
  };
}
