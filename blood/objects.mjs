// A 24 KiB batch and its largest possible result fit together in the
// engine's 64 KiB scratch space. A larger object travels alone.
const batchSize = 24 * 1024;
const header = 16;

// One per database. The handle stays here so it never loses precision.
export function objectBatch(emit, call) {
  const scratch = new Uint8Array(batchSize);
  const batchView = new DataView(scratch.buffer);
  const handles = [];
  let used = 0;

  function flush(input = scratch) {
    if (!used) return;

    // Per object, allow 4 bytes for the result length, 4 + 5 for modular
    // sizes, 7 for type, text size and flag (51 bits), and 2 for the CRC.
    const capacity = used + handles.length * (22 - header);
    const bytes = call("tsdraft_objects", input.subarray(0, used), capacity);
    emitObjects(bytes, handles, emit);
    handles.length = 0;
    used = 0;
  }

  function add(handle, type, { data, text, handles: refs }) {
    // Stay inside BitWriter's signed bit offsets, even for one large record.
    if (data.bitLength + text.bitLength + refs.bitLength > 0x7ffffff8) {
      throw new RangeError("DWG object exceeds the bit offset limit");
    }

    const size =
      header +
      Math.ceil(data.bitLength / 8) +
      Math.ceil(text.bitLength / 8) +
      Math.ceil(refs.bitLength / 8);

    if (used + size > batchSize) flush();
    const input = size > batchSize ? new Uint8Array(size) : scratch;
    const view = input === scratch ? batchView : new DataView(input.buffer);
    view.setUint32(used, type, true);
    view.setUint32(used + 4, data.bitLength, true);
    view.setUint32(used + 8, text.bitLength, true);
    view.setUint32(used + 12, refs.bitLength, true);
    used = data.copyTo(input, used + header);
    used = text.copyTo(input, used);
    used = refs.copyTo(input, used);
    handles.push(handle);

    if (input !== scratch) flush(input);
  }

  return { add, flush };
}

export function emitObjects(bytes, handles, emit) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let at = 0;

  for (const handle of handles) {
    const length = view.getUint32(at, true);
    at += 4;

    if (!length || at + length > bytes.length) throw new RangeError("Invalid DWG object length");
    emit(handle, bytes.subarray(at, at + length));
    at += length;
  }

  if (at !== bytes.length) throw new RangeError("Unexpected bytes after DWG objects");
}
