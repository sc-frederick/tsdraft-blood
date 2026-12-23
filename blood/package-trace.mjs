// Imported before tsdraft only in the throwaway consumer and CLI workers.
// Record successful calls. Loading a module alone would also work if the
// package accidentally re-exported the TypeScript writers.
import { appendFileSync } from "node:fs";

function trace(library, backend) {
  const exports = { ...library };
  const recorded = new Set();

  for (const name of Object.keys(library)) {
    if (!name.startsWith("tsdraft_")) continue;
    exports[name] = (...parameters) => {
      const written = library[name](...parameters);

      if (written && !recorded.has(name)) {
        recorded.add(name);
        appendFileSync(new URL("./calls", import.meta.url), name + "\n");
        appendFileSync(new URL("./backends", import.meta.url), backend + "\n");
      }

      return written;
    };
  }

  return exports;
}

const instantiate = WebAssembly.instantiate;

WebAssembly.instantiate = async (...args) => {
  const result = await instantiate(...args);
  const wasm = result.instance?.exports;

  if (!wasm?.tsdraft_drawing_r12) return result;

  return { ...result, instance: { exports: trace(wasm, "wasm") } };
};

const dlopen = process.dlopen;

process.dlopen = function (mod, ...rest) {
  const result = dlopen.call(this, mod, ...rest);

  if (mod.exports?.tsdraft_drawing_r12) mod.exports = trace(mod.exports, "native");

  return result;
};
