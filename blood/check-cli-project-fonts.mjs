// blood build tsdraft.project_fonts_check.main --release --opt 3 -o dist/project-fonts-check
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  copyFileSync,
  existsSync,
} from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FONTS, svgToPDF } from "../src/index.ts";
import { Resvg } from "@resvg/resvg-js";
import { pngPixels, rasterInfo } from "../src/raster.ts";
import { pngInput } from "../cli/src/png-input.ts";
import { standardFontFiles } from "../cli/src/font-files.ts";

const parents = new Set(
  ["fonts", "font-choice"].map(
    (name) => new URL("../cli/src/" + name + ".ts", import.meta.url).href,
  ),
);

const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "tsdraft" && parents.has(context.parentURL)) {
      return { url: new URL("../src/index.ts", import.meta.url).href, shortCircuit: true };
    }

    return next(specifier, context);
  },
});

let ts;

try {
  ts = { ...(await import("../cli/src/fonts.ts")), ...(await import("../cli/src/font-choice.ts")) };
} finally {
  hook.deregister();
}

const dist = fileURLToPath(new URL("./dist/", import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), "tsdraft font test "));
const dir = join(tmp, "work");
const file = join(tmp, "request.json");
const named = join(dir, "office", "Label.ttf");
const bytes = readFileSync(ts.SHIPPED.file);
const asset = bytes.toString("base64");
const family = "JetBrains Mono";
const alias = FONTS.Arial.family;

const svg = `<svg xmlns="http://www.w3.org/2000/svg" data-picture="3" data-paper="ANSI A" data-layout="Example" viewBox="0 -8 11 8">
<rect x="0" y="-8" width="11" height="8" fill="#ffffff" data-paper-sheet=""/>
<g transform="scale(1 -1)" stroke-width="0.01">
<text transform="translate(1 6) scale(1 -1)" font-size="1" font-family="&quot;JetBrains Mono&quot;, sans-serif" data-height="1" fill="#111111" data-font="JetBrains Mono">Notes</text>
<text transform="translate(1 4) scale(1 -1)" font-size="1" font-family="${alias}" data-height="1" fill="#111111" data-font="Arial">ABC</text>
<text transform="translate(1 2) scale(1 -1)" font-weight="bold" font-size="1" font-family="${alias}" data-height="1" fill="#111111" data-font="Arial">Bold</text>
</g></svg>`;

const previous = process.env.TSDRAFT_FONTS;

delete process.env.TSDRAFT_FONTS;

function run(fontFiles = [], fonts = {}, render = false, project = dir, folder = dist, fail) {
  writeFileSync(file, JSON.stringify({ svg, standard: { fontFiles }, assets: { fonts }, render }));

  const result = spawnSync(join(dist, "project-fonts-check"), [folder, project, file], {
    env: { TSDRAFT_FONTS: tmp },
    maxBuffer: 16 * 1024 * 1024,
    timeout: 15000,
  });

  if (fail) {
    assert.equal(result.status, 1, result.stderr.toString());
    assert.match(result.stderr.toString(), fail);

    return;
  }

  assert.equal(result.status, 0, result.stderr.toString());

  return JSON.parse(result.stdout);
}

function compare(fontFiles, withAssets = false) {
  const project = ts.suppliedFaces(dir, standardFontFiles({ fontFiles }));

  const known = new Map(
    project.map(({ path, font }) => [
      font.family,
      ts.projectFace(font.family, path, font.capHeight),
    ]),
  );

  const fonts = withAssets ? { Arial: asset, "Arial Bold": asset } : {};

  if (withAssets)
    known.set("Arial", {
      family: alias,
      face: family,
      file: named,
      capHeight: ts.capHeight(bytes),
      bold: { file: named, capHeight: ts.capHeight(bytes) },
    });
  const result = run(fontFiles, fonts, true);
  const names = ["Arial", family];
  assert.deepEqual(result.pngFonts, ts.pngFonts(names, svg, known));
  assert.deepEqual(result.pdfFonts, ts.pdfFonts(names, known));

  const files = Object.fromEntries(
    Object.entries(ts.pdfFiles(known)).map(([name, path]) => [name, readFileSync(path)]),
  );

  const expected = svgToPDF([svg], { fonts: files });
  assert.ok(
    Buffer.from(result.pdf, "base64").equals(Buffer.from(expected)),
    "document and font subsets",
  );
  const faces = ts.pictureFaces(svg, known);
  const input = pngInput(svg, 513, faces, ts.shippedCap());

  // npm rounds to an integer canvas. The command-line renderer alone
  // rounds up. Check both the direct bytes and the actual npm pixels.
  const height = Math.max(1, Math.round((513 * input.h) / input.w));

  const sized = input.source.replace(
    "<svg ",
    `<svg width="513" height="${height}" preserveAspectRatio="none" `,
  );

  const direct = spawnSync(
    join(dist, "resvg"),
    [
      "--quiet",
      "--skip-system-fonts",
      "--use-font-file",
      ts.SHIPPED.file,
      "--font-family",
      family,
      "--serif-family",
      family,
      "--sans-serif-family",
      family,
      "--monospace-family",
      family,
      "--width",
      "513",
      "--background",
      "#0b0b0c",
      ...faces.flatMap((f) => [
        "--use-font-file",
        f.file,
        ...(f.bold ? ["--use-font-file", f.bold.file] : []),
      ]),
      "-",
      "-c",
    ],
    { input: sized },
  );

  assert.equal(direct.status, 0, direct.stderr.toString());
  const png = Buffer.from(result.png, "base64");
  assert.ok(png.equals(direct.stdout), "PNG bytes");

  const npm = new Resvg(input.source, {
    fitTo: { mode: "width", value: 513 },
    background: "#0b0b0c",
    font: {
      fontFiles: [
        ts.SHIPPED.file,
        ...faces.flatMap((face) => [face.file, ...(face.bold ? [face.bold.file] : [])]),
      ],
      loadSystemFonts: false,
      defaultFontFamily: family,
      monospaceFamily: family,
      sansSerifFamily: family,
      serifFamily: family,
    },
  }).render();

  const decoded = pngPixels(rasterInfo(png));
  assert.equal(decoded.width, npm.width);
  assert.equal(decoded.height, npm.height);
  assert.ok(Buffer.from(decoded.samples).equals(npm.pixels), "npm project-font pixels");

  return result;
}

