// Loads the engine at the first call that needs it, so that importing the package costs no more than
// its TypeScript. The engine is one CommonJS file, which every Node the package supports can load in
// the middle of a call. A program that is bundled leaves it and tsdraft.wasm behind, and TypeScript
// then does all the work. Only a missing file does that: one that is damaged or refused is an error.
import { statSync } from "node:fs";
import { createRequire } from "node:module";

function isMissing(file) {
  try {
    statSync(file);

    return false;
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return true;

    throw error;
  }
}

// Deno refuses to read the environment without --allow-env.
function wanted() {
  try {
    return process.env.TSDRAFT_BACKEND;
  } catch {
    return undefined;
  }
}

/**
 * Gives a function for the engine, which is undefined where its files are missing. `url` is of a
 * module beside them, and is itself missing in a bundle of CommonJS. `modules` are those of dist/
 * that the engine shares with the package, by the names it imports them by.
 */
export function engineBeside(url, modules) {
  let found;

  function load(editors) {
    const file = url && new URL("./tsdraft-engine.cjs", url);

    if (file && !isMissing(file)) {
      const require = createRequire(url);
      const start = require("./tsdraft-engine.cjs");
      const { engineOf } = start((name) => modules[name] ?? require(name), url);
      const wasm = new URL("./tsdraft.wasm", url);
      const engine = engineOf(isMissing(wasm) ? undefined : wasm, editors);

      if (engine) return engine;
    }

    if (wanted()) {
      throw new Error(
        `TSDRAFT_BACKEND is ${wanted()}, and tsdraft's engine isn't beside its module`,
      );
    }
  }

  return (editors) => (found ??= { engine: load(editors) }).engine;
}
