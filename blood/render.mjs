import { sweep } from "../src/drawing.ts";
import { filled } from "../src/shape.ts";
import { renderSvg } from "../src/svg.ts";
import { declinedView } from "./views.mjs";

// Each record starts with kind, matrix length, sweep flag, large-arc flag,
// and a little-endian u32 point count. All following numbers are LE doubles.
function renderBatch(items, call, decoder) {
  let size = 0;
  let capacity = 0;
  const records = [];

  for (const { entity: e, matrix, axes } of items) {
    let kind;
    let points;
    let extra = 0;

    if (e.kind === "line") {
      kind = 1;
      points = [e.from, e.to];
    } else if (e.kind === "polyline") {
      kind = e.closed ? 3 : 2;
      points = filled(e.points);
    } else {
      if (!Number.isFinite(e.radius)) return undefined;
      kind = e.kind === "circle" ? 4 : 5;
      points = [e.center];
      extra = e.kind === "circle" ? 3 : 8;
    }

    size += 8 * (1 + (matrix?.length ?? 0) + 2 * points.length + extra);
    // Each coordinate fits in 31 ASCII bytes. Allow room for a complete arc as well.
    capacity += 256 + 64 * points.length;
    records.push({ kind, e, points, matrix, axes });
  }

  const data = new Uint8Array(size);
  const view = new DataView(data.buffer);
  let at = 0;

  function number(value) {
    view.setFloat64(at, value, true);
    at += 8;
  }

  for (const { kind, e, points, matrix, axes } of records) {
    data[at] = kind;
    data[at + 1] = matrix?.length ?? 0;
    data[at + 2] = axes?.sweep ?? 0;
    data[at + 3] = e.kind === "arc" && sweep(e.startAngle, e.endAngle) > 180 ? 1 : 0;
    view.setUint32(at + 4, points.length, true);
    at += 8;

    if (matrix) for (const value of matrix) number(value);

    for (const p of points) {
      if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return undefined;
      number(p[0]);
      number(p[1]);
    }

    if (axes) {
      number(axes.rx);
      number(axes.ry);
      number(axes.turn);
    }

    if (e.kind === "arc") {
      number(e.radius);

      // Keep the host's trig functions. A last-bit difference can move
      // an endpoint across a rounding boundary at large radii.
      for (const angle of [e.startAngle, e.endAngle]) {
        const radians = (angle * Math.PI) / 180;
        number(Math.cos(radians));
        number(Math.sin(radians));
      }
    }
  }

  let bytes;

  try {
    bytes = call("tsdraft_render", data, capacity, true);
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }

  if (!bytes) return undefined;

  const tags = decoder.decode(bytes).split("\n");

  return tags.length === items.length ? tags : undefined;
}

export function toSVG(drawing, options, call, parse, views) {
  const decoder = new TextDecoder();

  const render = (items) => renderBatch(items, call, decoder);

  try {
    return renderSvg(drawing, options, render, parse, views);
  } catch (error) {
    if (error !== declinedView) throw error;

    return renderSvg(drawing, options, render, parse);
  }
}
