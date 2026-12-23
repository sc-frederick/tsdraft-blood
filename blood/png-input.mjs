// Only the PNG worker calls these. It owns the renderer and font files.
// Keep the command's original operations for unsupported inputs.
import { isString } from "../src/guards.ts";
import { plainBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const mb = 1024 * 1024;
const maxReply = 16 + 32 * mb;

function prepare(call, svg, width, faces, capHeight) {
  if (!isString(svg) || svg.length > 16 * mb || !svg.isWellFormed()) return;

  const settings = plainBytes({ width, faces, capHeight }, mb);

  if (!settings) return;
  const text = encoder.encode(svg);

  if (text.length > 16 * mb) return;
  const data = new Uint8Array(4 + settings.length + text.length);
  new DataView(data.buffer).setUint32(0, settings.length, true);
  data.set(settings, 4);
  data.set(text, 4 + settings.length);

  const reply = requestBytes(
    call,
    "tsdraft_png_input",
    data,
    Math.min(maxReply, text.length + Math.max(1024, Math.ceil(text.length / 4))),
    maxReply,
  );

  if (!reply) return;
  const view = new DataView(reply.buffer, reply.byteOffset, reply.length);

  return {
    source: decoder.decode(reply.subarray(16)),
    w: view.getFloat64(0, true),
    h: view.getFloat64(8, true),
  };
}

function measure(call, pixels, width, height, across, down) {
  if (
    !ArrayBuffer.isView(pixels) ||
    !(pixels instanceof Uint8Array) ||
    (Object.getPrototypeOf(pixels) !== Uint8Array.prototype &&
      Object.getPrototypeOf(pixels) !== globalThis.Buffer?.prototype) ||
    Object.hasOwn(pixels, "length") ||
    Object.hasOwn(pixels, "buffer") ||
    !(pixels.buffer instanceof ArrayBuffer) ||
    !Number.isSafeInteger(width) ||
    width <= 0 ||
    !Number.isSafeInteger(height) ||
    height <= 0 ||
    width * height > 16_000_000 ||
    pixels.length !== width * height * 4 ||
    !Number.isFinite(across) ||
    !Number.isFinite(down)
  )
    return;

  const data = new Uint8Array(24 + pixels.length);
  const view = new DataView(data.buffer);
  view.setUint32(0, width, true);
  view.setUint32(4, height, true);
  view.setFloat64(8, across, true);
  view.setFloat64(16, down, true);
  data.set(pixels, 24);
  const reply = call("tsdraft_coverage", data, 1024, true);

  if (reply) return JSON.parse(decoder.decode(reply));
}

export function pngInputAPI(call) {
  return {
    pngInput(svg, width, faces, capHeight, reference) {
      return prepare(call, svg, width, faces, capHeight) ?? reference(svg, width, faces, capHeight);
    },
    sheetCoverage(pixels, width, height, across, down, reference) {
      return (
        measure(call, pixels, width, height, across, down) ??
        reference(pixels, width, height, across, down)
      );
    },
  };
}
