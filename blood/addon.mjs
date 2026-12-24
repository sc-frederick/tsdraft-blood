// Resolve the installed addon relative to the package. No compiler or
// experimental FFI switch is needed on a consumer's machine.
import { createRequire } from "node:module";
import { types } from "node:util";
import { isFunction } from "../src/guards.ts";
import { createEngine, result, symbols } from "./engine.mjs";
import { holding } from "./held.mjs";

export function addonEngine(path, make = createEngine) {
  const library = createRequire(import.meta.url)(path);

  for (const name of symbols) {
    if (!isFunction(library[name])) throw new Error("Missing Blood export " + name);
  }

  // Keep the small page buffer private to this instance. The JS adapter
  // copies every answer before passing it back to the drawing.
  const scratch = new Uint8Array(65536);

  const call = holding((symbol, input, capacity, optional) => {
    const output =
      capacity <= scratch.length ? scratch.subarray(0, capacity) : new Uint8Array(capacity);

    const data = types.isSharedArrayBuffer(input.buffer) ? new Uint8Array(input) : input;
    const written = library[symbol](data, output);

    return result(symbol, output, written, optional);
  });

  return make(call);
}

// Portable installs never enter this path. A tarball with a Linux addon
// also contains Wasm for other platforms, libc versions and Node policies.
export function preferredAddon(file, make = createEngine) {
  const backend = process.env.TSDRAFT_BACKEND;

  if (backend === "wasm") return;

  if (file !== `tsdraft-${process.platform}-${process.arch}.node`) {
    if (backend === "native") throw new Error("No tsdraft addon for this platform");

    return;
  }

  try {
    return addonEngine("./" + file, make);
  } catch (error) {
    // Old libc, --no-addons, and Node's permission model can prevent
    // loading a compatible package. Never hide a missing ABI operation.
    const unavailable = ["ERR_DLOPEN_FAILED", "ERR_DLOPEN_DISABLED", "ERR_ACCESS_DENIED"];

    if (backend === "native" || !unavailable.includes(error?.code)) throw error;
  }
}
