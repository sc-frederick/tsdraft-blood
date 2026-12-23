// These exports reserve a four-byte reply for an exact little-endian size.
// Retry at most once. Never accept a partial document or allocate a size
// outside the particular format's output limit.
export function requestBytes(call, symbol, input, capacity, limit = 256 * 1024 * 1024) {
  const result = call(symbol, input, capacity, true);

  if (result?.length !== 4) return result;
  const required = new DataView(result.buffer, result.byteOffset, 4).getUint32(0, true);

  if (required <= capacity || required > limit) return;
  const bytes = call(symbol, input, required, true);

  if (bytes?.length === required) return bytes;
}
