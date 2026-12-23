// Keep the SVG on the host. The engine receives just its viewBox and
// numerical arguments, even for a picture with embedded raster data.
import { isBoolean, isString } from "../src/guards.ts";
import { isProxy } from "./dwg-snapshot.mjs";

const symbol = "tsdraft_cli_frame";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const attribute = 'viewBox="';
const background = /<rect data-background="" x="[^"]+" y="[^"]+" width="[^"]+" height="[^"]+"/;

function header(svg) {
  if (!isString(svg) || !svg.startsWith("<svg")) return;

  const head = svg.slice(0, 4096);
  const index = head.indexOf(attribute);

  if (index < 0) return;
  const start = index + attribute.length;
  const end = head.indexOf('"', start);

  if (end <= start || end - start > 515 || end > head.indexOf(">")) return;

  return { start, end, box: head.slice(index, end + 1) };
}

// Reading an accessor, running a custom iterator or touching a proxy here
// would change what the reference worker sees on fallback.
function point(value) {
  if (
    isProxy?.(value) ||
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    value.length !== 2 ||
    Object.hasOwn(value, Symbol.iterator) ||
    Array.prototype[Symbol.iterator] !== Array.prototype.values
  )
    return;

  const x = Object.getOwnPropertyDescriptor(value, "0")?.value;
  const y = Object.getOwnPropertyDescriptor(value, "1")?.value;

  if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
}

function request(call, op, box, args, capacity) {
  const text = encoder.encode(box);
  const offset = 1 + args.length * 8;
  const input = new Uint8Array(offset + text.length);
  const data = new DataView(input.buffer);

  input[0] = op;

  for (let i = 0; i < args.length; i++) data.setFloat64(1 + i * 8, args[i], true);

  input.set(text, offset);

  return call(symbol, input, capacity, true);
}

export function cliFrameAPI(call) {
  function framed(svg, fallback) {
    const head = header(svg);

    if (!head) return fallback(svg);
    const patch = request(call, 0, head.box, [], 512);

    if (!patch || patch.length <= 32) return fallback(svg);
    const data = new DataView(patch.buffer, patch.byteOffset, 32);
    const [window, rect] = decoder.decode(patch.subarray(32)).split("\n");

    if (!window || !rect) return fallback(svg);
    // Search the original string so matching the background never has
    // to flatten a new copy of a potentially large document.
    const match = background.exec(svg);

    if (match && match.index < head.end) return fallback(svg);

    const tail = match
      ? svg.slice(head.end, match.index) +
        '<rect data-background="" ' +
        rect +
        svg.slice(match.index + match[0].length)
      : svg.slice(head.end);

    return {
      svg: svg.slice(0, head.start) + window + tail,
      min: [data.getFloat64(0, true), data.getFloat64(8, true)],
      max: [data.getFloat64(16, true), data.getFloat64(24, true)],
    };
  }

  function fitted(svg, width, fallback) {
    const head = header(svg);

    if (!head || !Number.isFinite(width)) return fallback(svg, width);
    const reply = request(call, 1, head.box, [width], 24);

    if (reply?.length !== 24) return fallback(svg, width);
    const data = new DataView(reply.buffer, reply.byteOffset, 24);

    return {
      width: data.getFloat64(0, true),
      across: data.getFloat64(8, true),
      down: data.getFloat64(16, true),
    };
  }

  function farFromOrigin(min, max, svg, width, older, fallback) {
    const head = header(svg);
    const pixels = width === undefined ? 1600 : width;

    if (head && Number.isFinite(pixels) && (older === undefined || isBoolean(older))) {
      const low = point(min);
      const high = point(max);

      if (low && high) {
        const reply = request(call, older ? 3 : 2, head.box, [pixels, ...low, ...high], 1024);

        if (reply?.length === 1 && reply[0] === 0) return [];

        if (reply?.length > 4) {
          return [
            {
              rule: "picture-far-from-origin",
              severity: "warning",
              message: decoder.decode(reply),
              bounds: { min: low, max: high },
            },
          ];
        }
      }
    }

    return fallback(min, max, svg, width, older);
  }

  return { framed, fitted, farFromOrigin };
}
