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

      // Distinguish a completed batch from an unrelated one-picture call.
      if (name === "tsdraft_output" && written > 4 && !recorded.has("pictures")) {
        const [input, size] = parameters;

        const data =
          backend === "wasm" ? new Uint8Array(library.memory.buffer, input >>> 0, size) : input;

        const view = new DataView(data.buffer, data.byteOffset, data.length);
        const at = 12 + view.getUint32(0, true) + view.getUint32(4, true) + view.getUint32(8, true);
        const options = JSON.parse(new TextDecoder().decode(data.subarray(at)));

        if (options.format === "pictures") {
          recorded.add("pictures");
          appendFileSync(new URL("./calls", import.meta.url), "tsdraft_output:pictures\n");
        }
      }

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

// The package loads Wasm on the first call, without waiting for a promise.
const Instance = WebAssembly.Instance;

WebAssembly.Instance = function (...args) {
  const instance = new Instance(...args);

  if (!instance.exports.tsdraft_drawing_r12) return instance;

  return { exports: trace(instance.exports, "wasm") };
};

const dlopen = process.dlopen;

process.dlopen = function (mod, ...rest) {
  const result = dlopen.call(this, mod, ...rest);

  if (mod.exports?.tsdraft_drawing_r12) mod.exports = trace(mod.exports, "native");

  return result;
};
