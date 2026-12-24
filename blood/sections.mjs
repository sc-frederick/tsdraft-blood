/** The object map of an edited DWG. */
export function editHandles(entries, call) {
  const input = new Uint8Array(entries.length * 12);
  const view = new DataView(input.buffer);
  let at = 0;

  for (const { handle, offset } of entries) {
    view.setBigUint64(at, BigInt(handle), true);
    view.setUint32(at + 8, offset, true);
    at += 12;
  }

  return call("tsdraft_handles", input, 4 + entries.length * 19, true);
}
