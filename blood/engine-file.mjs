// What tsdraft-engine.cjs holds. pack.mjs makes that file from this and all that it imports.
import { readFileSync } from "node:fs";
import { drawingBytes } from "./dwg-snapshot.mjs";
import { createEngine } from "./engine.mjs";
import { lazyCaller, wasmCaller } from "./load.mjs";

/**
 * The engine on the addon that `addon` loads, or on the Wasm file. Gives nothing where this machine
 * has neither.
 */
export function engineOn(addon, wasm, editors) {
  // With the file there, both wait for the first call. Without it the addon has to load.
  const call = wasm ? lazyCaller(() => addon() ?? wasmCaller(readFileSync(wasm))) : addon();

  return call && { ...createEngine(call, editors), drawingBytes };
}
