import { editDXFWithRecords } from "../src/edit/dxf.ts";

// Keep the original file binary. Only copy/addition records are strings.
// Bound scratch space before allocating it, including up to three UTF-8
// bytes per UTF-16 unit. Larger edits stay on the TypeScript path.
function rewrite({ bytes, doc, erased, patched, extra }, call) {
  const { copied, added } = extra ?? {};
  const seed = copied ? copied.next.toString(16).toUpperCase() : "";
  const variable = copied && doc.header().find((v) => v.name === "$HANDSEED");

  if (copied && (!variable || seed.length > 16)) return undefined;
  let capacity = bytes.length + seed.length;

  for (const value of patched.values()) capacity += value.length;

  if (extra) {
    for (const map of [copied.before, added.before, copied.patched, added.patched]) {
      for (const value of map.values()) capacity += 3 * value.length;
    }
  }

  const size = 16 + 24 * doc.count + capacity;

  if (size > 256 * 1024 * 1024) return undefined;
  const input = new Uint8Array(size);
  const view = new DataView(input.buffer);
  const encoder = new TextEncoder();
  let at = 0;

  function word(value) {
    view.setUint32(at, value, true);
    at += 4;
  }

  function text(value) {
    if (value === undefined) return 0;
    const { written } = encoder.encodeInto(value, input.subarray(at));
    at += written;

    return written;
  }

  word(bytes.length);
  word(variable?.start ?? 0);
  word(variable?.length ?? 0);
  word(seed.length);
  text(seed);
  input.set(bytes, at);
  at += bytes.length;

  for (let i = 0; i < doc.count; i++) {
    const row = at;
    at += 24;
    const held = patched.get(i);
    const copy = copied?.patched.get(i);
    const addition = added?.patched.get(i);
    const end = doc.starts[i] + doc.length(i);
    view.setUint32(row, end | (erased.has(i) ? 0x80000000 : 0), true);
    view.setUint32(row + 4, text(copied?.before.get(i)), true);
    view.setUint32(row + 8, text(added?.before.get(i)), true);

    // Bias patch sizes by one so an empty replacement differs from no patch.
    view.setUint32(row + 12, held === undefined ? 0 : held.length + 1, true);

    if (held !== undefined) {
      input.set(held, at);
      at += held.length;
    }

    view.setUint32(row + 16, copy === undefined ? 0 : text(copy) + 1, true);
    view.setUint32(row + 20, addition === undefined ? 0 : text(addition) + 1, true);
  }

  // Zero asks the reference pass to give the precise EditError, including
  // which conflicting patch came first in the edit's insertion order.
  return call("tsdraft_edit_dxf", input.subarray(0, at), at - 16 - 24 * doc.count, true);
}

export function editDXF(bytes, edit, read, call) {
  return editDXFWithRecords(bytes, edit, read, (records) => rewrite(records, call));
}
