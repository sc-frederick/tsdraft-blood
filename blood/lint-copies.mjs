// Only called on the result of JSON.parse, never a live caller's object.
// The host already needs that object on success. Keep its full values and
// key order for the caller, and send a separate, bounded validation copy.
import { isRecord, isString } from "../src/guards.ts";
import { drawingLimit, plainBytes } from "./dwg-snapshot.mjs";

export function compactSource(drawing) {
  if (!isRecord(drawing) || !Object.hasOwn(drawing, "entities")) return;
  const { entities } = drawing;

  if (!Array.isArray(entities) || entities.length > 65536) return;
  const seen = new Map();
  let projected;
  let refs;

  // A long string cannot itself be a Map key. Retain one candidate per
  // short key and compare the entire value before reusing it. Collisions
  // only reduce compression. Blood uses its own keys for the walk budget.
  for (let i = 0; i < entities.length; i++) {
    const item = entities[i];

    if (!isRecord(item) || !Object.hasOwn(item, "kind") || item.kind !== "text") continue;

    if (!Object.hasOwn(item, "value") || !isString(item.value) || item.value.length < 16384)
      continue;
    const { value } = item;
    const key = value.length + ":" + value.slice(0, 24) + value.slice(-24);
    const first = seen.get(key);

    if (first === undefined) {
      seen.set(key, i);
      continue;
    }

    if (entities[first].value !== value) continue;
    projected ??= entities.slice();
    refs ??= new DataView(new ArrayBuffer(4 * entities.length));
    refs.setUint32(first * 4, first + 1, true);
    refs.setUint32(i * 4, first + 1, true);
    projected[i] = { ...item, value: "" };
  }

  // Even without repeats, whitespace and escaped strings can account
  // for most of the bytes. The snapshot retains negative zero.
  if (!projected) {
    const input = plainBytes(drawing, drawingLimit);

    if (input) return { input, model: input };

    return;
  }

  const start = 5 + refs.byteLength;
  const model = plainBytes({ ...drawing, entities: projected }, drawingLimit - start);

  if (!model) return;
  const input = new Uint8Array(start + model.length);
  input[0] = 254;
  new DataView(input.buffer).setUint32(1, entities.length, true);
  input.set(new Uint8Array(refs.buffer), 5);
  input.set(model, start);

  return { input, model };
}
