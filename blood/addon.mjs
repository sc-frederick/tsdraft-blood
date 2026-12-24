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

// Deno refuses to read the environment without --allow-env.
function wanted() {
  try {
    return process.env.TSDRAFT_BACKEND;
  } catch {
    return undefined;
  }
}

// Why a package's addon may not load here: it isn't installed, an old or other C library,
// --no-addons, or Node's permission model. Never hide a missing ABI operation.
const unavailable = [
  "MODULE_NOT_FOUND",
  "ERR_DLOPEN_FAILED",
  "ERR_DLOPEN_DISABLED",
  "ERR_ACCESS_DENIED",
];

function attempt(run) {
  try {
    return run();
  } catch (error) {
    // Deno's error for a missing permission has no code.
    const known = unavailable.includes(error?.code) || error?.name === "NotCapable";

    if (wanted() === "native" || !known) throw error;
  }
}

// The addon in the native archive, which also holds Wasm for other platforms.
export function preferredAddon(file, make = createEngine) {
  const backend = wanted();

  if (backend === "wasm") return;

  if (file !== `tsdraft-${process.platform}-${process.arch}.node`) {
    if (backend === "native") throw new Error("No tsdraft addon for this platform");

    return;
  }

  return attempt(() => addonEngine("./" + file, make));
}

// The addon in this platform's own package, which npm installs beside this one where there is one.
// Only the same version has the same operations, so any other is left alone.
export function platformAddon(version, make = createEngine) {
  const backend = wanted();

  if (backend === "wasm") return;
  const name = `@tsdraft/${process.platform}-${process.arch}`;
  const manifest = attempt(() => createRequire(import.meta.url)(name + "/package.json"));

  if (manifest?.version === version) return attempt(() => addonEngine(name, make));

  if (backend === "native") throw new Error(`Expected ${name} ${version}`);
}
