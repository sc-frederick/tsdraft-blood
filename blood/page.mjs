// Each sheet owns a tentative list of resources. Nothing escapes on a
// refusal, so the normal reader can start at the same element and report
// the same failure, or handle features such as embedded images.
const encode = new TextEncoder();
const decode = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const maximum = 16 * 1024 * 1024;

export function pageVectors(call, body, root, next, faces, layers) {
  if (body.length > maximum || !body.isWellFormed() || layers.size > 16384) return undefined;
  const names = [];
  let size = 80;

  for (const [name, number] of layers) {
    if (name.length > 4096 || !name.isWellFormed()) return undefined;
    const bytes = encode.encode(name);
    size += 8 + bytes.length;

    if (size > maximum) return undefined;
    names.push({ number, bytes });
  }

  if (size + body.length > maximum) return undefined;
  const buffer = new Uint8Array(Math.min(maximum, size + 3 * body.length));
  const view = new DataView(buffer.buffer);

  for (let i = 0; i < 6; i++) {
    view.setFloat64(8 * i, root[i], true);
    view.setUint32(56 + 4 * i, faces[i], true);
  }

  view.setUint32(48, next, true);
  view.setUint32(52, layers.size, true);
  let at = 80;

  for (const { number, bytes } of names) {
    view.setUint32(at, number, true);
    view.setUint32(at + 4, bytes.length, true);
    buffer.set(bytes, at + 8);
    at += 8 + bytes.length;
  }

  const { read, written } = encode.encodeInto(body, buffer.subarray(at));

  if (read !== body.length) return undefined;
  const input = buffer.subarray(0, at + written);
  const output = call("tsdraft_vectors", input, Math.max(8192, written * 2 + 8), true);

  if (!output) return undefined;
  const data = new DataView(output.buffer, output.byteOffset, output.length);
  const end = 8 + data.getUint32(0, true);
  const stop = end + data.getUint32(4, true);

  if (stop > output.length) throw new RangeError("Invalid Blood page size");
  const resources = [];
  at = end;

  while (at < stop) {
    const id = data.getUint32(at, true);
    at += 4;

    if (id < 6) resources.push(id);
    else {
      const after = at + id - 6;
      resources.push(decode.decode(output.subarray(at, after)));
      at = after;
    }
  }

  if (at !== stop) throw new RangeError("Invalid Blood page resources");

  return {
    bytes: output.subarray(8, end),
    resources,
    missing: decode.decode(output.subarray(stop)),
  };
}
