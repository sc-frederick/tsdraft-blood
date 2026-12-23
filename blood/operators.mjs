// Keep operator order even across text, images, clipping and path segments.
// Batches stay inside the reusable 64 KiB native and Wasm scratch areas.
export function pageContent(call, limit) {
  const input = new Uint8Array(16384);
  const view = new DataView(input.buffer);
  const chunks = [];
  let at = 0;
  let size = 0;

  function append(bytes) {
    size += bytes.length;

    if (size > limit) {
      throw new RangeError(`A page would be longer than svgToPDF writes, ${limit} bytes`);
    }

    chunks.push(bytes);
  }

  function flush() {
    if (!at) return;
    append(call("tsdraft_operators", input.subarray(0, at), at * 3));
    at = 0;
  }

  function value(n) {
    if (!(Math.abs(n) < 1e15)) {
      throw new RangeError(`svgToPDF cannot write ${n}: a page holds numbers under 10^15`);
    }

    view.setFloat64(at, n, true);
    at += 8;
  }

  return {
    get length() {
      // A page or transparency group is about to check its exact byte count.
      flush();

      return size;
    },
    pending: 0,
    add(line) {
      const n = line.length + 1;

      if (at + 5 + n > input.length) flush();

      if (n + 5 > input.length) {
        const bytes = new Uint8Array(n);

        for (let i = 0; i < line.length; i++) bytes[i] = line.charCodeAt(i);
        bytes[n - 1] = 10;
        append(bytes);

        return;
      }

      input[at++] = 0;
      view.setUint32(at, n, true);
      at += 4;

      for (let i = 0; i < line.length; i++) input[at++] = line.charCodeAt(i);
      input[at++] = 10;
    },
    path(pieces, m, grow) {
      function point(p) {
        const x = m[0] * p[0] + m[2] * p[1] + m[4];
        const y = m[1] * p[0] + m[3] * p[1] + m[5];
        grow(x, y);
        value(x);
        value(y);
      }

      for (const piece of pieces) {
        if (at + 49 > input.length) flush();

        if (piece.kind === "close") input[at++] = 104;
        else if (piece.kind === "curve") {
          input[at++] = 99;
          point(piece.c1);
          point(piece.c2);
          point(piece.to);
        } else {
          input[at++] = piece.kind === "move" ? 109 : 108;
          point(piece.to);
        }
      }
    },
    bytes() {
      flush();
      const out = new Uint8Array(size);
      let offset = 0;

      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
      }

      return out;
    },
  };
}
