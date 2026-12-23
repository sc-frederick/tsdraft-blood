// Optional preload for the upstream tests. Observe the same calls that reach
// lint and the DWG writer, including calls made inside the TypeScript library.
// Only the loaded modules change. No files under src/ are rewritten.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const folder = fileURLToPath(new URL("./dist/corpus/", import.meta.url));

const files = new Map(
  [
    ["../src/lint.ts", "lint"],
    ["../src/write/dwg/writer.ts", "writeDwg"],
  ].map(([path, name]) => [new URL(path, import.meta.url).href, name]),
);

mkdirSync(folder, { recursive: true });

// Never observe accessors, proxies, attached faces or metadata that a
// snapshot cannot represent. Canonicalize the copy, leaving the input alone.
export function collect(drawing, drawingBytes, toJSON) {
  const bytes = drawingBytes(drawing, { omitUndefined: true, initial: 1024 });

  if (!bytes) return;
  const value = JSON.parse(new TextDecoder().decode(bytes));

  if (value?.format !== 0) return;
  const text = toJSON(value);
  const digest = createHash("sha256").update(text).digest("hex");

  try {
    writeFileSync(join(folder, digest + ".json"), text, { flag: "wx" });
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
  }
}

registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    const name = files.get(url);

    if (!name) return result;
    const source = Buffer.from(result.source).toString();
    const at = source.indexOf("export function " + name + "(drawing:");
    const body = source.indexOf(" {\n", at);

    if (at < 0 || body < 0) throw Error("Cannot locate " + name + " in " + url);
    const capture = " collectFixture(drawing, fixtureBytes, fixtureText);";

    const imports = [
      "import { collect as collectFixture } from " + JSON.stringify(import.meta.url),
      "import { drawingBytes as fixtureBytes } from " +
        JSON.stringify(new URL("./dwg-snapshot.mjs", import.meta.url).href),
      "import { toJSON as fixtureText } from " +
        JSON.stringify(new URL("../src/json.ts", import.meta.url).href),
    ];

    // Preserve all original line numbers reported by errors and call sites.
    return {
      ...result,
      source:
        source.slice(0, body + 2) +
        capture +
        source.slice(body + 2) +
        "\n" +
        imports.join(";\n") +
        ";\n",
    };
  },
});
