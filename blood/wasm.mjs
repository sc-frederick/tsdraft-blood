import { createEngine } from "./engine.mjs";
import { callerOf } from "./load.mjs";

// Accept bytes so the application controls loading in a browser or in Node.
export async function wasmEngine(bytes, make = createEngine) {
  const { instance } = await WebAssembly.instantiate(bytes);

  return make(callerOf(instance.exports));
}
