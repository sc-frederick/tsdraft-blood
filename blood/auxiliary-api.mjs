import { OlePictures as StandardPictures, OLE_PIXELS } from "../src/read/ole-picture.ts";
import { isObjectOrArray } from "../src/guards.ts";
import { isProxy } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const maxBytes = 96 << 20;

function request(call, input, capacity) {
  const output = requestBytes(call, "tsdraft_auxiliary", input, capacity, 68 << 20);

  if (!output?.length) return;

  try {
    const value = JSON.parse(decoder.decode(output));

    if (isObjectOrArray(value) && !Array.isArray(value)) return value;
  } catch {
    return;
  }
}

// Both requests carry the two option bits and the current pixel balance.
// Reservation also carries the remaining bytes and the requested length.
// Attach receives the frame's bytes verbatim after the six-byte header.
function packet(op, flags, pixels, size) {
  const bytes = new Uint8Array(size);
  bytes[0] = op;
  bytes[1] = flags;
  new DataView(bytes.buffer).setUint32(2, pixels, true);

  return bytes;
}

function ordinaryBytes(bytes) {
  if (isProxy?.(bytes) || !(bytes instanceof Uint8Array)) return false;
  const proto = Object.getPrototypeOf(bytes);

  return (
    (proto === Uint8Array.prototype || proto === globalThis.Buffer?.prototype) &&
    !["length", "byteOffset", "byteLength", "buffer", "subarray", "constructor"].some((key) =>
      Object.hasOwn(bytes, key),
    )
  );
}

export function auxiliaryAPI(call) {
  class OlePictures extends StandardPictures {
    #left = maxBytes;
    #pixels = OLE_PIXELS;
    #flags;
    constructor(options) {
      // Take each option exactly once, including when supplied by getters.
      const olePictures = options === undefined || options.olePictures === true;
      const oleObjects = options?.oleObjects === true;
      super({ olePictures, oleObjects });
      this.#flags = (olePictures ? 2 : 0) | (oleObjects ? 1 : 0);
    }
    allocate(length) {
      const input = packet(2, this.#flags, this.#pixels, 14);
      const view = new DataView(input.buffer);
      view.setUint32(6, this.#left, true);

      if (Number.isInteger(length) && length >= 0 && length <= 0xffffffff)
        view.setUint32(10, length, true);
      const result = request(call, input, 64);

      if (!result) {
        // Only declined calls use the base allocator, whose own byte
        // balance is therefore at least as large as the live balance.
        if (
          !Number.isInteger(length) ||
          length > this.#left ||
          (!(this.#flags & 1) && !this.#pixels)
        )
          return;
        const bytes = super.allocate(length);

        if (bytes) this.#left -= length;

        return bytes;
      }

      if (result.left === undefined) return;
      this.#left = result.left;

      return new Uint8Array(length);
    }
    attach(frame, object) {
      const left = this.#pixels;
      let fields;

      if (ordinaryBytes(object) && object.length <= maxBytes) {
        const input = packet(3, this.#flags, left, 6 + object.length);

        if (object.length) input.set(object, 6);
        fields = request(call, input, Math.min(65536, Math.max(512, object.length)));
      }

      if (!fields) {
        fields = {};
        new StandardPictures({
          olePictures: !!(this.#flags & 2) && left > 0,
          oleObjects: !!(this.#flags & 1),
        }).attach(fields, object);
      }

      // Assign in the reader's order. An object setter can throw before
      // any pixels are spent, whereas a bitmap setter runs after charging.
      if (fields.object) Object.assign(frame, { object: fields.object });
      const { bitmap } = fields;

      // The object setter may itself have attached another picture.
      if (bitmap && bitmap.width * bitmap.height <= this.#pixels) {
        this.#pixels -= bitmap.width * bitmap.height;
        Object.assign(frame, { bitmap });
      }
    }
  }

  return { OlePictures };
}
