const encoder = new TextEncoder();

// A missing scale selects the points grammar for polylines and polygons.
export function parsePath(value, scale, call) {
  if (!call || value.length > 8_000_000) return undefined;
  const text = value.trim();
  const input = new Uint8Array(9 + text.length);
  input[0] = scale === undefined ? 80 : 68; // P or D
  new DataView(input.buffer).setFloat64(1, scale ?? 1, true);

  // toSVG writes ASCII. Leave Unicode whitespace to the reference parser.
  if (encoder.encodeInto(text, input.subarray(9)).read !== text.length) return undefined;

  // One 17-byte point per four characters at most. Allow four 49-byte
  // cubics per arc and decline larger subdivisions if the buffer fills.
  const size = text.includes("A") ? Math.max(512, 14 * text.length + 1) : 5 * text.length + 3;
  const bytes = call("tsdraft_path", input, size, true);

  if (!bytes) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 1;

  function point() {
    const x = view.getFloat64(at, true);
    const y = view.getFloat64(at + 8, true);
    at += 16;

    return [x, y];
  }

  const pieces = [];

  while (at < bytes.length) {
    const kind = String.fromCharCode(bytes[at++]);

    if (kind === "M" || kind === "L")
      pieces.push({ kind: kind === "M" ? "move" : "line", to: point() });
    else if (kind === "C") pieces.push({ kind: "curve", c1: point(), c2: point(), to: point() });
    else if (kind === "Z") pieces.push({ kind: "close" });
    else if (kind === "R") {
      const phi = view.getFloat64(at, true);
      at += 8;
      const [sin, cos] = point();

      if (sin !== Math.sin(phi) || cos !== Math.cos(phi)) return undefined;
    } else return undefined;
  }

  return pieces;
}
