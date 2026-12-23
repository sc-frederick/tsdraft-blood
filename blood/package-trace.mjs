// Imported before tsdraft only in the throwaway consumer and its CLI worker.
// Record successful writes, since loading the module alone would also work
// if the Node entry accidentally re-exported the original writers.
import { appendFileSync } from "node:fs";

const instantiate = WebAssembly.instantiate;

WebAssembly.instantiate = async (...args) => {
  const result = await instantiate(...args);
  const wasm = result.instance?.exports;

  if (!wasm?.tsdraft_drawing_r12) return result;
  const exports = { ...wasm };

  const recorded = new Set();

  for (const name of Object.keys(wasm)) {
    if (!name.startsWith("tsdraft_")) continue;
    exports[name] = (...parameters) => {
      const written = wasm[name](...parameters);

      if (written && !recorded.has(name)) {
        recorded.add(name);
        appendFileSync(new URL("./calls", import.meta.url), name + "\n");
      }

      return written;
    };
  }

  return { ...result, instance: { exports } };
};
