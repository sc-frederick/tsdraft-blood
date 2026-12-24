// Capture TypeScript output for the Blood tests.
//
//   node blood/reference/capture.mjs              every file in capture/
//   node blood/reference/capture.mjs drawing      capture/drawing.mjs alone
import { readdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { basename, join } from "node:path";
import { prune, saved } from "./save.mjs";

// Examples import the library by its package name. Give them the source, with no build.
const library = new URL("../../src/index.ts", import.meta.url).href;
registerHooks({
  resolve: (name, context, next) =>
    name === "tsdraft" ? { url: library, shortCircuit: true } : next(name, context),
});

const folder = join(import.meta.dirname, "capture");
const all = readdirSync(folder)
  .filter((f) => f.endsWith(".mjs"))
  .map((f) => basename(f, ".mjs"));
const wanted = process.argv.length > 2 ? process.argv.slice(2) : all;

for (const name of wanted) {
  const before = saved.size;
  await import(join(folder, name + ".mjs"));
  console.log(`${name}: ${saved.size - before} files`);
}

if (wanted === all) prune();

const size = [...saved.values()].reduce((a, b) => a + b, 0);
console.log(`${saved.size} files, ${(size / 1e6).toFixed(2)} MB`);
