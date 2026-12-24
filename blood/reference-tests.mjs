// Preload for the upstream library tests only. Redirect their public API
// import, leaving all reference source and internal imports untouched.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import * as reference from "../src/index.ts";
import { registerAuditEditors } from "./edit-audit.mjs";
import { svgEngine } from "./svg-engine.mjs";
import { wasmEngine } from "./wasm.mjs";

async function selected(backend) {
  if (backend === "native") return (await import("./native.mjs")).nativeEngine(svgEngine);

  if (backend === "addon") {
    const { addonEngine } = await import("./addon.mjs");
    const { addonName } = await import("./build-addon.mjs");

    return addonEngine("./dist/" + addonName, svgEngine);
  }

  return wasmEngine(readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url)), svgEngine);
}

const built = await selected(process.env.TSDRAFT_BACKEND);

// fallbacks.mjs loads the counter before this file.
export const engine = process.env.TSDRAFT_FALLBACKS
  ? (await import("./fallback-preload.mjs")).counted(built, registerAuditEditors)
  : built;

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