try {
  mkdirSync(join(dir, "office"), { recursive: true });
  const rootFonts = join(dir, "fonts");
  const outside = join(tmp, "nearby.ttf");
  writeFileSync(outside, bytes);
  symlinkSync(tmp, join(dir, "link"));
  symlinkSync(outside, join(dir, "office", "leaf.ttf"));

  const skipped = [
    "../nearby.ttf",
    "link/nearby.ttf",
    "office/leaf.ttf",
    "/nearby.ttf",
    "bad\\alias.ttf",
    "missing/other.ttf",
    "office/Label.ttf",
  ];

  const empty = compare(skipped);
  assert.deepEqual(empty.known, []);
  assert.ok(
    empty.paths.includes(rootFonts) &&
      empty.paths.includes(named) &&
      empty.paths.includes(join(dir, "missing", "other.ttf")),
  );
  assert.ok(!empty.paths.includes(outside));
  writeFileSync(named, bytes);
  assert.deepEqual(compare(skipped).known, [{ key: family, face: family, capHeight: 0.73 }]);
  assert.equal(compare(skipped, true).known.length, 3);
  assert.deepEqual(run(["office/Label.ttf", null]).known, []);
  assert.deepEqual(run(Array(65).fill("office/Label.ttf")).known, []);
  assert.deepEqual(run(skipped, {}, false, "").known, []);
  run([], { Arial: "?" }, false, dir, dist, /Invalid base64/);
  assert.deepEqual(run([], { Arial: "AA==" }).known, []);
  symlinkSync(tmp, rootFonts);
  assert.deepEqual(run().known, []);
  rmSync(rootFonts);
  const sub = join(rootFonts, "nested");
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(rootFonts, "invalid.ttf"), "invalid");
  const deep = join(sub, "a", "b", "c", "d");
  mkdirSync(deep, { recursive: true });
  writeFileSync(join(deep, "too-deep.ttf"), bytes);
  assert.deepEqual(run().known, []);
  writeFileSync(join(sub, "project.TTF"), bytes);
  const found = compare(skipped);
  assert.equal(found.known.length, 1);
  assert.ok(found.paths.includes(sub) && found.paths.includes(join(sub, "project.TTF")));
  const install = join(tmp, "mock dist");
  mkdirSync(join(install, "fonts"), { recursive: true });
  copyFileSync(ts.SHIPPED.file, join(install, "fonts", "JetBrainsMono-Regular.ttf"));
  const log = join(install, "record");
  writeFileSync(
    join(install, "resvg"),
    '#!/bin/sh\n/bin/cat >/dev/null\nprintf "%s\\n" "$@" >record\nexit 1\n',
    { mode: 0o755 },
  );
  run([], {}, true, dir, install, /No PNG:/);

  const staged = readFileSync(log, "utf8")
    .split("\n")
    .find((p) => p.endsWith("/0.ttf"));

  assert.ok(
    staged?.startsWith("/tmp/.tsdraft-fonts.") &&
      !existsSync(staged) &&
      !existsSync(dirname(staged)),
    "remove temporary renderer fonts on failure",
  );
  console.log(
    "Project font discovery, PNG and PDF reports, embedded subsets and rasterization matched.",
  );
} finally {
  if (previous !== undefined) process.env.TSDRAFT_FONTS = previous;
  rmSync(tmp, { recursive: true, force: true });
}
