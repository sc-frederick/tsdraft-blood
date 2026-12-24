// On hosts that can identify proxies, try a second projection for live lists
// that JSON cannot carry. Stop at the first hole, just as the lint walk does.
// Normal snapshots still enforce all other descriptor, size and alias guards.
import { isObjectOrArray, isPlainRecord } from "../src/guards.ts";
import { isProxy, plainBytes, drawingLimit } from "./dwg-snapshot.mjs";
import { lintContext } from "./lint-context.mjs";

const lists = [
  "layers",
  "linetypes",
  "patterns",
  "textStyles",
  "dimensionStyles",
  "leaderStyles",
  "tableStyles",
  "blocks",
  "xrefs",
  "layouts",
  "entities",
];

const refused = Symbol("unsupported live list");

export function arrayInput(drawing, options, snapshot) {
  if (!isProxy) return;
  const irregular = [];
  const seen = new WeakSet();
  let left = 8192;

  function data(value) {
    if (isProxy(value) || !isPlainRecord(value)) throw refused;

    if ((left -= Object.keys(value).length) < 0) throw refused;
  }

  function record(value, path, keys) {
    data(value);
    let copy;

    for (const key of keys) {
      if (!Object.hasOwn(value, key)) continue;
      const list = value[key];

      if (isProxy(list)) throw refused;

      if (!Array.isArray(list)) continue;
      const name = path ? path + "." + key : key;
      const prefix = project(list, key, name);

      if (prefix === list) continue;
      copy ??= { ...value };
      copy[key] = prefix;
    }

    return copy ?? value;
  }

  function project(list, key, path) {
    if (Object.getPrototypeOf(list) !== Array.prototype || seen.has(list)) throw refused;
    seen.add(list);
    const image = key === "pixels" || key === "clip";

    if (image && list.length > 64) throw refused;
    const copy = [];
    let changed = false;
    let i = 0;

    for (; i < list.length; i++) {
      if (--left < 0) throw refused;
      const field = Object.getOwnPropertyDescriptor(list, i);

      if (!field) {
        if (i in list) throw refused;
        break;
      }

      if (!("value" in field) || !field.enumerable) throw refused;
      const value = field.value;
      let item = value;

      // Reusing a bad record can suppress later diagnostics in the live walk.
      if (!image && key !== "points" && isObjectOrArray(value)) {
        if (seen.has(value)) throw refused;
        seen.add(value);
      }

      if (key === "blocks") item = record(value, path + "[" + i + "]", ["entities", "attributes"]);
      else if (key === "layouts")
        item = record(value, path + "[" + i + "]", ["entities", "viewports"]);
      else if (key === "loops") item = record(value, path + "[" + i + "]", ["points"]);
      else if (key === "attributes" && value === undefined) item = null;
      else if (key === "entities") {
        data(value);

        const at = path + "[" + i + "]";

        const kind = Object.hasOwn(value, "kind") ? value.kind : undefined;

        if (kind === "image") item = record(value, at, ["clip", "pixels"]);
        else if (kind === "polyline" || kind === "wipeout") item = record(value, at, ["points"]);
        else if (kind === "hatch") item = record(value, at, ["loops"]);
      }

      if (item !== value) changed = true;
      copy.push(item);
    }

    if (image) {
      // Pixel and clip rules also check the exact number of own keys.
      // Keep their lengths for the typed check and the original key
      // mismatch for the rule. Never turn a valid pair into a bad shape.
      const size = Reflect.ownKeys(list).length;

      if (size === list.length + 1) return list;

      if (i < list.length && (key !== "clip" || size !== i + 1)) throw refused;

      while (copy.length < list.length) copy.push(null);
    } else if (i === list.length) {
      if (!changed) return list;

      if (Reflect.ownKeys(list).length !== list.length + 1) throw refused;

      return copy;
    } else if (Object.hasOwn(list, "slice") || Object.hasOwn(list, "constructor")) throw refused;

    if (irregular.length === 64) throw refused;
    irregular.push(path);

    return copy;
  }

  try {
    const root = record(drawing, "", lists);

    if (!irregular.length) return;
    const input = snapshot(root, options);

    if (!input) return;
    const context = lintContext(options, drawing);

    if (!context || context.version || context.context) return;
    const meta = { irregular };

    if (context.standard !== undefined) meta.standard = context.standard;

    if (context.discipline !== undefined) meta.discipline = context.discipline;
    const bytes = plainBytes(meta);

    if (!bytes || 5 + bytes.length + input.length > drawingLimit) return;
    const packet = new Uint8Array(5 + bytes.length + input.length);
    packet[0] = 255;
    new DataView(packet.buffer).setUint32(1, bytes.length, true);
    packet.set(bytes, 5);
    packet.set(input, 5 + bytes.length);

    return packet;
  } catch (error) {
    if (error !== refused) throw error;
  }
}
