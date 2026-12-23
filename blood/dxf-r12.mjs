import { dxfText, fmt, writtenAngle } from "../src/format.ts";
import { layerZeroFirst } from "../src/layers.ts";
import { DrawingError, lint } from "../src/lint.ts";

// Keep the input and ASCII result below the string limit on Node.
const limit = 500_000_000;
const decoder = new TextDecoder();

// The two counts precede the layer records (name, color), then the entity
// records (tag, original layer spelling, fields). Only escaped text needs
// more than a byte for its length. All multi-byte integers are little-endian.
export function toDXFR12(drawing, encode) {
  const errors = lint(drawing, { version: "R12" }).filter(
    (d) => d.severity === "error" || d.rule === "check-capped",
  );

  if (errors.length > 0) throw new DrawingError(errors);

  let input = new Uint8Array(1024);
  let at = 0;

  function reserve(n) {
    if (at + n <= input.length) return;

    if (at + n > limit) throw new RangeError("R12 drawing exceeds the byte limit");
    const next = new Uint8Array(Math.min(limit, Math.max(input.length * 2, at + n)));
    next.set(input);
    input = next;
  }

  function byte(value) {
    reserve(1);
    input[at++] = value;
  }

  function word(value) {
    reserve(4);
    input[at++] = value;
    input[at++] = value >>> 8;
    input[at++] = value >>> 16;
    input[at++] = value >>> 24;
  }

  function field(value, long = false) {
    if (long) word(value.length);
    else byte(value.length);
    reserve(value.length);

    for (let i = 0; i < value.length; i++) input[at++] = value.charCodeAt(i);
  }

  function point([x, y]) {
    field(fmt(x));
    field(fmt(y));
  }

  word(drawing.layers.length);
  word(drawing.entities.length);

  for (const layer of layerZeroFirst(drawing.layers)) {
    field(layer.name);
    byte(layer.color);
  }

  // Bound extra DXF bytes for sections and tables, group codes, and the
  // second copy of a polyline's layer in SEQEND. Vertices repeat it too.
  let extra = 320 + 48 * drawing.layers.length + 96 * drawing.entities.length;

  for (const e of drawing.entities) {
    switch (e.kind) {
      case "line":
        byte(1);
        field(e.layer);
        point(e.from);
        point(e.to);
        break;
      case "polyline":
        byte(2);
        field(e.layer);
        byte(e.closed ? 1 : 0);
        word(e.points.length);
        extra += (40 + e.layer.length) * e.points.length;

        for (const p of e.points) point(p);
        break;
      case "circle":
      case "arc":
        byte(e.kind === "circle" ? 3 : 4);
        field(e.layer);
        point(e.center);
        field(fmt(e.radius));

        if (e.kind === "arc") {
          field(fmt(writtenAngle(e.startAngle)));
          field(fmt(writtenAngle(e.endAngle)));
        }

        break;
      case "text":
        byte(5);
        field(e.layer);
        point(e.at);
        field(fmt(e.height));
        field(dxfText(e.value, true), true);
        // A nonzero rotation that prints as zero still gets group 50.
        byte(e.rotation === 0 ? 0 : 1);

        if (e.rotation !== 0) field(fmt(e.rotation));
        break;
      default:
        throw new RangeError("Unsupported R12 entity");
    }
  }

  return decoder.decode(encode(input.subarray(0, at), Math.min(limit, at + extra)));
}
