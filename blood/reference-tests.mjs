// Preload for the upstream library tests only. Redirect their public API
// import, leaving all reference source and internal imports untouched.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import * as reference from "../src/index.ts";
import { registerAuditEditors } from "./edit-audit.mjs";
import { svgEngine } from "./svg-engine.mjs";
import { wasmEngine } from "./wasm.mjs";

// Asks both for each call and wants the same bytes. Comparing with TypeScript would not do on Arm,
// where Node's Math.sin and others round some last digits another way. Blood gives those of x64.
const paired = (first, second) =>
  svgEngine((...request) => {
    const [answer, other] = [first(...request), second(...request)];
    const same = answer && other ? Buffer.compare(answer, other) === 0 : answer === other;
    assert.ok(same, request[0] + " differs");

    return answer;
  });

async function selected(backend) {
  if (backend === "native") return (await import("./native.mjs")).nativeEngine(svgEngine);
  const wasm = readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url));

  if (backend === "addon") {
    const { addonEngine } = await import("./addon.mjs");
    const { addonName } = await import("./build-addon.mjs");
    const second = await wasmEngine(wasm, (call) => call);

    return paired(
      addonEngine("./dist/" + addonName, (call) => call),
      second,
    );
  }

  return wasmEngine(wasm, svgEngine);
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
