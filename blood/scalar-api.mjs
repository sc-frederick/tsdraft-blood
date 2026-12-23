// Numeric requests carry the actual IEEE-754 bits, including signed zeros.
// No entity, point array or live arrowhead object crosses the byte ABI.
import { idHandle } from "../src/handles.ts";
import { matchedIndex, storedColor, heldColor } from "../src/colors.ts";
import { fifteenDigits } from "../src/format.ts";
import { leaderArrowheadInfo, LEADER_ARROWHEADS } from "../src/arrowheads.ts";
import { heldByBlock } from "../src/leaders.ts";
import { sweep, isFitSpline } from "../src/drawing.ts";
import { isString, isNumber, isObjectOrArray } from "../src/guards.ts";
import { isProxy } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const symbol = "tsdraft_scalar";

function view(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
}

function numeric(op, value) {
  const input = new Uint8Array(9);
  input[0] = op;
  view(input).setFloat64(1, value, true);

  return input;
}

function colorInput(op, c) {
  if (op !== 2) {
    if (c === undefined || c === "ByLayer") return Uint8Array.of(op, 0);

    if (c === "ByBlock") return Uint8Array.of(op, 1);

    if (isNumber(c)) return numeric(op, c);
  }

  if (isProxy?.(c) || !Array.isArray(c) || c.length !== 3) return;
  const input = new Uint8Array(4);
  input[0] = op;

  for (let i = 0; i < 3; i++) {
    const item = Object.getOwnPropertyDescriptor(c, i);

    if (!item || !("value" in item)) return;
    const v = item.value;

    if (!Number.isInteger(v) || v < 0 || v > 255) return;
    input[i + 1] = v;
  }

  return input;
}

// The reference maps in source order. A getter on one item could change
// the next item before map visits it. Leave those lists and custom map
// implementations to the original method, without reading any getters.
function kindInput(items) {
  if (
    isProxy?.(items) ||
    !Array.isArray(items) ||
    items.length > 1000000 ||
    Object.getPrototypeOf(items) !== Array.prototype ||
    Object.hasOwn(items, "map") ||
    Object.hasOwn(items, "constructor")
  )
    return;
  const names = [];
  let size = 5;

  for (let i = 0; i < items.length; i++) {
    const attr = Object.getOwnPropertyDescriptor(items, i);

    if (!attr || !("value" in attr)) return;
    const e = attr.value;

    if (!isObjectOrArray(e) || isProxy?.(e)) return;
    const kind = Object.getOwnPropertyDescriptor(e, "kind");

    if (!kind || !isString(kind.value) || kind.value.length > 63) return;

    for (const key of Reflect.ownKeys(e)) {
      const d = Object.getOwnPropertyDescriptor(e, key);

      if (d?.enumerable && !("value" in d)) return;
    }

    names.push(kind.value);
    size += 1 + kind.value.length;
  }

  const input = new Uint8Array(size);
  input[0] = 7;
  view(input).setUint32(1, names.length, true);
  let at = 5;

  for (const name of names) {
    input[at++] = name.length;

    for (let j = 0; j < name.length; j++) {
      const c = name.charCodeAt(j);

      if (c > 127) return;
      input[at++] = c;
    }
  }

  return input;
}

export function scalarAPI(call) {
  function ask(input, capacity = 8) {
    return requestBytes(call, symbol, input, capacity, 1000000);
  }

  function text(input) {
    const bytes = ask(input, 80);

    if (!bytes) return;
    const value = decoder.decode(bytes);

    if (value.startsWith("fail:")) throw new RangeError(value.slice(5));

    return value.slice(5);
  }

  function flag(input) {
    const result = ask(input);

    if (result) return result[0] !== 0;
  }

  return {
    idHandle(id) {
      if (!isString(id) || id.length > 4096) return idHandle(id);

      return text(encoder.encode("\x01" + id)) ?? idHandle(id);
    },
    matchedIndex(rgb) {
      const input = colorInput(2, rgb);

      return (input && ask(input)?.[0]) ?? matchedIndex(rgb);
    },
    storedColor(color) {
      const input = colorInput(3, color);
      const bytes = input && ask(input);

      if (!bytes) return storedColor(color);

      if (bytes.length === 1) return;

      if (bytes.length === 5) return { index: bytes[0], rgb: view(bytes).getUint32(1, true) };

      return { index: view(bytes).getFloat64(0, true) };
    },
    heldColor(color) {
      const input = colorInput(4, color);
      const bytes = input && ask(input);

      return bytes ? view(bytes).getFloat64(0, true) : heldColor(color);
    },
    fifteenDigits(value) {
      if (!isNumber(value)) return fifteenDigits(value);

      return text(numeric(5, value)) ?? fifteenDigits(value);
    },
    leaderArrowheadInfo(name) {
      if (!isString(name) || name.length > 13) return leaderArrowheadInfo(name);
      const valid = flag(encoder.encode("\x06" + name));

      if (valid === undefined || valid !== Object.hasOwn(LEADER_ARROWHEADS, name))
        return leaderArrowheadInfo(name);

      return valid ? LEADER_ARROWHEADS[name] : undefined;
    },
    heldByBlock(entities) {
      const input = kindInput(entities);
      const flags = input && ask(input, Math.max(5, entities.length));

      if (!flags) return heldByBlock(entities);

      return entities.map((e, i) => (flags[i] ? { ...e, transparency: "ByBlock" } : e));
    },
    sweep(startAngle, endAngle) {
      if (!isNumber(startAngle) || !isNumber(endAngle)) return sweep(startAngle, endAngle);
      const input = new Uint8Array(17);
      const data = view(input);
      input[0] = 8;
      data.setFloat64(1, startAngle, true);
      data.setFloat64(9, endAngle, true);
      const result = ask(input);

      return result ? view(result).getFloat64(0, true) : sweep(startAngle, endAngle);
    },
    isFitSpline(spline) {
      // Read fitPoints once, including inherited properties and accessors.
      if (spline === null || spline === undefined) return isFitSpline(spline);
      const field = spline.fitPoints;
      const tag = field === undefined ? 0 : field === null ? 1 : isObjectOrArray(field) ? 2 : 3;

      return flag(Uint8Array.of(9, tag)) ?? isFitSpline({ fitPoints: field });
    },
  };
}
