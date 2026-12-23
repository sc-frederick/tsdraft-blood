// Preload for the upstream library tests only. Redirect their public API
// import, leaving all reference source and internal imports untouched.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import * as reference from "../src/index.ts";
import { wasmEngine } from "./wasm.mjs";

const native = process.env.TSDRAFT_BACKEND === "native";

export const engine = native
  ? (await import("./native.mjs")).nativeEngine()
  : await wasmEngine(readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url)));

const original = new URL("../src/index.ts", import.meta.url).href;
const tests = new URL("../test/", import.meta.url).href;
const overrides = Object.keys(reference).filter((name) => engine[name] !== reference[name]);

const source = [
  "export * from " + JSON.stringify(original),
  "import { engine } from " + JSON.stringify(import.meta.url),
  "export const { " + overrides.join(", ") + " } = engine",
].join(";\n");

const replacement = "data:text/javascript," + encodeURIComponent(source);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL?.startsWith(tests) &&
      specifier.endsWith("/src/index.ts") &&
      new URL(specifier, context.parentURL).href === original
    ) {
      return { shortCircuit: true, url: replacement };
    }

    return nextResolve(specifier, context);
  },
});
