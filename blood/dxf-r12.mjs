import { toDXFR12 as reference } from "../src/dxf-r12.ts";
import { lintAPI } from "./lint.mjs";
import { DrawingError } from "../src/lint.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const limit = 64 * 1024 * 1024;

// Only serialize the fields R12 can carry. Extra drawing metadata can include
// cycles, custom toJSON methods and R2018 options with their default values.
function point(p) {
  return [p[0], p[1]];
}

function entity(e) {
  const { kind, layer } = e;

  switch (kind) {
    case "line":
      return { kind, layer, from: point(e.from), to: point(e.to) };
    case "polyline":
      return { kind, layer, points: Array.from(e.points, point), closed: e.closed };
    case "circle":
      return { kind, layer, center: point(e.center), radius: e.radius };
    case "arc":
      return {
        kind,
        layer,
        center: point(e.center),
        radius: e.radius,
        startAngle: e.startAngle,
        endAngle: e.endAngle,
      };
    case "text":
      return {
        kind,
        layer,
        at: point(e.at),
        value: e.value,
        height: e.height,
        rotation: e.rotation,
      };
    default:
      throw new RangeError("Unsupported R12 entity");
  }
}

export function toDXFR12(drawing, call, lint = lintAPI(call).lint) {
  const errors = lint(drawing, { version: "R12" }).filter(
    (d) => d.severity === "error" || d.rule === "check-capped",
  );

  if (errors.length > 0) throw new DrawingError(errors);

  // Bound the space for repeated layer names, decimal coordinates and escaped
  // Unicode before allocating a contiguous copy for Blood.
  let size = 512 + 96 * drawing.layers.length + 320 * drawing.entities.length;
  let estimated = 128 + 64 * drawing.layers.length + 220 * drawing.entities.length;

  for (const e of drawing.entities) {
    if (e.kind === "polyline") {
      size += 128 * e.points.length;
      estimated += 55 * e.points.length;
    } else if (e.kind === "text") {
      size += 13 * e.value.length;
      estimated += 6 * e.value.length;
    }
  }

  if (estimated > limit) return reference(drawing);

  const json = JSON.stringify({
    format: 0,
    dxf: "R12",
    units: drawing.units,
    layers: Array.from(drawing.layers, ({ name, color }) => ({ name, color })),
    entities: Array.from(drawing.entities, entity),
  });

  const input = encoder.encode(json);
  const output = call("tsdraft_drawing_r12", input, size, true);

  // A valid TS drawing can exceed the standalone reader's record limits.
  return output ? decoder.decode(output) : reference(drawing);
}
