// Check the font report in a packed command after pnpm build and blood/build.sh wasm.
// The parent needs the faces even on a render that requests no PDF.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { pack } from "./pack.mjs";

const archive = process.argv[2] ?? (await pack());
const folder = realpathSync(mkdtempSync(join(tmpdir(), "tsdraft-command-fonts-")));
const file = (path) => pathToFileURL(join(folder, "package", path)).href;

try {
  execFileSync("tar", ["-xzf", archive, "-C", folder]);

  const loaded = new Set();

  const hooks = registerHooks({
    load(url, context, next) {
      loaded.add(url);

      return next(url, context);
    },
  });

  await import(file("cli/dist/command-render.js"));
  assert.ok(loaded.has(file("cli/dist/fonts.js")));

  const { pdfFiles, pdfFonts, SHIPPED } = await import(file("cli/dist/fonts.js"));
  const fonts = ["Arial", "Times New Roman", "Courier New", "simplex.shx", SHIPPED.face];
  const known = new Map([[SHIPPED.face, { file: SHIPPED.file, bold: { file: SHIPPED.file } }]]);
  const names = pdfFonts(fonts, known);
  const files = pdfFiles(known);
  hooks.deregister();

  for (const writer of ["pdf", "svg"]) {
    assert.ok(
      !loaded.has(file(`dist/${writer}.js`)),
      `The render parent loaded the ${writer} writer`,
    );
  }

  // A writer bundled into the helper never appears as a separate import.
  const size = (name) => statSync(join(folder, "package", "dist", name)).size;

  assert.ok(
    size("command-fonts.js") < size("pdf.js"),
    "Font helpers grew as large as the PDF writer",
  );

  const reference = await import("../cli/dist/fonts.js");

  assert.deepEqual(names, reference.pdfFonts(fonts, known));
  assert.deepEqual(files, reference.pdfFiles(known));
} finally {
  rmSync(folder, { recursive: true, force: true });
}
