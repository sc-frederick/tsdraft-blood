// Run after install-resvg.sh and blood build tsdraft.raster_check.main -o dist/raster-check
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { capHeight } from "../cli/src/font-metadata.ts";
import { fitted } from "../cli/src/framed.ts";
import { pngInput } from "../cli/src/png-input.ts";
import { sheetCoverage } from "../cli/src/sheet-coverage.ts";
import { createDrawing, toSVG } from "../src/index.ts";
import { pngPixels, rasterInfo, storedPng } from "../src/raster.ts";
import permit, { xrefs } from "../examples/plan-set/set.ts";

const dist = fileURLToPath(new URL("./dist/", import.meta.url));
const check = join(dist, "raster-check");
const resvg = join(dist, "resvg");
const folder = mkdtempSync(join(tmpdir(), "tsdraft raster "));
const renderer = join(folder, "resvg");
const source = join(folder, "test drawing.svg");
const face = "JetBrainsMono-Regular.ttf";
const font = join(folder, "fonts", face);
const family = "JetBrains Mono";

function run(svg, width, mode, dir = folder) {
  writeFileSync(source, svg);

  return spawnSync(check, [dir, source, String(width), mode], {
    maxBuffer: 80 * 1024 * 1024,
    timeout: 15000,
    env: { PATH: dist },
  });
}

function compare(svg, width, measure) {
  const { status, stdout, stderr } = run(svg, width, measure ? "measure" : "plain");
  assert.equal(status, 0, stderr.toString());
  const pos = stdout.indexOf(10);
  const meta = JSON.parse(stdout.toString("utf8", 0, pos));
  const bytes = stdout.subarray(pos + 1);
  const fit = fitted(svg, width);
  assert.equal(meta.width, fit.width);
  const input = pngInput(svg, fit.width, [], capHeight(readFileSync(font)));

  const rows = Math.max(1, Math.round((fit.width * input.h) / input.w));

  const sized = input.source.replace(
    "<svg ",
    `<svg width="${fit.width}" height="${rows}" preserveAspectRatio="none" `,
  );

  const direct = spawnSync(
    resvg,
    [
      "--skip-system-fonts",
      "--use-font-file",
      font,
      "--font-family",
      family,
      "--monospace-family",
      family,
      "--sans-serif-family",
      family,
      "--serif-family",
      family,
      "--background",
      "#0b0b0c",
      "--width",
      String(fit.width),
      "-",
      "-c",
    ],
    { input: sized, maxBuffer: 80 * 1024 * 1024 },
  );

  assert.equal(direct.status, 0, direct.stderr.toString());
  assert.ok(
    bytes.equals(direct.stdout),
    "PNG differs from TypeScript preparation and direct resvg",
  );
  const info = rasterInfo(bytes);
  assert.equal(info.width, fit.width);
  assert.equal(info.height, rows);

  if (measure) {
    const p = pngPixels(info);
    assert.equal(p.channels, 4);
    assert.deepEqual(meta.coverage, sheetCoverage(p.samples, p.width, p.height, input.w, input.h));
  } else {
    assert.equal(meta.coverage, null);
  }
}

function reject(svg, expected, mode = "plain", dir = folder) {
  const { status, stdout, stderr } = run(svg, 400, mode, dir);
  assert.equal(status, 1, stderr.toString());
  assert.equal(stdout.length, 0);
  assert.match(stderr.toString(), expected);
}

try {
  const drawing = createDrawing();
  drawing.line([0, 0], [12, 8]);
  drawing.text([2, 3], "Valve & pump / #1", { height: 1 });
  const model = toSVG(drawing.build());
  const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 15">${body}</svg>`;
  mkdirSync(join(folder, "fonts"));
  reject(model, /No PNG: Cannot read JetBrains/);
  copyFileSync(join(dist, "fonts", face), font);
  // PATH contains the real renderer. The private installation still has none.
  reject(model, /No PNG: .*resvg executable is missing/);
  reject(model, /absolute renderer directory/, "plain", ".");
  writeFileSync(renderer, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  reject(model, /No PNG: .*resvg/);
  writeFileSync(renderer, "#!/bin/sh\n/bin/cat >/dev/null\nprintf 'bad data'\n");
  reject(model, /Invalid resvg output/);
  writeFileSync(renderer, "#!/bin/sh\nexec /bin/sleep 10\n");
  reject(model, /resvg timed out/, "timeout");

  copyFileSync(resvg, renderer);
  compare(model, 403, false);
  compare(svg("").replace("20 15", "1 1"), 6000, false);
  compare(toSVG(permit, { layout: permit.layouts[0].name, xrefs }), 893, true);
  const pic = Buffer.from(storedPng(1, 1, 4, Uint8Array.of(17, 42, 128, 239))).toString("base64");
  const tag = '<image id="i" width="1" height="1" href="data:image/png;base64,' + pic + '"/>';
  compare(svg("<defs>" + tag + '</defs><use href="#i"/>'), 120, false);
  compare(svg('<rect width="12" height="10" fill="#ffffff"/>'), 777, true);

  for (const body of [
    '<image href="/tmp/other.png"/>',
    '<image href="https://example.org/file.png"/>',
    '<image href="data:image/svg+xml;base64,AAAA"/>',
    '<image href="data:image/png;base64,AAAA"/>',
    '<use href="other.svg#label"/>',
    '<image xlink:href="other.png"/>',
    '<path fill="url(file:///tmp/other.svg)"/>',
    '<style>@import "other.css"</style>',
    '<g style="fill:url(x)"/>',
    "<svg/>",
  ])
    reject(svg(body), /self-contained/);
  reject(svg("").replace("20 15", "1 16000001"), /16000000 pixels/);
  console.log("Standalone PNG bytes and sheet coverage matched direct resvg and TypeScript.");
} finally {
  rmSync(folder, { recursive: true, force: true });
}
