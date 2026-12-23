import { written } from "../src/format.ts";
import * as reference from "../src/polylines.ts";
import { filled } from "../src/shape.ts";

// Keep tsdraft's exact decimal tie handling at the boundary. The original
// points count towards the box even if their written coordinates differ.
const vertex = 56;

function number(value) {
  return Number.isFinite(value) ? written(value) : 0;
}

function putPoint(view, at, x, y) {
  view.setFloat64(at, x, true);
  view.setFloat64(at + 8, y, true);
}

function dataView(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function polylineInput(entity, points) {
  const closed = !!entity.closed;
  const sides = points.length - (closed ? 0 : 1);
  const whole = entity.points.length === points.length;

  const each = (list) =>
    whole && Array.isArray(list) && list.length === sides && filled(list).length === sides
      ? list
      : undefined;

  const bulges = each(entity.bulges);
  const widths = each(entity.widths);
  const constant = number(entity.width);
  const bytes = new Uint8Array(8 + vertex * points.length);
  const view = dataView(bytes);
  bytes[0] = closed ? 1 : 0;

  for (let i = 0; i < points.length; i++) {
    const point = points[i];

    if (!Array.isArray(point)) return undefined;
    const [x, y] = point;

    if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
    const at = 8 + i * vertex;
    putPoint(view, at, x, y);
    putPoint(view, at + 16, written(x), written(y));

    if (i === sides) break;
    view.setFloat64(at + 32, number(bulges?.[i]), true);
    const pair = widths?.[i];

    if (Array.isArray(pair)) putPoint(view, at + 40, number(pair[0]), number(pair[1]));
    else putPoint(view, at + 40, constant, constant);
  }

  return bytes;
}

export function geometryAPI(call) {
  return {
    polylineBox(entity) {
      const points = filled(entity.points);

      if (points.length === 0) return undefined;

      // Leave room for both slices in the engine's 32-bit address space.
      if (points.length > (0xffffffff - 40) / vertex) return reference.polylineBox(entity);
      const input = polylineInput(entity, points);
      const bytes = input && call("tsdraft_geometry", input, 32, true);

      if (!bytes) return reference.polylineBox(entity);
      const box = dataView(bytes);

      return [0, 8, 16, 24].map((at) => box.getFloat64(at, true));
    },

    bulgeThrough(from, through, to) {
      const input = new Uint8Array(56);
      input[0] = 2;
      const view = dataView(input);
      let at = 8;

      for (const p of [from, through, to]) {
        if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
          return reference.bulgeThrough(from, through, to);
        }

        putPoint(view, at, p[0], p[1]);
        at += 16;
      }

      const bytes = call("tsdraft_geometry", input, 8, true);

      if (!bytes) return reference.bulgeThrough(from, through, to);

      if (bytes.length === 1) {
        throw new RangeError(
          bytes[0] === 1
            ? "An arc through three points needs three different points"
            : "No arc passes through three points on one line, the middle one not between the others",
        );
      }

      return dataView(bytes).getFloat64(0, true);
    },
  };
}
